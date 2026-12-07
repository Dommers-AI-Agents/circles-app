import Foundation

// MARK: - Models

/// One pour size on a tap list ("Pint", 16 oz, $7)
struct TapPour: Codable, Equatable {
    var label: String?
    var oz: Double?
    var price: Double?
    var calories: Double?

    /// The request body shape
    var body: [String: Any] {
        var out: [String: Any] = [:]
        if let label { out["label"] = label }
        if let oz { out["oz"] = oz }
        if let price { out["price"] = price }
        if let calories { out["calories"] = calories }
        return out
    }
}

/// A beer on tap at a place (server: beerCatalogService.tapRow)
struct TapBeer: Codable, Equatable {
    let beerId: String
    let name: String
    var brewery: String?
    var breweryCity: String?
    var style: String?
    var category: String?
    var abv: Double?
    var ibu: Double?
    var menu: String?
    var isLocal: Bool?
    var pours: [TapPour]?
    var firstSeenAt: String?
}

/// A place's tap list: the place page's read and the owner's
struct TapListData: Codable {
    let taps: [TapBeer]
    var onTapCount: Int?
    var changedAt: String?
    /// "tapi" (read from the bar's tap list page) or "owner" (the store keeps it)
    var source: String?
}

/// A catalog beer from search (GET widgets/brews/beers/search)
struct CatalogBeerRow: Codable, Equatable {
    let id: String
    let name: String
    var brewery: String?
    var style: String?
    var abv: Double?
}

private struct CatalogBeerSearchResponse: Codable {
    let success: Bool
    let beers: [CatalogBeerRow]
}

// MARK: - Service

/// Brew Journal tap lists (2026-12-07): the place page's "On tap now" read and
/// the owner's Manage Store → Tap list. Nothing here posts to the Activity feed.
final class TapListService {

    static let shared = TapListService()
    private let api = APIService.shared

    private init() {}

    /// What's on tap at a place (any signed-in person)
    func placeTaps(globalPlaceId: String, completion: @escaping (Result<TapListData, Error>) -> Void) {
        let id = globalPlaceId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? globalPlaceId
        api.request(endpoint: "places/global/\(id)/taps", method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<TapListData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// The owner's list (fresh, not cached)
    func ownerList(venueId: String, completion: @escaping (Result<TapListData, Error>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/tap-list", method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<TapListData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Put a catalog beer on tap
    func addCatalogBeer(venueId: String, beerId: String, completion: @escaping (Result<TapListData, Error>) -> Void) {
        add(venueId: venueId, body: ["beerId": beerId], completion: completion)
    }

    /// Put a typed beer on tap (the server finds or creates it in the catalog)
    func addTypedBeer(venueId: String, beer: TapListEntry.Typed, completion: @escaping (Result<TapListData, Error>) -> Void) {
        var body: [String: Any] = ["name": beer.name]
        if let brewery = beer.brewery { body["brewery"] = brewery }
        if let style = beer.style { body["style"] = style }
        if let abv = beer.abv { body["abv"] = abv }
        add(venueId: venueId, body: body, completion: completion)
    }

    private func add(venueId: String, body: [String: Any], completion: @escaping (Result<TapListData, Error>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/tap-list/items", method: .post, body: body, requiresAuth: true) {
            (result: Result<RewardsEnvelope<TapListData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Change a beer's menu and pours
    func update(venueId: String, beerId: String, menu: String?, pours: [TapPour],
                completion: @escaping (Result<TapListData, Error>) -> Void) {
        let body: [String: Any] = ["menu": menu ?? NSNull(), "pours": pours.map(\.body)]
        api.request(endpoint: "rewards/venues/\(venueId)/tap-list/items/\(beerId)", method: .patch, body: body, requiresAuth: true) {
            (result: Result<RewardsEnvelope<TapListData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Take a beer off tap (it stays in the catalog and can go back on)
    func remove(venueId: String, beerId: String, completion: @escaping (Result<TapListData, Error>) -> Void) {
        api.request(endpoint: "rewards/venues/\(venueId)/tap-list/items/\(beerId)", method: .delete, requiresAuth: true) {
            (result: Result<RewardsEnvelope<TapListData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Catalog search by name, brewery or style words
    @discardableResult
    func searchCatalog(_ query: String, completion: @escaping (Result<[CatalogBeerRow], Error>) -> Void) -> APIRequestHandle {
        api.request(endpoint: "widgets/brews/beers/search", method: .get, queryParams: ["q": query], requiresAuth: true) {
            (result: Result<CatalogBeerSearchResponse, APIError>) in
            completion(result.map { $0.beers }.mapError { $0 as Error })
        }
    }
}
