import Foundation

/// A friend coin (2026-12-05): the printed compass coin whose QR and NFC
/// chip welcome a friend of its owner. Every coin looks the same; the code
/// is the only thing that's theirs. Super-users only.
struct FriendCoin: Codable, Equatable {
    let code: String
    /// What gets written onto the NFC chip (the same link as the QR)
    let url: String
    let userId: String
    let ownerName: String?
    let ownerPhoto: String?
    let active: Bool
    let scans: Int?
    let createdAt: String?
    let lastScannedAt: String?
    let nfcWrittenAt: String?
}

struct FriendCoinList: Codable { let coins: [FriendCoin] }
struct FriendCoinCreated: Codable { let code: String; let url: String; let userId: String; let active: Bool }
private struct FriendCoinAck: Codable { let success: Bool }

/// GET/POST /api/scan-actions/friend-coins (backend scanActionService)
final class FriendCoinService {
    static let shared = FriendCoinService()
    private init() {}

    func list(completion: @escaping (Result<[FriendCoin], Error>) -> Void) {
        APIService.shared.request(endpoint: "scan-actions/friend-coins", method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<FriendCoinList>, APIError>) in
            completion(result.map(\.data.coins).mapError { $0 as Error })
        }
    }

    func create(for userId: String, completion: @escaping (Result<FriendCoinCreated, Error>) -> Void) {
        APIService.shared.request(endpoint: "scan-actions/friend-coins", method: .post, body: ["userId": userId], requiresAuth: true) {
            (result: Result<RewardsEnvelope<FriendCoinCreated>, APIError>) in
            completion(result.map(\.data).mapError { $0 as Error })
        }
    }

    func setActive(code: String, active: Bool, completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(endpoint: "scan-actions/friend-coins/\(code)/active", method: .post, body: ["active": active], requiresAuth: true) {
            (result: Result<FriendCoinAck, APIError>) in
            completion(result.map { _ in () }.mapError { $0 as Error })
        }
    }

    /// The phone wrote the coin's link onto its chip
    func markWritten(code: String, completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(endpoint: "scan-actions/friend-coins/\(code)/written", method: .post, requiresAuth: true) {
            (result: Result<FriendCoinAck, APIError>) in
            completion(result.map { _ in () }.mapError { $0 as Error })
        }
    }
}
