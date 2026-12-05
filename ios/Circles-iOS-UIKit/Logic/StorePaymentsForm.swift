import Foundation

/// The owner's "Take payment online" form → the settings the server takes.
/// Pure (tested): the sales tax is typed as a percent ("7.25", "7,25", "8").
enum StorePaymentSettingsForm {
    static func settings(online: Bool, chargeAtPickup: Bool, tips: Bool, taxText: String) -> StorePaymentSettings? {
        let text = taxText.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)
        var bps = 0
        if !text.isEmpty {
            guard let percent = Double(text), percent >= 0, percent <= 20 else { return nil }
            bps = Int((percent * 100).rounded())
        }
        return StorePaymentSettings(mode: online ? "pos" : "counter", captureOn: chargeAtPickup ? "pickup" : "accept", tips: tips, taxRateBps: bps)
    }
}

/// What a customer pays for an order at a store that takes payment online,
/// in cents: the same math as the server (services/payments/paymentRules),
/// shown before they pay; the server's own total is what's charged.
enum OrderPaymentMath {
    struct Totals: Equatable {
        let subtotal: Int
        let tax: Int
        let tip: Int
        var total: Int { subtotal + tax + tip }
        /// An item priced at the counter ("MP") can't be paid ahead
        let unpricedItem: String?
    }

    /// "13.49" / "$13.49" → 1349; "MP", "8 / 14" → nil
    static func cents(_ price: String?) -> Int? {
        guard let price else { return nil }
        let t = price.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: "usd", with: "", options: .caseInsensitive).trimmingCharacters(in: .whitespaces)
        let parts = t.replacingOccurrences(of: ",", with: ".").split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count <= 2, let whole = Int(parts[0]), whole >= 0 else { return nil }
        var frac = 0
        if parts.count == 2 {
            let f = String(parts[1])
            guard (1...2).contains(f.count), let v = Int(f) else { return nil }
            frac = f.count == 1 ? v * 10 : v
        }
        return whole * 100 + frac
    }

    static func totals(lines: [(name: String, price: String?, qty: Int)], taxRateBps: Int, tipPercent: Int) -> Totals {
        var sub = 0
        var unpriced: String?
        for l in lines {
            if let c = cents(l.price) { sub += c * l.qty } else if unpriced == nil { unpriced = l.name }
        }
        let tax = Int((Double(sub * taxRateBps) / 10000).rounded())
        let tip = Int((Double(sub * tipPercent) / 100).rounded())
        return Totals(subtotal: sub, tax: tax, tip: tip, unpricedItem: unpriced)
    }

    static func dollars(_ cents: Int) -> String { String(format: "$%.2f", Double(cents) / 100) }

    /// Where the money stands, for the customer (the server's customerPayLine words)
    static func customerLine(_ p: OrderPaymentView?) -> String {
        guard let p else { return "Pay at pickup." }
        let total = dollars(p.total)
        switch p.status {
        case "held": return p.captureOn == "pickup" ? "Your card is charged \(total) when you pick it up." : "Your card is charged \(total) when the store accepts it."
        case "charged": return "Paid \(total)."
        case "released": return "Nothing was charged."
        case "refunded": return "Your \(total) was refunded."
        case "charge_failed": return "Your card didn\u{2019}t go through; pay at the counter."
        default: return ""
        }
    }

    /// The same for the store's team
    static func teamLine(_ p: OrderPaymentView?) -> String? {
        guard let p else { return nil }
        let tip = p.tip > 0 ? " (incl. \(dollars(p.tip)) tip)" : ""
        switch p.status {
        case "charged": return "Paid \(dollars(p.total))\(tip) online"
        case "held": return "\(dollars(p.total))\(tip) paid online, charged \(p.captureOn == "pickup" ? "at pickup" : "when you accept")"
        case "charge_failed": return "Card didn\u{2019}t go through: collect \(dollars(p.total)) at the counter"
        case "refunded": return "Refunded \(dollars(p.total))"
        case "released": return "Nothing charged"
        default: return nil
        }
    }
}
