import Foundation

/// A widget idea from the Manage sheet to the team (Wes, 2026-11-28).
/// Server: POST widgets/suggestions, services/widgetSuggestionService.js —
/// stored and sent to the admin as it arrives.
final class WidgetSuggestionService {
    static let shared = WidgetSuggestionService()

    private struct Envelope: Codable { let success: Bool }

    /// `enabledWidgetIds` tells the team which widgets the person already
    /// uses, so the idea reads in context.
    func submit(text: String, enabledWidgetIds: [String], completion: @escaping (Result<Void, Error>) -> Void) {
        var body: [String: Any] = ["text": text, "source": "manage", "enabledWidgetIds": enabledWidgetIds]
        if let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String {
            body["appVersion"] = version
        }
        APIService.shared.request(endpoint: "widgets/suggestions", method: .post, body: body, requiresAuth: true) {
            (result: Result<Envelope, APIError>) in
            completion(result.map { _ in () }.mapError { $0 as Error })
        }
    }
}
