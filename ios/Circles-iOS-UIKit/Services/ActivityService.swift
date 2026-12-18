import Foundation

class ActivityService {
    
    // MARK: - Singleton
    static let shared = ActivityService()
    
    private init() {}
    
    // MARK: - Activity Methods
    
    /// The feed's first page. A launch asked for it 2-3 times in a row (the
    /// preload, Home, the home-screen widget's snapshot; capacity audit
    /// 2026-12-16): callers that pass `reuseRecent` share one answer.
    private let firstPage = RecentLoad<ActivityResponse>()
    private var firstPageUser: String?

    /// Fetch network activities.
    /// `cursor`: the page below this one (the last page's `nextCursor`, or
    /// the oldest card's time); nil = the first page. The feed pages by
    /// cursor (2026-12-18): once a person's visits to one place fold into
    /// one card, row offsets no longer line up with what's on screen.
    /// `reuseRecent`: a launch or background caller that takes the first
    /// page another one just got. The feed itself (open, pull to refresh, a
    /// new-activity event) always asks the server.
    func getNetworkActivities(limit: Int = 20, cursor: String? = nil, since: Date? = nil, reuseRecent: Bool = false,
                              completion: @escaping (Result<ActivityResponse, Error>) -> Void) {
        guard limit == 20, cursor == nil, since == nil else {
            requestNetworkActivities(limit: limit, cursor: cursor, since: since, completion: completion)
            return
        }
        guard Thread.isMainThread else {
            DispatchQueue.main.async {
                self.getNetworkActivities(limit: limit, cursor: cursor, since: since, reuseRecent: reuseRecent, completion: completion)
            }
            return
        }
        // Never one account's feed (or one order's) for the next
        let user = (AuthService.shared.getUserId() ?? "") + "|" + ActivityFeedPreference.orderParameter
        if user != firstPageUser {
            firstPage.reset()
            firstPageUser = user
        }
        firstPage.load(mayReuse: reuseRecent, fetch: { done in
            self.requestNetworkActivities(limit: limit, cursor: cursor, since: since, completion: done)
        }, completion: completion)
    }

    private func requestNetworkActivities(limit: Int, cursor: String?, since: Date?, completion: @escaping (Result<ActivityResponse, Error>) -> Void) {
        var queryParams: [String: String] = [
            "limit": "\(limit)",
            // smart = one card per person per place, nudged order; recent = every row in time order
            "order": ActivityFeedPreference.orderParameter
        ]
        if let cursor { queryParams["cursor"] = cursor }
        
        if let since = since {
            let formatter = ISO8601DateFormatter()
            queryParams["since"] = formatter.string(from: since)
        }
        
        Logger.debug("🔍 ActivityService: Fetching network activities with params: \(queryParams)")
        
        APIService.shared.request(
            endpoint: "network/activities",
            method: .get,
            queryParams: queryParams
        ) { (result: Result<ActivityResponse, APIError>) in
            switch result {
            case .success(let response):
                Logger.debug("✅ ActivityService: Received \(response.activities.count) activities")
                Logger.debug("📊 ActivityService: Response - success: \(response.success), count: \(response.count), hasMore: \(response.hasMore)")
                if !response.activities.isEmpty {
                    Logger.debug("🎯 ActivityService: First activity type: \(response.activities[0].type.rawValue)")
                    Logger.debug("🎯 ActivityService: First activity actor: \(response.activities[0].actor?.displayName ?? "Unknown")")
                }
                completion(.success(response))
            case .failure(let error):
                Logger.debug("❌ ActivityService: Error fetching activities: \(error)")
                Logger.debug("🔍 ActivityService: Error details - \(error.localizedDescription)")
                if case .httpError(let statusCode, let data) = error {
                    Logger.debug("🔍 ActivityService: HTTP \(statusCode)")
                    if let data = data, let errorString = String(data: data, encoding: .utf8) {
                        Logger.debug("🔍 ActivityService: Error response: \(errorString)")
                    }
                }
                completion(.failure(error))
            }
        }
    }
    
    /// Mark activities as read
    func markActivitiesAsRead(activityIds: [String], completion: @escaping (Result<Bool, Error>) -> Void) {
        let body = ["activityIds": activityIds]
        
        APIService.shared.request(
            endpoint: "network/activities/mark-read",
            method: .put,
            body: body
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(true))
            case .failure(let error):
                Logger.debug("❌ Error marking activities as read: \(error)")
                completion(.failure(error))
            }
        }
    }
}

// MARK: - Response Models

struct ActivityResponse: Codable {
    let success: Bool
    let activities: [Activity]
    let count: Int
    let hasMore: Bool
    /// Where the next page starts (servers from 2026-12-18)
    var nextCursor: String? = nil
    /// Every row from this time on is in this page or folded into a card in
    /// it: a card on screen from that span that isn't here is gone (deleted,
    /// muted, or folded into a newer visit)
    var coversSince: Date? = nil
}