import Testing
import Foundation
@testable import Circles_iOS

@Suite("Bell dot gate")
struct BellDotGateTests {

    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    private func token(_ ask: BellDotGate.Ask) -> Int? {
        if case .fetch(let token) = ask { return token }
        return nil
    }

    @Test("An unread count shows the dot, and is reused while fresh")
    func showsAndCaches() throws {
        var gate = BellDotGate()
        let t = try #require(token(gate.ask(now: t0)))
        #expect(gate.ask(now: t0) == .waiting)
        #expect(gate.answered(count: 3, token: t, now: t0) == true)
        #expect(gate.ask(now: t0.addingTimeInterval(4)) == .known(show: true))
        #expect(token(gate.ask(now: t0.addingTimeInterval(6))) != nil)
    }

    @Test("Opening the bell hides the dot until the read is recorded")
    func openedHides() throws {
        var gate = BellDotGate()
        let t = try #require(token(gate.ask(now: t0)))
        _ = gate.answered(count: 2, token: t, now: t0)
        gate.opened()
        #expect(gate.ask(now: t0.addingTimeInterval(1)) == .hidden)
    }

    @Test("A count asked before the read was recorded never brings the dot back")
    func staleAnswerIgnored() throws {
        var gate = BellDotGate()
        // Notifications opened another way (a push), so `opened` never ran:
        // Home asks as the screen closes, before the server has the read
        let stale = try #require(token(gate.ask(now: t0)))
        gate.markedRead()
        #expect(gate.answered(count: 2, token: stale, now: t0) == nil)
        // and the next ask goes to the server instead of waiting on the old one
        let fresh = try #require(token(gate.ask(now: t0)))
        #expect(gate.answered(count: 0, token: fresh, now: t0) == false)
    }

    @Test("A count kept from before the read is thrown away")
    func cacheDroppedOnRead() throws {
        var gate = BellDotGate()
        let t = try #require(token(gate.ask(now: t0)))
        _ = gate.answered(count: 2, token: t, now: t0)
        gate.markedRead()
        #expect(token(gate.ask(now: t0.addingTimeInterval(1))) != nil)
    }

    @Test("Bell tapped, read, back on Home: the dot stays off; a new one shows it again")
    func fullRoundTrip() throws {
        var gate = BellDotGate()
        let first = try #require(token(gate.ask(now: t0)))
        _ = gate.answered(count: 1, token: first, now: t0)
        gate.opened()
        #expect(gate.ask(now: t0.addingTimeInterval(2)) == .hidden)   // Home reappearing
        gate.markedRead()
        let after = try #require(token(gate.ask(now: t0.addingTimeInterval(2))))
        #expect(gate.answered(count: 0, token: after, now: t0.addingTimeInterval(2)) == false)
        let later = try #require(token(gate.ask(now: t0.addingTimeInterval(60))))
        #expect(gate.answered(count: 1, token: later, now: t0.addingTimeInterval(60)) == true)
    }

    @Test("A failed request hides the dot and is not kept")
    func failure() throws {
        var gate = BellDotGate()
        let t = try #require(token(gate.ask(now: t0)))
        #expect(gate.answered(count: nil, token: t, now: t0) == false)
        #expect(token(gate.ask(now: t0)) != nil)
    }

    @Test("A count from the stream shows the dot without asking")
    func streamedCount() {
        var gate = BellDotGate()
        #expect(gate.streamed(count: 2, now: t0) == true)
        #expect(gate.ask(now: t0.addingTimeInterval(1)) == .known(show: true))
        #expect(gate.streamed(count: 0, now: t0.addingTimeInterval(2)) == false)
    }

    @Test("A new notification on the stream means at least one unread")
    func streamedNew() {
        var gate = BellDotGate()
        #expect(gate.streamed(count: nil, now: t0) == true)
        #expect(gate.ask(now: t0) == .known(show: true))
    }

    @Test("The stream outranks a request asked before it")
    func streamedDropsOlderAnswer() throws {
        var gate = BellDotGate()
        let t = try #require(token(gate.ask(now: t0)))
        #expect(gate.streamed(count: 1, now: t0) == true)
        // The request was asked before the notification existed
        #expect(gate.answered(count: 0, token: t, now: t0) == nil)
        #expect(gate.ask(now: t0) == .known(show: true))
    }

    @Test("The stream can't show the dot while the bell is open")
    func streamedWhileOpen() {
        var gate = BellDotGate()
        gate.opened()
        #expect(gate.streamed(count: 4, now: t0) == nil)
        #expect(gate.ask(now: t0) == .hidden)
    }
}
