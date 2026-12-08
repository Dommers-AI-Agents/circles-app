import Foundation

/// The words on a city's places (Browse by Location, rich screens
/// 2026-12-08), kept out of the view so they're tested
enum CityPlacesCopy {

    /// The neighborhood with the most places, when at least two share it
    static func densestNeighborhood(_ neighborhoods: [String?]) -> String? {
        var counts: [String: Int] = [:]
        var order: [String] = []
        for case let name? in neighborhoods where !name.isEmpty {
            if counts[name] == nil { order.append(name) }
            counts[name, default: 0] += 1
        }
        // Ties go to the one listed first, so the line doesn't flicker
        guard let best = counts.values.max(), best >= 2 else { return nil }
        return order.first { counts[$0] == best }
    }

    /// "12 pins · Most in South End"; a category filter names what's counted
    /// ("3 cafés")
    static func stat(count: Int, groupTitle: String?, neighborhood: String?) -> String {
        let noun = groupTitle?.lowercased() ?? (count == 1 ? "pin" : "pins")
        var text = "\(count) \(noun)"
        if let neighborhood { text += " \u{00B7} Most in \(neighborhood)" }
        return text
    }

    /// The header's line: "12 places · 4 people saved here · Most in South End"
    static func summary(count: Int, groupTitle: String?, people: Int, neighborhood: String?) -> String {
        let noun = groupTitle?.lowercased() ?? (count == 1 ? "place" : "places")
        var parts = ["\(count) \(noun)"]
        if people > 0 { parts.append(people == 1 ? "1 person saved here" : "\(people) people saved here") }
        if let neighborhood { parts.append("Most in \(neighborhood)") }
        return parts.joined(separator: " \u{00B7} ")
    }

    /// The circles a place is in, as chips: the first few and "+N"
    static func circleChips(_ names: [String], limit: Int = 2) -> [String] {
        let clean = names.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard clean.count > limit else { return clean }
        return Array(clean.prefix(limit)) + ["+\(clean.count - limit)"]
    }
}
