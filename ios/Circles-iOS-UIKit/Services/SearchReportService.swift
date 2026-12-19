import Foundation

/// Sends how a search ended (Logic/SearchOutcome) — fire and forget; a
/// failure never shows. POST network/search-report.
enum SearchReportService {
    static func send(_ outcome: SearchOutcome) {
        guard outcome.isReportable else { return }
        APIService.shared.request(endpoint: "network/search-report", method: .post, body: outcome.body) { (_: Result<SimpleAPIResponse, APIError>) in }
    }
}
