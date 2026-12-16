import Foundation
import Testing
@testable import Circles_iOS

/// The real `APIService.request` path for a shared GET: the caller's
/// completion comes back out of the flight exactly once. Uses a request
/// that fails before any network (signed out: no token to send), so it is
/// skipped on a simulator that is signed in.
struct APIServiceSharedRequestTests {
    private struct Answer: Decodable { let success: Bool }

    private final class Counter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0
        func add() { lock.lock(); value += 1; lock.unlock() }
        var count: Int { lock.lock(); defer { lock.unlock() }; return value }
    }

    @Test(.enabled(if: KeychainService.shared.getAuthToken() == nil))
    func aSharedGETAnswersItsCallerExactlyOnce() async {
        let calls = Counter()
        let failed = Counter()
        APIService.shared.request(endpoint: "test/in-flight-\(UUID().uuidString)", method: .get, requiresAuth: true) { (result: Result<Answer, APIError>) in
            calls.add()
            if case .failure = result { failed.add() }
        }
        // Offline or no token: either way it answers at once, with no request sent
        try? await Task.sleep(nanoseconds: 800_000_000)
        #expect(calls.count == 1)
        #expect(failed.count == 1)
    }

    @Test(.enabled(if: KeychainService.shared.getAuthToken() == nil))
    func aCancelledSharedGETNeverAnswers() async {
        let calls = Counter()
        // The throttle holds the second identical request back, so the cancel lands first
        let endpoint = "test/in-flight-\(UUID().uuidString)"
        APIService.shared.request(endpoint: endpoint, method: .get, requiresAuth: true) { (_: Result<Answer, APIError>) in }
        let handle = APIService.shared.request(endpoint: endpoint, method: .get, requiresAuth: true) { (_: Result<Answer, APIError>) in
            calls.add()
        }
        handle.cancel()
        try? await Task.sleep(nanoseconds: 1_200_000_000)
        #expect(calls.count == 0 || !NetworkMonitor.shared.isConnected)
    }
}
