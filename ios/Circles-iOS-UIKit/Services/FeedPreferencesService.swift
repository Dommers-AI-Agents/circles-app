import Foundation

/// What you asked to see less of in Activity (a card's "•••"; Settings ›
/// Muted in Activity). Kept on the server per account, so it follows you to
/// a new phone; nobody you mute is told.
final class FeedPreferencesService {
    static let shared = FeedPreferencesService()
    private init() {}

    /// Posted after a mute or unmute, so the feed can refetch
    static let changed = Notification.Name.feedPreferencesChanged

    struct Person: Codable, Equatable {
        let actorId: String
        let displayName: String?
        let profilePicture: String?
        var placeKey: String? = nil
        var placeName: String? = nil
    }

    struct Preferences: Codable, Equatable {
        var mutedPeople: [Person] = []
        var mutedCheckIns: [Person] = []
        var mutedVisits: [Person] = []
        var hiddenCount: Int = 0

        var isEmpty: Bool { mutedPeople.isEmpty && mutedCheckIns.isEmpty && mutedVisits.isEmpty }
    }

    private struct Response: Codable {
        let success: Bool
        let preferences: Preferences
    }

    func fetch(completion: @escaping (Result<Preferences, APIError>) -> Void) {
        APIService.shared.request(endpoint: "network/feed-preferences", method: .get) { (result: Result<Response, APIError>) in
            DispatchQueue.main.async { completion(result.map(\.preferences)) }
        }
    }

    func mute(_ request: FeedMuteRequest, completion: ((Result<Preferences, APIError>) -> Void)? = nil) {
        change("mute", request, completion: completion)
    }

    func unmute(_ request: FeedMuteRequest, completion: ((Result<Preferences, APIError>) -> Void)? = nil) {
        change("unmute", request, completion: completion)
    }

    private func change(_ verb: String, _ request: FeedMuteRequest, completion: ((Result<Preferences, APIError>) -> Void)?) {
        var body: [String: Any] = ["kind": request.kind.rawValue, "actorId": request.actorId]
        if let key = request.placeKey { body["placeKey"] = key }
        if let name = request.placeName { body["placeName"] = name }
        if let id = request.activityId { body["activityId"] = id }
        APIService.shared.request(endpoint: "network/feed-preferences/\(verb)", method: .post, body: body) { (result: Result<Response, APIError>) in
            DispatchQueue.main.async {
                if case .success = result { NotificationCenter.default.post(name: Self.changed, object: nil) }
                completion?(result.map(\.preferences))
            }
        }
    }
}
