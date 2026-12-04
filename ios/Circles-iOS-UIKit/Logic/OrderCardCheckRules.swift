import Foundation

/// "Require a card to order" (2026-12-04), the parts with no UI: the copy
/// on the review screen and the store's order card, and reading the check's
/// id. The card is checked for $0 on FavCircles' Stripe account and never
/// charged; the customer pays at the counter as usual.
enum OrderCardCheckRules {

    /// The review screen's button
    static func placeButtonTitle(requireCard: Bool, testOrder: Bool) -> String {
        if testOrder { return requireCard ? "Add card \u{00B7} place test order" : "Place test order" }
        return requireCard ? "Add card \u{00B7} place order" : "Place order \u{00B7} pay at pickup"
    }

    /// Under the estimate on the review screen
    static func paymentFooter(requireCard: Bool, placeName: String) -> String {
        guard requireCard else { return "You pay at the counter when you pick it up. The store\u{2019}s prices apply." }
        return "\(placeName) asks for a card with each order. Apple Pay checks it for $0, and nothing is charged: you pay at the counter when you pick it up."
    }

    /// The order's card for the counter: "✓ Card checked · Visa ••4242 (Apple Pay) · Ana Diaz"
    static func cardLine(_ card: OrderCard?) -> String? {
        guard let card else { return nil }
        let label = card.label?.isEmpty == false ? card.label! : fallbackLabel(card)
        let name = card.name?.trimmingCharacters(in: .whitespaces)
        return ["\u{2713} Card checked", label, (name?.isEmpty == false) ? name : nil].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    private static func fallbackLabel(_ card: OrderCard) -> String {
        let brand = (card.brand ?? "card").capitalized
        return card.last4.map { "\(brand) \u{2022}\u{2022}\($0)" } ?? brand
    }

    /// "seti_123_secret_abc" → "seti_123", or nil for anything else
    static func setupIntentId(fromClientSecret secret: String) -> String? {
        guard secret.hasPrefix("seti_"), let range = secret.range(of: "_secret_") else { return nil }
        let id = String(secret[..<range.lowerBound])
        return id.count > 5 ? id : nil
    }
}
