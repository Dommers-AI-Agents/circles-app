import Foundation

/// Brew Journal tap lists (2026-12-07): how a beer on tap reads on the place
/// page and in Manage Store → Tap list, and the checks on what an owner
/// types. Pure, so the copy and the limits are table-tested. The server
/// (services/beer/ownerTapListService.js) checks the same limits.
enum TapListFormat {

    /// The place page shows this many beers before "See all"
    static let previewCount = 5

    /// "1 beer on tap" / "12 beers on tap"
    static func countLine(_ count: Int) -> String {
        "\(count) \(count == 1 ? "beer" : "beers") on tap"
    }

    /// "6.7" / "5"
    static func numberText(_ value: Double) -> String {
        let text = String(format: "%.1f", value)
        return text.hasSuffix(".0") ? String(text.dropLast(2)) : text
    }

    /// "6.7%" / "5%"
    static func abvText(_ abv: Double) -> String { numberText(abv) + "%" }

    /// "$7" / "$5.50"
    static func priceText(_ price: Double) -> String {
        price.rounded() == price ? String(format: "$%.0f", price) : String(format: "$%.2f", price)
    }

    /// "Hazy IPA · 6.7% ABV" — nil when neither is known
    static func detail(style: String?, abv: Double?) -> String? {
        var parts: [String] = []
        if let style = style?.trimmingCharacters(in: .whitespaces), !style.isEmpty { parts.append(style) }
        if let abv, abv > 0 { parts.append("\(abvText(abv)) ABV") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// "Pint $7 · 10 oz $5.50" — pours without a price are left out
    static func priceLine(_ pours: [TapPour]) -> String? {
        let parts: [String] = pours.compactMap { pour in
            guard let price = pour.price else { return nil }
            let label = pour.label ?? pour.oz.map { "\(numberText($0)) oz" }
            return [label, priceText(price)].compactMap { $0 }.joined(separator: " ")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// The second line under a beer: brewery, then style · ABV, then the menu
    static func subtitle(_ beer: TapBeer, showMenu: Bool = true) -> String? {
        var parts: [String] = []
        if let brewery = beer.brewery, !brewery.isEmpty { parts.append(brewery) }
        if let detail = detail(style: beer.style, abv: beer.abv) { parts.append(detail) }
        if showMenu, let menu = beer.menu, !menu.isEmpty { parts.append(menu) }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// The full list grouped by menu ("Draft", "Rooftop"), in first-seen
    /// order; one untitled group when the bar has a single menu
    static func sections(_ taps: [TapBeer]) -> [(title: String?, taps: [TapBeer])] {
        var order: [String] = []
        var groups: [String: [TapBeer]] = [:]
        for beer in taps {
            let key = beer.menu?.trimmingCharacters(in: .whitespaces) ?? ""
            if groups[key] == nil { order.append(key) }
            groups[key, default: []].append(beer)
        }
        if order.count <= 1 { return taps.isEmpty ? [] : [(nil, taps)] }
        // Beers with no menu go last, under "More"
        let named = order.filter { !$0.isEmpty }
        var result: [(title: String?, taps: [TapBeer])] = named.map { ($0, groups[$0] ?? []) }
        if let loose = groups[""] { result.append(("More", loose)) }
        return result
    }

    /// The first few beers and how many more there are
    static func preview<T>(_ taps: [T], limit: Int = previewCount) -> (shown: [T], more: Int) {
        (Array(taps.prefix(limit)), max(0, taps.count - limit))
    }
}

/// What an owner types for a beer, checked before it's sent.
enum TapListEntry {

    static let nameMax = 80
    static let breweryMax = 80
    static let styleMax = 60
    static let menuMax = 40

    struct Typed: Equatable {
        var name: String
        var brewery: String?
        var style: String?
        var abv: Double?
    }

    enum Problem: Error, Equatable, LocalizedError {
        case nameMissing
        case tooLong(String)
        case badABV
        case badPrice

        var errorDescription: String? {
            switch self {
            case .nameMissing: return "Add the beer\u{2019}s name."
            case .tooLong(let field): return "That \(field) is too long."
            case .badABV: return "ABV should be a number from 0 to 70."
            case .badPrice: return "Price should be a number, like 7 or 6.50."
            }
        }
    }

    private static func clean(_ text: String?) -> String? {
        let trimmed = (text ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return trimmed.isEmpty ? nil : trimmed
    }

    /// A number from text like "6.7", "6.7%", "$7.50"; nil when blank
    static func number(_ text: String?) -> Double?? {
        guard let text = clean(text) else { return .some(nil) }
        let digits = text.filter { $0.isNumber || $0 == "." }
        guard !digits.isEmpty, let value = Double(digits) else { return nil }
        return .some(value)
    }

    /// The typed fields, checked (blank brewery = the store's own beer; the server names it)
    static func typed(name: String?, brewery: String?, style: String?, abv: String?) -> Result<Typed, Problem> {
        guard let name = clean(name) else { return .failure(.nameMissing) }
        guard name.count <= nameMax else { return .failure(.tooLong("name")) }
        let brewery = clean(brewery)
        if let brewery, brewery.count > breweryMax { return .failure(.tooLong("brewery")) }
        let style = clean(style)
        if let style, style.count > styleMax { return .failure(.tooLong("style")) }
        guard let parsed = number(abv) else { return .failure(.badABV) }
        if let value = parsed, value < 0 || value > 70 { return .failure(.badABV) }
        return .success(Typed(name: name, brewery: brewery, style: style, abv: parsed))
    }

    /// The menu name, checked ("Draft", "Rooftop bar"); nil = none
    static func menu(_ text: String?) -> Result<String?, Problem> {
        let menu = clean(text)
        if let menu, menu.count > menuMax { return .failure(.tooLong("menu name")) }
        return .success(menu)
    }

    /// The pours after an owner edits the first one's name and price; the
    /// others are kept as they were. A blank name and price drops the first.
    static func editedPours(_ existing: [TapPour], label: String?, price: String?) -> Result<[TapPour], Problem> {
        guard let parsed = number(price) else { return .failure(.badPrice) }
        if let value = parsed, value < 0 || value > 1000 { return .failure(.badPrice) }
        let label = clean(label)
        var rest = Array(existing.dropFirst())
        guard label != nil || parsed != nil else { return .success(rest) }
        var first = existing.first ?? TapPour(label: nil, oz: nil, price: nil, calories: nil)
        first.label = label
        first.price = parsed
        rest.insert(first, at: 0)
        return .success(rest)
    }
}
