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
        // Reels shared by the network only once the server says they're on
        if ReelsForYouPreference.sharedOnServer { query["kinds"] = "shared" }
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

    // MARK: - Reels shared from Instagram, TikTok and YouTube (2026-12-19)

    /// This week's (or `days`') reels the network shared, newest first.
    func fetchNetworkShared(days: Int = 7, completion: @escaping (Result<SharedReelsPage, APIError>) -> Void) {
        APIService.shared.request(endpoint: "reels/shared/network", method: .get, queryParams: ["days": String(days), "mine": "1"], requiresAuth: true) {
            (result: Result<Envelope<SharedReelsPage>, APIError>) in
            completion(result.map(\.data))
        }
    }

    /// Hide a shared reel from this person's stream and list.
    func hideShared(key: String, completion: ((Bool) -> Void)? = nil) {
        APIService.shared.request(endpoint: "reels/shared/\(Self.pathKey(key))/hide", method: .post, requiresAuth: true) {
            (result: Result<SimpleAPIResponse, APIError>) in
            if case .success = result { completion?(true) } else { completion?(false) }
        }
    }

    /// Report a shared reel (three reports hide it until it's looked at).
    func reportShared(key: String, reason: String?, completion: ((Bool) -> Void)? = nil) {
        var body: [String: Any] = [:]
        if let reason { body["reason"] = reason }
        APIService.shared.request(endpoint: "reels/shared/\(Self.pathKey(key))/report", method: .post, body: body, requiresAuth: true) {
            (result: Result<SimpleAPIResponse, APIError>) in
            if case .success = result { completion?(true) } else { completion?(false) }
        }
    }

    /// Take back this person's own share.
    func removeShare(key: String, completion: ((Bool) -> Void)? = nil) {
        APIService.shared.request(endpoint: "reels/shared/\(Self.pathKey(key))", method: .delete, requiresAuth: true) {
            (result: Result<SimpleAPIResponse, APIError>) in
            if case .success = result { completion?(true) } else { completion?(false) }
        }
    }

    /// The bare reel key (the feed's items carry `s:`)
    static func pathKey(_ key: String) -> String { key.hasPrefix("s:") ? String(key.dropFirst(2)) : key }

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
