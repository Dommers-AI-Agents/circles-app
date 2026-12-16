import Testing
import Foundation
@testable import Circles_iOS

struct RequestRetryPolicyTests {

    private func delay(_ failure: RequestRetryPolicy.Failure, safe: Bool, attempt: Int = 1,
                       retryAfter: TimeInterval? = nil, random: Double = 0.5) -> TimeInterval? {
        RequestRetryPolicy.retryDelay(replaySafe: safe, failure: failure, attempt: attempt,
                                      retryAfter: retryAfter, random: random)
    }

    @Test func readsAreReplaySafeAndWritesOnlyWhenTheCallerSaysSo() {
        #expect(RequestRetryPolicy.replaySafe(method: "GET", callerSaysSo: false) == true)
        for method in ["POST", "PUT", "PATCH", "DELETE"] {
            #expect(RequestRetryPolicy.replaySafe(method: method, callerSaysSo: false) == false)
            #expect(RequestRetryPolicy.replaySafe(method: method, callerSaysSo: true) == true)
        }
    }

    @Test func connectionErrorsAreSortedByWhetherTheServerWasReached() {
        #expect(RequestRetryPolicy.failure(for: .cannotConnectToHost) == .neverSent)
        #expect(RequestRetryPolicy.failure(for: .cannotFindHost) == .neverSent)
        #expect(RequestRetryPolicy.failure(for: .dnsLookupFailed) == .neverSent)
        #expect(RequestRetryPolicy.failure(for: .notConnectedToInternet) == .neverSent)
        #expect(RequestRetryPolicy.failure(for: .networkConnectionLost) == .connectionLost)
        #expect(RequestRetryPolicy.failure(for: .timedOut) == .connectionLost)
        #expect(RequestRetryPolicy.failure(for: .cancelled) == nil)
        #expect(RequestRetryPolicy.failure(for: .badServerResponse) == nil)
    }

    @Test func aWriteIsNotSentAgainWhenTheServerMayHaveDoneIt() {
        #expect(delay(.http(500), safe: false) == nil)
        #expect(delay(.http(502), safe: false) == nil)
        #expect(delay(.http(503), safe: false, retryAfter: 2) == nil)
        #expect(delay(.connectionLost, safe: false) == nil)
    }

    @Test func aWriteIsSentAgainWhenItNeverArrivedOrWasRefused() {
        #expect(delay(.neverSent, safe: false) == 1)
        #expect(delay(.http(429), safe: false, retryAfter: 4, random: 0) == 4)
    }

    @Test func readsAndVouchedWritesRetryTransientFailures() {
        #expect(delay(.connectionLost, safe: true) == 1)
        #expect(delay(.neverSent, safe: true) == 1)
        #expect(delay(.http(500), safe: true) == 2)
        #expect(delay(.http(502), safe: true) == 2)
    }

    @Test func oneRetryOnly() {
        #expect(RequestRetryPolicy.maxAttempts == 2)
        #expect(delay(.http(500), safe: true, attempt: 2) == nil)
        #expect(delay(.neverSent, safe: true, attempt: 2) == nil)
        #expect(delay(.http(429), safe: true, attempt: 2, retryAfter: 1) == nil)
    }

    @Test func everyWaitIsSpread() {
        #expect(delay(.connectionLost, safe: true, random: 0) == 0.5)
        #expect(delay(.connectionLost, safe: true, random: 1) == 1.5)
        #expect(delay(.http(500), safe: true, random: 0) == 1)
        #expect(delay(.http(500), safe: true, random: 1) == 3)
        #expect(RequestRetryPolicy.spread(4, random: 0) == 2)
        #expect(RequestRetryPolicy.spread(4, random: 1) == 6)
        // A wait the server named is only ever stretched
        #expect(RequestRetryPolicy.spreadUp(4, random: 0) == 4)
        #expect(RequestRetryPolicy.spreadUp(4, random: 1) == 6)
    }

    @Test func retryAfterIsNeverUndercut() {
        #expect(delay(.http(429), safe: true, retryAfter: 4, random: 0) == 4)
        #expect(delay(.http(429), safe: true, retryAfter: 4, random: 1) == 6)
        #expect(delay(.http(503), safe: true, retryAfter: 4, random: 0) == 4)
        // No header: 429 uses a modest default, 503 is not retried
        #expect(delay(.http(429), safe: true, random: 0) == 2)
        #expect(delay(.http(503), safe: true) == nil)
        // Too long to hold the caller: fail instead
        #expect(delay(.http(429), safe: true, retryAfter: 11) == nil)
        #expect(delay(.http(503), safe: true, retryAfter: 60) == nil)
    }

    @Test func otherAnswersAreFinal() {
        #expect(delay(.http(400), safe: true) == nil)
        #expect(delay(.http(404), safe: true) == nil)
        #expect(delay(.http(501), safe: true) == nil)
        #expect(delay(.http(504), safe: true) == nil)
    }

    @Test func retryAfterReadsSecondsOrADate() {
        let now = Date(timeIntervalSince1970: 1_797_379_200) // Wed, 16 Dec 2026 00:00:00 GMT
        #expect(RequestRetryPolicy.retryAfterSeconds("7", now: now) == 7)
        #expect(RequestRetryPolicy.retryAfterSeconds(" 2.5 ", now: now) == 2.5)
        #expect(RequestRetryPolicy.retryAfterSeconds("Wed, 16 Dec 2026 00:00:30 GMT", now: now) == 30)
        #expect(RequestRetryPolicy.retryAfterSeconds("Wed, 16 Dec 2026 00:00:00 GMT", now: now.addingTimeInterval(5)) == nil)
        #expect(RequestRetryPolicy.retryAfterSeconds("0", now: now) == nil)
        #expect(RequestRetryPolicy.retryAfterSeconds("soon", now: now) == nil)
        #expect(RequestRetryPolicy.retryAfterSeconds(nil, now: now) == nil)
    }
}
