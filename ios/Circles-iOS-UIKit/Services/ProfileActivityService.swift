import Foundation

/// The signed-in user's own history for Profile › Activity.
final class ProfileActivityService {
    static let shared = ProfileActivityService()

    func fetchPage(filter: ProfileActivityTimeline.Filter, cursor: String?, limit: Int = 30, cards: Bool = false,
                   completion: @escaping (Result<OwnActivityPage, APIError>) -> Void) {
        var endpoint = "users/me/activity?filter=\(filter.rawValue)&limit=\(limit)"
        if cards { endpoint += "&cards=1" }
        // "One card per place": your visits to one place are one row (off: every visit its own row)
        endpoint += "&order=\(ActivityFeedPreference.orderParameter)"
        if let cursor, let encoded = cursor.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            endpoint += "&cursor=\(encoded)"
        }
        APIService.shared.request(endpoint: endpoint, method: .get, requiresAuth: true) { (result: Result<OwnActivityPage, APIError>) in
            DispatchQueue.main.async { completion(result) }
        }
    }

    /// The last `months` months, newest first (the card's "Past months").
    func fetchHistory(months: Int = 12, completion: @escaping (Result<[OwnActivityMonth], APIError>) -> Void) {
        let zone = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "UTC"
        APIService.shared.request(endpoint: "users/me/activity/history?months=\(months)&timezone=\(zone)", method: .get, requiresAuth: true) {
            (result: Result<OwnActivityHistoryResponse, APIError>) in
            DispatchQueue.main.async { completion(result.map(\.months)) }
        }
    }

    func fetchSummary(month: String? = nil, completion: @escaping (Result<OwnActivitySummary, APIError>) -> Void) {
        let zone = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "UTC"
        var endpoint = "users/me/activity/summary?timezone=\(zone)"
        if let month { endpoint += "&month=\(month)" }
        APIService.shared.request(endpoint: endpoint, method: .get, requiresAuth: true) { (result: Result<OwnActivitySummaryResponse, APIError>) in
            DispatchQueue.main.async { completion(result.map(\.summary)) }
        }
    }
}
