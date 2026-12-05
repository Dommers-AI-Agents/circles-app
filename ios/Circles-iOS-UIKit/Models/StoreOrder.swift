import Foundation

/// An order-ahead order (2026-10-20): from a store's full menu, pickup only,
/// paid at the counter. The customer and the store's team see the same one.
struct StoreOrder: Codable, Equatable {
    struct Line: Codable, Equatable {
        let itemId: String
        let name: String
        let section: String?
        let price: String?
        let qty: Int
        let note: String?
    }
    struct Pickup: Codable, Equatable {
        let asap: Bool
        let at: String?
    }

    /// A web guest's contact (channel "web"), sent to the store's team only
    struct Customer: Codable, Equatable {
        let name: String?
        let phone: String?
        let email: String?
    }

    let orderId: String
    /// The store's own team trying it ("Try it as a customer")
    let test: Bool?
    let venueId: String
    let venueName: String
    let globalPlaceId: String?
    let customerId: String
    let customerName: String
    /// "app" or "web" (the store's public ordering page); absent on older servers
    let channel: String?
    let customer: Customer?
    let lines: [Line]
    let note: String?
    let pickup: Pickup
    /// The card checked for $0 when the store requires one (2026-12-04):
    /// never charged; the name and last 4 let the counter match the customer
    let card: OrderCard?
    /// Paid online on the store's own Square (2026-12-05): amounts and where the money stands
    let payment: OrderPaymentView?
    let estimate: Double?
    let estimateIsPartial: Bool
    /// placed · accepted · ready · picked_up · declined · cancelled · expired
    let status: String
    let statusLabel: String
    let readyAt: String?
    let declineReason: String?
    let createdAt: String
    let updatedAt: String?

    var isOpen: Bool { ["placed", "accepted", "ready"].contains(status) }
    /// Placed from the store's web page by someone without the app
    var isWeb: Bool { channel == "web" }

    /// One line for a list row or the place page: the status, with the ready
    /// time once the store has given one ("Accepted · ready by 12:40").
    func statusLine(readyTime: String?) -> String {
        if status == "accepted", let readyTime { return "\(statusLabel) \u{00B7} ready by \(readyTime)" }
        return statusLabel
    }
    var itemCount: Int { lines.reduce(0) { $0 + $1.qty } }
    var summary: String { lines.map { "\($0.qty)\u{00D7} \($0.name)" }.joined(separator: ", ") }
}

/// An order paid online on the store's own account, as the server reports it (cents)
struct OrderPaymentView: Codable, Equatable {
    let provider: String
    /// held · charged · released · refunded · charge_failed · refund_failed · release_failed
    let status: String
    let captureOn: String?
    let subtotal: Int
    let tax: Int
    let tip: Int
    let total: Int
}

/// How a store takes payment, as its menu shows customers (null = pay at the counter)
struct OrderPaymentInfo: Codable, Equatable {
    struct Client: Codable, Equatable {
        let provider: String?
        let applicationId: String?
        let locationId: String?
        let environment: String?
    }
    let mode: String
    let provider: String
    let client: Client?
    let captureOn: String?
    let tips: Bool
    let tipPercents: [Int]
    let taxRateBps: Int

    enum CodingKeys: String, CodingKey { case mode, provider, client, captureOn, tips, tipPercents, taxRateBps }
    /// Lenient: the owner's own copy of the setting has no tipPercents
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = (try? c.decode(String.self, forKey: .mode)) ?? "counter"
        provider = (try? c.decode(String.self, forKey: .provider)) ?? ""
        client = try? c.decodeIfPresent(Client.self, forKey: .client)
        captureOn = try? c.decodeIfPresent(String.self, forKey: .captureOn)
        tips = (try? c.decode(Bool.self, forKey: .tips)) ?? true
        tipPercents = (try? c.decode([Int].self, forKey: .tipPercents)) ?? [10, 15, 18, 20]
        taxRateBps = (try? c.decode(Int.self, forKey: .taxRateBps)) ?? 0
    }
    /// Takes payment online now (a connected store with the switch on)
    var isOnline: Bool { mode == "pos" && client?.applicationId != nil }
}

/// The card that went with an order: brand, last 4, the wallet, the name given
struct OrderCard: Codable, Equatable {
    let brand: String?
    let last4: String?
    /// "apple_pay", "google_pay", or nil for a typed card
    let wallet: String?
    let name: String?
    /// "Visa ••4242 (Apple Pay)", from the server
    let label: String?
}

/// "Require a card to order" as the store's settings screen sees it
struct OrderCardCheckSetting: Codable, Equatable {
    /// Offered to this person (a super-user during the test period)
    let available: Bool
    let on: Bool
    /// On and actually asked of customers (the server switch may be off)
    let working: Bool
    /// While working: what Apple Pay needs, for "Try it as a customer"
    var publishableKey: String? = nil
    var applePayMerchantId: String? = nil
}

/// Whether a store takes orders in the app, and its usual prep time
struct StoreOrdering: Codable, Equatable {
    var enabled: Bool
    var leadMinutes: Int
    var note: String?
    /// Customers add a card that's checked for $0, then pay at the counter
    var requireCard: Bool
    /// Customer side, when requireCard: what Apple Pay needs (public values)
    var cardPublishableKey: String?
    var applePayMerchantId: String?
    /// Owner side: whether the switch is offered and on
    var cardCheck: OrderCardCheckSetting?
    /// Customer side: paid online on the store's own Square (nil = at the counter)
    var payment: OrderPaymentInfo?
    /// Owner side: Manage Store shows the Payments row
    var paymentsOffered: Bool = false

    init(enabled: Bool = false, leadMinutes: Int = 15, note: String? = nil, requireCard: Bool = false) {
        self.enabled = enabled; self.leadMinutes = leadMinutes; self.note = note; self.requireCard = requireCard
    }
    enum CodingKeys: String, CodingKey { case enabled, leadMinutes, note, requireCard, cardPublishableKey, applePayMerchantId, cardCheck, payment, paymentsOffered }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = (try? c.decode(Bool.self, forKey: .enabled)) ?? false
        leadMinutes = (try? c.decode(Int.self, forKey: .leadMinutes)) ?? 15
        note = try? c.decodeIfPresent(String.self, forKey: .note)
        requireCard = (try? c.decode(Bool.self, forKey: .requireCard)) ?? false
        cardPublishableKey = try? c.decodeIfPresent(String.self, forKey: .cardPublishableKey)
        applePayMerchantId = try? c.decodeIfPresent(String.self, forKey: .applePayMerchantId)
        cardCheck = try? c.decodeIfPresent(OrderCardCheckSetting.self, forKey: .cardCheck)
        payment = try? c.decodeIfPresent(OrderPaymentInfo.self, forKey: .payment)
        paymentsOffered = (try? c.decode(Bool.self, forKey: .paymentsOffered)) ?? false
    }
}
