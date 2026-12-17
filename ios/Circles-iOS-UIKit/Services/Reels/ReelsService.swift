import Foundation

/// Reels for You's four calls (backend /api/reels, 2026-12-15).
final class ReelsService {
    static let shared = ReelsService()

    private struct Envelope<T: Decodable>: Decodable { let data: T }
    private struct Recorded: Decodable { let recorded: Int; let duplicate: Bool }

    func fetchFeed(latitude: Double?, longitude: Double?, cursor: String?, session: String,
                   completion: @escaping (Result<ReelFeedPage, APIError>) -> Void) {
        var query: [String: String] = ["limit": "10"]
        if let latitude, let longitude {
            query["lat"] = String(latitude)
            query["lng"] = String(longitude)
        }
        if let cursor { query["cursor"] = cursor }
        if !session.isEmpty { query["session"] = session }
        APIService.shared.request(endpoint: "reels/feed", method: .get, queryParams: query, requiresAuth: true) {
            (result: Result<Envelope<ReelFeedPage>, APIError>) in
            completion(result.map(\.data))
        }
    }

    /// A shared clip, to show first (and who shared it).
    func fetchSharedClip(videoId: String, fromUserId: String?,
                         completion: @escaping (Result<ReelSharedClip, APIError>) -> Void) {
        var query: [String: String] = [:]
        if let fromUserId, !fromUserId.isEmpty { query["from"] = fromUserId }
        APIService.shared.request(endpoint: "reels/clip/\(videoId)", method: .get, queryParams: query, requiresAuth: true) {
            (result: Result<Envelope<ReelSharedClip>, APIError>) in
            completion(result.map(\.data))
        }
    }

    /// Keeps a heart on a YouTube clip (or takes it back). `true` = saved.
    func setLiked(videoId: String, liked: Bool, completion: ((Bool) -> Void)? = nil) {
        APIService.shared.request(endpoint: "reels/likes/\(videoId)", method: liked ? .put : .delete, requiresAuth: true) {
            (result: Result<SimpleAPIResponse, APIError>) in
            if case .success = result { completion?(true) } else { completion?(false) }
        }
    }

    /// The person's hearted clips, newest first.
    func fetchLiked(before: String?, completion: @escaping (Result<ReelLikedPage, APIError>) -> Void) {
        var query: [String: String] = ["limit": "30"]
        if let before { query["before"] = before }
        APIService.shared.request(endpoint: "reels/likes", method: .get, queryParams: query, requiresAuth: true) {
            (result: Result<Envelope<ReelLikedPage>, APIError>) in
            completion(result.map(\.data))
        }
    }

    func fetchInterests(completion: @escaping (Result<ReelInterests, APIError>) -> Void) {
        APIService.shared.request(endpoint: "reels/interests", method: .get, requiresAuth: true) {
            (result: Result<Envelope<ReelInterests>, APIError>) in
            completion(result.map(\.data))
        }
    }

    func saveInterests(_ interests: ReelInterests, completion: @escaping (Result<ReelInterests, APIError>) -> Void) {
        let body: [String: Any] = ["interests": interests.interests, "nearMe": interests.nearMe,
                                   "familyOnly": interests.familyOnly, "sound": interests.sound,
                                   "homeFirst": interests.homeFirst ?? false]
        APIService.shared.request(endpoint: "reels/interests", method: .put, body: body, requiresAuth: true) {
            (result: Result<Envelope<ReelInterests>, APIError>) in
            completion(result.map(\.data))
        }
    }

    /// One batch of watch events; `true` = the server has it (a resend is a no-op).
    func sendEvents(batchId: String, events: [[String: Any]], completion: @escaping (Bool) -> Void) {
        APIService.shared.request(endpoint: "reels/events", method: .post,
                                  body: ["batchId": batchId, "events": events], requiresAuth: true) {
            (result: Result<Envelope<Recorded>, APIError>) in
            if case .success = result { completion(true) } else { completion(false) }
        }
    }
}
