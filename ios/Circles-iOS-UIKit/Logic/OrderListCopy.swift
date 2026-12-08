import Foundation

/// The words on My Orders (rich screens, 2026-12-08),
/// kept out of the views so they're tested
enum OrderListCopy {

    /// "2 open · 5 earlier", "3 hidden orders"; nil with none
    static func summary(open: Int, earlier: Int, hidden: Bool) -> String? {
        if hidden {
            let total = open + earlier
            guard total > 0 else { return nil }
            return total == 1 ? "1 hidden order" : "\(total) hidden orders"
        }
        var parts: [String] = []
        if open > 0 { parts.append("\(open) open") }
        if earlier > 0 { parts.append("\(earlier) earlier") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// What the order came to: the paid total, else the menu's estimate
    /// ("~$12.40"); nil when nothing was priced
    static func amount(paidCents: Int?, estimate: Double?) -> String? {
        if let paidCents, paidCents > 0 { return OrderPaymentMath.dollars(paidCents) }
        guard let estimate, estimate > 0 else { return nil }
        return "~" + String(format: "$%.2f", estimate)
    }

    /// The quiet line under an order: when it's ready (while accepted) and
    /// when it was placed
    static func footnote(status: String, readyTime: String?, placedTime: String?) -> String? {
        var parts: [String] = []
        if status == "accepted", let readyTime { parts.append("Ready by \(readyTime)") }
        if let placedTime { parts.append("Placed \(placedTime)") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// The order form's header line: "Port Coffee · 3 items · About $14.50"
    static func reviewSummary(placeName: String, items: Int, estimate: String?) -> String {
        var parts = [placeName]
        if items > 0 { parts.append(items == 1 ? "1 item" : "\(items) items") }
        if items > 0, let estimate { parts.append(estimate) }
        return parts.joined(separator: " \u{00B7} ")
    }
}
