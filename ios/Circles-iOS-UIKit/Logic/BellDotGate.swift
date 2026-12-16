import Foundation

/// When the home bell's red dot may show.
///
/// The dot is a count asked of the server, and two things used to bring it
/// back after the Notifications screen had been read (Wes, 2026-12-01: "I
/// have to click the notification bell twice in order to see the red dot go
/// away"): leaving that screen marks everything read, but Home asked for the
/// count in the same moment, got the count from before, and kept it as
/// "fresh" for five seconds.
///
/// So: opening the bell hides the dot there and then, nothing asked before the
/// read was recorded may show it again, and the first count trusted afterwards
/// is one asked after the server recorded the read.
struct BellDotGate {

    /// How long an answer is reused instead of asking again
    static let freshFor: TimeInterval = 5

    enum Ask: Equatable {
        /// The Notifications screen is open or was just read: keep the dot hidden
        case hidden
        /// A recent answer: show the dot when `show`
        case known(show: Bool)
        /// A request is already on its way and will answer
        case waiting
        /// Ask the server, and hand the token back with the answer
        case fetch(token: Int)
    }

    private var generation = 0
    private var isOpen = false
    private var inFlight = false
    private var last: (count: Int, at: Date)?

    /// The bell was tapped: its notifications are on screen
    mutating func opened() {
        isOpen = true
        invalidate()
    }

    /// The server recorded everything as read (or the attempt finished)
    mutating func markedRead() {
        isOpen = false
        invalidate()
    }

    /// Anything asked before now describes the past
    private mutating func invalidate() {
        generation += 1
        inFlight = false
        last = nil
    }

    mutating func ask(now: Date = Date()) -> Ask {
        if isOpen { return .hidden }
        if let last, now.timeIntervalSince(last.at) < Self.freshFor { return .known(show: last.count > 0) }
        if inFlight { return .waiting }
        inFlight = true
        return .fetch(token: generation)
    }

    /// The live stream reported the unread count, or with nil that a new
    /// unread notification exists (so there is at least one). Returns whether
    /// to show the dot, or nil while the Notifications screen is open. A
    /// request asked before this is older news and no longer answers.
    mutating func streamed(count: Int?, now: Date = Date()) -> Bool? {
        if isOpen { return nil }
        let known = count ?? max(last?.count ?? 0, 1)
        invalidate()
        last = (known, now)
        return known > 0
    }

    /// The server answered (`count` nil when the request failed). Returns
    /// whether to show the dot, or nil when the answer is out of date and
    /// must not touch it.
    mutating func answered(count: Int?, token: Int, now: Date = Date()) -> Bool? {
        guard token == generation else { return nil }
        inFlight = false
        guard let count else { return false }
        last = (count, now)
        return count > 0
    }
}
