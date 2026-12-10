import Foundation

/// A store's own payment system for online orders (Square now, Stripe next;
/// backend services/payments, 2026-12-05): connect it, choose how orders are
/// paid, disconnect. Tokens never come to the app; only what the screens show.
struct StorePaymentConnection: Codable, Equatable {
    let provider: String
    let status: String
    let merchantName: String?
    let locationName: String?
    let connectedAt: String?
    let lastError: String?

    var isConnected: Bool { status == "connected" }
    var providerLabel: String { provider.capitalized }
}

/// How the store takes payment for online orders
struct StorePaymentSettings: Codable, Equatable {
    /// "counter" (pay at pickup) or "pos" (paid online on the store's account)
    var mode: String
    /// "accept" (default: charged when the store accepts) or "pickup"
    var captureOn: String
    var tips: Bool
    /// Sales tax in basis points (725 = 7.25%)
    var taxRateBps: Int

    init(mode: String = "counter", captureOn: String = "accept", tips: Bool = true, taxRateBps: Int = 0) {
        self.mode = mode; self.captureOn = captureOn; self.tips = tips; self.taxRateBps = taxRateBps
    }
    enum CodingKeys: String, CodingKey { case mode, captureOn, tips, taxRateBps }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = (try? c.decode(String.self, forKey: .mode)) ?? "counter"
        captureOn = (try? c.decode(String.self, forKey: .captureOn)) ?? "accept"
        tips = (try? c.decode(Bool.self, forKey: .tips)) ?? true
        taxRateBps = (try? c.decode(Int.self, forKey: .taxRateBps)) ?? 0
    }
}

/// What the owner agrees to before connecting (backend config/posPaymentTerms)
struct StorePaymentTerms: Decodable, Equatable {
    let version: String
    let title: String
    let points: [String]
    let termsOfServiceUrl: String?
}

struct StorePaymentsStatus: Decodable {
    struct Provider: Decodable {
        let key: String
        let label: String
        let ready: Bool
        /// Shown, but a tap explains it isn't open yet (Clover until January 2027)
        let comingSoon: Bool?
        let note: String?
    }
    let terms: StorePaymentTerms?
    let termsAccepted: Bool?
    let connection: StorePaymentConnection?
    let settings: StorePaymentSettings
    let canConnect: Bool
    let providers: [Provider]
}

final class StorePaymentsService {
    static let shared = StorePaymentsService()
    private let api = APIService.shared
    private struct Envelope<T: Decodable>: Decodable { let data: T }
    private struct ConnectURL: Decodable { let url: String }

    func status(venueId: String, completion: @escaping (Result<StorePaymentsStatus, APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/payments", method: .get, requiresAuth: true) { (r: Result<Envelope<StorePaymentsStatus>, APIError>) in
            completion(r.map(\.data))
        }
    }

    /// The provider's sign-in page; the owner signs in there and comes back to the app
    /// `acceptTerms`: the terms version the owner just agreed to (recorded by the server)
    func connectURL(venueId: String, provider: String, acceptTerms: String?, completion: @escaping (Result<URL, APIError>) -> Void) {
        let body: [String: Any] = acceptTerms.map { ["acceptTerms": $0] } ?? [:]
        api.request(endpoint: "rewards/venues/\(venueId)/payments/\(provider)/connect", method: .post, body: body, requiresAuth: true) { (r: Result<Envelope<ConnectURL>, APIError>) in
            completion(r.flatMap { URL(string: $0.data.url).map { .success($0) } ?? .failure(.invalidURL) })
        }
    }

    func saveSettings(venueId: String, _ settings: StorePaymentSettings, completion: @escaping (Result<StorePaymentSettings, APIError>) -> Void) {
        let body: [String: Any] = [
            "mode": settings.mode, "captureOn": settings.captureOn, "tips": settings.tips,
            "taxRate": String(format: "%.2f", Double(settings.taxRateBps) / 100)
        ]
        api.request(endpoint: "rewards/venues/\(venueId)/payments/settings", method: .put, body: body, requiresAuth: true) { (r: Result<Envelope<StorePaymentSettings>, APIError>) in
            completion(r.map(\.data))
        }
    }

    func disconnect(venueId: String, completion: @escaping (Result<Void, APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/payments", method: .delete, requiresAuth: true) { (r: Result<Envelope<StorePaymentsDisconnected>, APIError>) in
            completion(r.map { _ in () })
        }
    }
    private struct StorePaymentsDisconnected: Decodable {}
}
