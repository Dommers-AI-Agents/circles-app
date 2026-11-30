import CryptoKit
import Foundation

/// What the phone signs for a protected request, and the headers it sends
/// (2026-11-01). Must match the server's appAttestService.clientDataFor:
/// "<METHOD> <path> <unix time>". Pure.
enum AppAttestRequest {

    static func clientData(method: String, path: String, time: Int) -> Data {
        Data("\(method.uppercased()) \(path) \(time)".utf8)
    }

    static func clientDataHash(method: String, path: String, time: Int) -> Data {
        Data(SHA256.hash(data: clientData(method: method, path: path, time: time)))
    }

    /// The request path the server sees for an APIService endpoint
    /// ("rewards/scan" → "/api/rewards/scan")
    static func path(baseURL: String, endpoint: String) -> String {
        URL(string: "\(baseURL)/\(endpoint)")?.path ?? "/\(endpoint)"
    }

    static func headers(keyId: String?, assertion: Data?, time: Int, capable: Bool) -> [String: String] {
        var headers: [String: String] = capable ? ["X-App-Attest-Capable": "1"] : [:]
        if let keyId, let assertion {
            headers["X-App-Attest-Key"] = keyId
            headers["X-App-Attest-Assertion"] = assertion.base64EncodedString()
            headers["X-App-Attest-Time"] = String(time)
        }
        return headers
    }
}

/// Which widget calls carry the App Attest assertion: the ones the server
/// checks with appAttestMonitor (routes/widgetRoutes.js). Today that's a
/// store widget's Redeem a code, which moves points (2026-11-30). Widgets
/// call through AppWidgetHost's own channel, not APIService.attestedRequest,
/// so this list is how that channel knows. Pure.
enum WidgetAttestedPaths {
    static func needsAttest(method: String, path: String) -> Bool {
        let trimmed = path.split(separator: "?").first.map(String.init) ?? path
        let parts = trimmed.split(separator: "/").map(String.init)
        // POST widgets/stores/<widgetId>/redeem
        return method.uppercased() == "POST" && parts.count == 4
            && parts[0] == "widgets" && parts[1] == "stores" && parts[3] == "redeem"
    }
}
