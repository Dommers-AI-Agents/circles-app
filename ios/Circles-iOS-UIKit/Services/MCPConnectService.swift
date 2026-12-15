import Foundation

/// A one-time code that signs the owner into the FavCircles connector in
/// Claude or ChatGPT without a password (backend services/mcpConnectCodes,
/// 2026-12-15). Lives 15 minutes, works once.
final class MCPConnectService {
    static let shared = MCPConnectService()

    struct Code: Decodable { let code: String; let expiresAt: String }
    private struct Envelope: Decodable { let success: Bool; let data: Code }

    func mintCode(venueId: String?, app: StoreAIApp, completion: @escaping (Result<Code, Error>) -> Void) {
        var body: [String: Any] = ["app": app.rawValue]
        if let venueId { body["venueId"] = venueId }
        APIService.shared.request(endpoint: "mcp-connect/code", method: .post, body: body) { (result: Result<Envelope, APIError>) in
            DispatchQueue.main.async {
                switch result {
                case .success(let envelope): completion(.success(envelope.data))
                case .failure(let error): completion(.failure(error))
                }
            }
        }
    }
}
