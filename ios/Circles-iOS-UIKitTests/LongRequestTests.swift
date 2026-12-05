import Foundation
import Testing
@testable import Circles_iOS

/// Long server work (menu reads, the circle advisor, imports): a longer
/// timeout, kept alive in the background, and a dropped connection told as
/// one (2026-12-05: a website menu read lost when the app was left).
struct LongRequestTests {
    @Test(arguments: ["rewards/venues/abc123/scan", "circles/advisor", "import/prepare", "import/execute"])
    func longRunningEndpoints(endpoint: String) {
        #expect(APIService.isLongRunning(endpoint: endpoint))
    }

    @Test(arguments: ["rewards/venues/abc123", "rewards/scan", "circles", "places/import-status"])
    func ordinaryEndpoints(endpoint: String) {
        #expect(!APIService.isLongRunning(endpoint: endpoint))
    }

    @Test func serverWordsWin() {
        let body = try! JSONSerialization.data(withJSONObject: ["success": false, "message": "That’s 10 scans today. Try again tomorrow."])
        #expect(VenueScanController.message(for: .httpError(429, body)) == "That’s 10 scans today. Try again tomorrow.")
    }

    @Test func droppedConnectionIsNotABadPhoto() {
        let lost = VenueScanController.message(for: .requestFailed(URLError(.networkConnectionLost)))
        #expect(lost.contains("connection dropped"))
        #expect(VenueScanController.message(for: .noInternet) == lost)
        #expect(!lost.contains("photo"))
    }

    @Test func otherFailuresDontBlameAPhoto() {
        #expect(!VenueScanController.message(for: .serverError).contains("photo"))
    }
}
