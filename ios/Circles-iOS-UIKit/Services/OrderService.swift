import Foundation

/// Order ahead (2026-10-20): the customer's calls (/orders) and the store's
/// (/rewards/venues/:id/orders, /ordering). Pay at pickup; no payments here.
final class OrderService {
    static let shared = OrderService()
    private let api = APIService.shared

    private struct Envelope<T: Decodable>: Decodable { let data: T }

    /// `pickupAt` nil = as soon as possible
    /// `test`: the store's own team trying it as a customer (marked TEST)
    /// `payClient`/`tipPercent`: paid online through the store's own Square ({sourceId}: the
    /// card form's one-time token) or Stripe ({paymentIntentId}: the held payment it confirmed)
    func place(venueId: String, cart: OrderCart, note: String?, pickupAt: Date?, test: Bool = false, cardCheckId: String? = nil,
               payClient: [String: String]? = nil, tipPercent: Int = 0,
               completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        var body: [String: Any] = ["venueId": venueId, "items": cart.requestItems,
                                   "pickup": pickupAt.map { ISO8601DateFormatter().string(from: $0) } ?? "asap"]
        if test { body["test"] = true }
        if let cardCheckId { body["cardCheckId"] = cardCheckId }
        if let payClient { body["pay"] = ["client": payClient, "tip": ["percent": tipPercent]] }
        if let note, !note.isEmpty { body["note"] = note }
        api.request(endpoint: "orders", method: .post, body: body, requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    struct CardCheckStart: Decodable {
        let setupIntentId: String
        let clientSecret: String
        let publishableKey: String?
        let applePayMerchantId: String?
    }

    /// A store that asks for a card: start the $0 check Apple Pay confirms.
    /// The server checks the cart and pickup time first.
    func startCardCheck(venueId: String, cart: OrderCart, pickupAt: Date?, test: Bool = false) async throws -> CardCheckStart {
        var body: [String: Any] = ["venueId": venueId, "items": cart.requestItems,
                                   "pickup": pickupAt.map { ISO8601DateFormatter().string(from: $0) } ?? "asap"]
        if test { body["test"] = true }
        return try await withCheckedThrowingContinuation { continuation in
            api.request(endpoint: "orders/card-check", method: .post, body: body, requiresAuth: true) { (r: Result<Envelope<CardCheckStart>, APIError>) in
                continuation.resume(with: r.map(\.data))
            }
        }
    }

    struct PaymentStart: Decodable {
        let paymentIntentId: String
        let clientSecret: String
    }

    /// A store paid through its own Stripe: the held payment for exactly this order
    /// (priced by the server), which the card sheet then confirms
    func startPayment(venueId: String, cart: OrderCart, pickupAt: Date?, tipPercent: Int, test: Bool = false,
                      completion: @escaping (Result<PaymentStart, APIError>) -> Void) {
        var body: [String: Any] = ["venueId": venueId, "items": cart.requestItems,
                                   "pickup": pickupAt.map { ISO8601DateFormatter().string(from: $0) } ?? "asap",
                                   "tip": ["percent": tipPercent]]
        if test { body["test"] = true }
        api.request(endpoint: "orders/pay-intent", method: .post, body: body, requiresAuth: true) { (r: Result<Envelope<PaymentStart>, APIError>) in
            completion(r.map(\.data))
        }
    }

    func order(_ orderId: String, completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        api.request(endpoint: "orders/\(orderId)", method: .get, requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    func mine(completion: @escaping (Result<[StoreOrder], APIError>) -> Void) {
        mine(hidden: false) { completion($0.map(\.orders)) }
    }

    /// My Orders: the orders shown (or, with `hidden`, the ones hidden) and
    /// how many are hidden, for "Show hidden orders"
    struct MyOrders: Decodable {
        let orders: [StoreOrder]
        let hiddenCount: Int
        private enum CodingKeys: String, CodingKey { case data, hiddenCount }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            orders = try c.decode([StoreOrder].self, forKey: .data)
            hiddenCount = try c.decodeIfPresent(Int.self, forKey: .hiddenCount) ?? 0
        }
    }

    func mine(hidden: Bool, completion: @escaping (Result<MyOrders, APIError>) -> Void) {
        api.request(endpoint: "orders/mine", method: .get, queryParams: hidden ? ["hidden": "1"] : nil,
                    requiresAuth: true) { (r: Result<MyOrders, APIError>) in
            completion(r)
        }
    }

    /// Hide a finished order from My Orders, or bring it back. The store's
    /// record, the receipt and points are untouched.
    func setHidden(_ orderId: String, hidden: Bool, completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        api.request(endpoint: "orders/\(orderId)/hide", method: .post, body: ["hidden": hidden],
                    requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    private struct HideEarlierResult: Decodable { let hidden: Int }

    /// "Clear earlier orders": hides every finished order
    func hideEarlier(completion: @escaping (Result<Int, APIError>) -> Void) {
        api.request(endpoint: "orders/hide-earlier", method: .post, body: [:],
                    requiresAuth: true) { (r: Result<Envelope<HideEarlierResult>, APIError>) in
            completion(r.map(\.data.hidden))
        }
    }

    /// The customer has the order in hand
    func pickedUp(_ orderId: String, completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        api.request(endpoint: "orders/\(orderId)/picked-up", method: .post, body: [:], requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    func cancel(_ orderId: String, completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        api.request(endpoint: "orders/\(orderId)/cancel", method: .post, body: [:], requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    // MARK: Store

    func storeOrders(venueId: String, history: Bool = false, completion: @escaping (Result<[StoreOrder], APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/orders", method: .get, queryParams: history ? ["history": "1"] : nil,
                    requiresAuth: true) { (r: Result<Envelope<[StoreOrder]>, APIError>) in
            completion(r.map(\.data))
        }
    }

    enum StoreAction: String { case accept, ready, picked_up, decline }

    func act(venueId: String, orderId: String, action: StoreAction, readyInMinutes: Int? = nil, reason: String? = nil,
             completion: @escaping (Result<StoreOrder, APIError>) -> Void) {
        var body: [String: Any] = [:]
        if let readyInMinutes { body["readyInMinutes"] = readyInMinutes }
        if let reason { body["reason"] = reason }
        api.request(endpoint: "rewards/venues/\(venueId)/orders/\(orderId)/\(action.rawValue)", method: .post, body: body,
                    requiresAuth: true) { (r: Result<Envelope<StoreOrder>, APIError>) in
            completion(r.map(\.data))
        }
    }

    /// The store's web address (order.favcircles.com/<slug>); owner only
    func setOrderSlug(venueId: String, slug: String, completion: @escaping (Result<StorefrontOrderingPage, APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/slug", method: .put, body: ["slug": slug], requiresAuth: true) { (r: Result<Envelope<StorefrontOrderingPage>, APIError>) in
            completion(r.map(\.data))
        }
    }

    func saveOrdering(venueId: String, _ ordering: StoreOrdering, completion: @escaping (Result<StoreOrdering, APIError>) -> Void) {
        var body: [String: Any] = ["enabled": ordering.enabled, "leadMinutes": ordering.leadMinutes, "note": ordering.note ?? NSNull()]
        // Sent only when this person may change it; left out, the store keeps its setting
        if ordering.cardCheck?.available == true { body["requireCard"] = ordering.requireCard }
        api.request(endpoint: "rewards/venues/\(venueId)/ordering", method: .put, body: body, requiresAuth: true) { (r: Result<Envelope<StoreOrdering>, APIError>) in
            completion(r.map(\.data))
        }
    }
}
