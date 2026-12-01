import Foundation

/// A store's own widget as its owner edits it (`/api/rewards/venues/:id/store-widget`,
/// 2026-11-30): the store's app inside FavCircles.
struct StoreWidgetOwnerSettings: Decodable {
    struct Sections: Codable, Equatable {
        var points = true
        var specials = true
        var events = true
        var shop = true
        var redeem = true
        var alerts = true
        /// The rider garage and Rider Builds wall (2026-12-01): off unless turned on
        var garage = false
        var builds = false

        init() {}

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            points = try c.decodeIfPresent(Bool.self, forKey: .points) ?? true
            specials = try c.decodeIfPresent(Bool.self, forKey: .specials) ?? true
            events = try c.decodeIfPresent(Bool.self, forKey: .events) ?? true
            shop = try c.decodeIfPresent(Bool.self, forKey: .shop) ?? true
            redeem = try c.decodeIfPresent(Bool.self, forKey: .redeem) ?? true
            alerts = try c.decodeIfPresent(Bool.self, forKey: .alerts) ?? true
            garage = try c.decodeIfPresent(Bool.self, forKey: .garage) ?? false
            builds = try c.decodeIfPresent(Bool.self, forKey: .builds) ?? false
        }

        var asBody: [String: Any] {
            ["points": points, "specials": specials, "events": events, "shop": shop, "redeem": redeem, "alerts": alerts,
             "garage": garage, "builds": builds]
        }
    }

    struct ShopLink: Codable, Equatable {
        var title: String
        var url: String
    }

    struct Config: Decodable {
        var enabled: Bool?
        var slug: String?
        var tagline: String?
        var accentHex: String?
        var symbolName: String?
        var sections: Sections?
        var eventsCircleId: String?
        var ridesCircleId: String?
        var shopLinks: [ShopLink]?
        var createdAt: String?
    }

    struct Access: Decodable {
        let allowed: Bool
        let freeUntil: String?
        let reason: String?
    }

    struct CircleRef: Decodable {
        let id: String
        let name: String
    }

    let config: Config?
    let suggestedSlug: String?
    let members: Int?
    let access: Access?
    let circles: [CircleRef]?
    let installUrl: String?
}

final class StoreWidgetOwnerService {
    static let shared = StoreWidgetOwnerService()
    private let api = APIService.shared

    /// The server answers `{ success, data: {...} }`; older shapes put the
    /// fields at the top. Both decode.
    private struct Wrapped<T: Decodable>: Decodable {
        let value: T
        private enum CodingKeys: String, CodingKey { case data }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            if let inner = try? c.decode(T.self, forKey: .data) {
                value = inner
            } else {
                value = try T(from: decoder)
            }
        }
    }

    func load(venueId: String, completion: @escaping (Result<StoreWidgetOwnerSettings, APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/store-widget", method: .get, requiresAuth: true) {
            (r: Result<Wrapped<StoreWidgetOwnerSettings>, APIError>) in
            completion(r.map(\.value))
        }
    }

    /// Only the fields given change.
    func update(venueId: String, _ fields: [String: Any], completion: @escaping (Result<StoreWidgetOwnerSettings, APIError>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/store-widget", method: .put, body: fields, requiresAuth: true) {
            (r: Result<Wrapped<StoreWidgetOwnerSettings>, APIError>) in
            completion(r.map(\.value))
        }
    }
}
