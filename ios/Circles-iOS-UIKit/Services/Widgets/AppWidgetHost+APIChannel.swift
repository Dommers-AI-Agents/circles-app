import UIKit
import SwiftUI
import FavWidgets
import FavWidgetsCore
import StripeApplePay
import PassKit

/// The authenticated widgets/ API channel.
extension AppWidgetHost {
    // MARK: - Widget API channel

    /// Authenticated raw call for widget-owned endpoints. Only `widgets/`
    /// paths are allowed; the widget package never sees the token.
    func request(_ request: WidgetAPIRequest) async throws -> Data {
        guard request.path.hasPrefix("widgets/"), !request.path.contains("..") else {
            throw WidgetAPIError(status: 403, message: "Path not allowed")
        }
        guard let token = KeychainService.shared.getAuthToken(), !token.isEmpty else {
            throw WidgetAPIError(status: 401, message: "Sign in to continue")
        }
        guard let url = URL(string: "\(APIEnvironment.current.baseURL)/\(request.path)") else {
            throw WidgetAPIError(status: 400, message: "Bad request")
        }
        var urlRequest = URLRequest(url: url)
        // Same budget as APIService; the shared session's 60 s default left
        // widget spinners hanging a full minute on a dead connection.
        urlRequest.timeoutInterval = 30
        urlRequest.httpMethod = request.method.rawValue
        urlRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        urlRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        // The server gates widgets on this build (Dog Park needs 1.4.1)
        APIService.addAppVersionHeaders(to: &urlRequest)
        if let body = request.body {
            urlRequest.httpBody = body
            urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        // Calls that move points carry this install's App Attest assertion,
        // the same headers APIService.attestedRequest sends (a store widget's
        // Redeem a code, 2026-11-30)
        if WidgetAttestedPaths.needsAttest(method: request.method.rawValue, path: request.path) {
            let headers = await withCheckedContinuation { continuation in
                AppAttestService.shared.headers(method: request.method.rawValue, endpoint: request.path) {
                    continuation.resume(returning: $0)
                }
            }
            for (field, value) in headers { urlRequest.setValue(value, forHTTPHeaderField: field) }
        }
                let (data, response) = try await URLSession.shared.data(for: urlRequest)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let message = APIError.serverMessage(from: data) ?? "Request failed (\(status))"
            throw WidgetAPIError(status: status, code: body?["code"] as? String, message: message)
        }
        return data
    }

}
