import Foundation
import Testing
@testable import Circles_iOS

/// Identical GETs share one request: who joins, who doesn't, and what a
/// cancel does.
struct InFlightRequestsTests {
    private typealias Flights = InFlightRequests<String>
    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    private func key(_ endpoint: String = "connections", method: String = "GET", query: String = "",
                     hasHeaders: Bool = false, requiresAuth: Bool = true, signIn: Int = 1,
                     type: String = "ConnectionsResponse") -> String? {
        Flights.key(method: method, endpoint: endpoint, query: query, hasHeaders: hasHeaders,
                    requiresAuth: requiresAuth, signIn: signIn, answerType: type)
    }

    @Test func onlyPlainGETsAreShared() {
        #expect(key() != nil)
        #expect(key(method: "POST") == nil)
        #expect(key(method: "DELETE") == nil)
        #expect(key(hasHeaders: true) == nil)
    }

    @Test func onlyRealWritesCountAsAChange() {
        #expect(!Flights.changesServer(method: "GET", endpoint: "connections"))
        #expect(Flights.changesServer(method: "POST", endpoint: "connections/request"))
        #expect(Flights.changesServer(method: "DELETE", endpoint: "connections/c1"))
        // A read sent as a POST
        #expect(!Flights.changesServer(method: "POST", endpoint: "places/batch"))
    }

    @Test func theKeyTellsRequestsApart() {
        #expect(key() == key())
        #expect(key() != key("connections/active-relationships"))
        #expect(key(query: "limit=10") != key(query: "limit=20"))
        #expect(key() != key(type: "OtherResponse"))
        // The next person to sign in never shares the last one's request
        #expect(key(signIn: 1) != key(signIn: 2))
        #expect(key(requiresAuth: false, signIn: 1) == key(requiresAuth: false, signIn: 2))
    }

    @Test func theSecondCallerJoinsAndBothGetTheAnswer() {
        var flights = Flights()
        let first = flights.enter(key: "k", waiter: "a", now: t0)
        let second = flights.enter(key: "k", waiter: "b", now: t0.addingTimeInterval(1))
        guard case .lead(let flight, _) = first else { Issue.record("first should lead"); return }
        #expect(second == .joined(flight: flight, caller: second.caller))
        let r1 = flights.finish(flight: flight)
        #expect(r1 == ["a", "b"])
        #expect(flights.flightCount == 0)
        // Answered: the next caller sends a new request
        if case .joined = flights.enter(key: "k", waiter: "c", now: t0.addingTimeInterval(2)) {
            Issue.record("a finished flight must not be joined")
        }
    }

    @Test func differentKeysDoNotShare() {
        var flights = Flights()
        _ = flights.enter(key: "k1", waiter: "a", now: t0)
        if case .joined = flights.enter(key: "k2", waiter: "b", now: t0) { Issue.record("joined another key") }
        #expect(flights.flightCount == 2)
    }

    @Test func aReadAfterAWriteDoesNotJoinOneSentBefore() {
        var flights = Flights()
        let before = flights.enter(key: "k", waiter: "a", now: t0)
        flights.somethingChanged()
        let after = flights.enter(key: "k", waiter: "b", now: t0)
        guard case .lead = after else { Issue.record("must ask afresh after a write"); return }
        // A third caller joins the fresh one, and the old flight still answers its own caller
        let r2 = flights.enter(key: "k", waiter: "c", now: t0)
        #expect(r2.flight == after.flight)
        let r3 = flights.finish(flight: before.flight)
        #expect(r3 == ["a"])
        let r4 = flights.finish(flight: after.flight)
        #expect(r4 == ["b", "c"])
    }

    @Test func anOldFlightIsNotJoined() {
        var flights = Flights()
        let old = flights.enter(key: "k", waiter: "a", now: t0)
        let late = flights.enter(key: "k", waiter: "b", now: t0.addingTimeInterval(Flights.longestJoin))
        guard case .lead = late else { Issue.record("a stuck flight must not swallow later callers"); return }
        // The old one finishing leaves the newer one joinable
        let r5 = flights.finish(flight: old.flight)
        #expect(r5 == ["a"])
        let r6 = flights.enter(key: "k", waiter: "c", now: t0.addingTimeInterval(Flights.longestJoin + 1))
        #expect(r6.flight == late.flight)
    }

    @Test func aCancelOnlyLeavesUntilNobodyIsWaiting() {
        var flights = Flights()
        let first = flights.enter(key: "k", waiter: "a", now: t0)
        let second = flights.enter(key: "k", waiter: "b", now: t0)
        // The leader cancels: the request goes on for the other caller
        let r7 = flights.leave(flight: first.flight, caller: first.caller)
        #expect(!r7)
        // The last one cancels: cancel the request, and nobody can join it
        let r8 = flights.leave(flight: second.flight, caller: second.caller)
        #expect(r8)
        #expect(flights.flightCount == 0)
        guard case .lead = flights.enter(key: "k", waiter: "c", now: t0) else {
            Issue.record("a cancelled flight must not be joined"); return
        }
    }

    @Test func aCancelledCallerGetsNoAnswer() {
        var flights = Flights()
        let first = flights.enter(key: "k", waiter: "a", now: t0)
        let second = flights.enter(key: "k", waiter: "b", now: t0)
        _ = flights.leave(flight: second.flight, caller: second.caller)
        let r9 = flights.finish(flight: first.flight)
        #expect(r9 == ["a"])
        // Leaving a flight that already answered changes nothing
        let r10 = flights.leave(flight: first.flight, caller: first.caller)
        #expect(!r10)
    }
}
