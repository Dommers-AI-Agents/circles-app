import Foundation

/// The rules for the live-updates stream and the polling that backs it up
/// (capacity audit, 2026-12-09). Every open app used to hold a stream until
/// the server cut it, long after the phone had left, and to ask for unread
/// messages every 10 seconds whether or not the stream was already
/// delivering them. Pure: no UIKit, no services.
enum RealtimePolicy {

    /// Sent as `X-FC-Stream`. 2 = this build closes the stream when it goes
    /// to the background and reconnects after any ending, so the server lets
    /// the stream live longer and ends it cleanly.
    static let streamVersion = "2"

    /// The server's switch (missing = on). Off: no stream, polling only.
    static func streamEnabled(_ config: ClientConfig.Realtime?) -> Bool {
        config?.stream ?? true
    }

    /// The stream and both polls run only while the app is on screen. A
    /// launch iOS makes in the background (a push, a location event) has not
    /// reached the foreground yet, and used to hold a stream for 9 minutes
    /// with nobody looking (capacity audit, 2026-12-16).
    static func liveWorkAllowed(hasReachedForeground: Bool, inBackground: Bool) -> Bool {
        hasReachedForeground && !inBackground
    }

    /// Wait before reconnect attempt `attempt` (1 = the first after a drop):
    /// 10, 20, 40, 80, 160, 200 seconds, each spread from half to one and a
    /// half times (5-15 s first, never past 5 minutes) so phones that dropped
    /// together do not come back in the same second.
    /// `random` is 0..<1.
    static func reconnectDelay(attempt: Int, random: Double) -> TimeInterval {
        let step = max(1, min(attempt, 6))
        let base = min(10 * pow(2.0, Double(step - 1)), 200)
        return base * (0.5 + min(max(random, 0), 1))
    }

    /// What to do after the stream failed
    enum StreamRetry: Equatable {
        /// Try again after this many seconds
        case after(TimeInterval)
        /// The server refused this sign-in (401/403): asking again with the
        /// same token gets the same answer, so wait for a new one
        case waitForNewToken
    }

    /// The longest a server's `Retry-After` is obeyed
    static let longestRetryAfter: TimeInterval = 900

    /// `status`: the HTTP answer when the server refused the stream, nil when
    /// the connection dropped. `retryAfter`: the server's `Retry-After` on a
    /// 429/503, which is never undercut, only spread upward.
    static func streamRetry(status: Int?, retryAfter: TimeInterval?, attempt: Int, random: Double) -> StreamRetry {
        if status == 401 || status == 403 { return .waitForNewToken }
        let backoff = reconnectDelay(attempt: attempt, random: random)
        if status == 429 || status == 503, let retryAfter, retryAfter > 0 {
            let asked = min(retryAfter, longestRetryAfter) * (1 + 0.5 * min(max(random, 0), 1))
            return .after(max(backoff, asked))
        }
        return .after(backoff)
    }

    /// A stream has to stay healthy this long before a drop counts as the
    /// first again. One that connects and dies at once keeps backing off.
    static let healthyResetSeconds: TimeInterval = 60

    /// The attempt number for the reconnect after a stream ended.
    /// `healthyFor`: how long it had been delivering, nil if it never did.
    static func nextReconnectAttempt(previous: Int, healthyFor: TimeInterval?) -> Int {
        if let healthyFor, healthyFor >= healthyResetSeconds { return 1 }
        return max(0, previous) + 1
    }

    /// Wait before reconnecting after the server ended the stream on purpose
    /// (its lifetime was up): nothing is wrong, so no backoff, only a spread.
    static func resumeDelay(random: Double) -> TimeInterval {
        0.5 + 2.5 * min(max(random, 0), 1)
    }

    /// Seconds between unread-message checks. With a healthy stream new
    /// messages arrive on it and the check is only a safety net.
    static func messagePollInterval(messagesTabActive: Bool, streamHealthy: Bool,
                                    config: ClientConfig.Realtime?) -> TimeInterval {
        if streamHealthy {
            let quiet = TimeInterval(max(15, config?.messagePollSeconds ?? 60))
            return messagesTabActive ? min(20, quiet) : quiet
        }
        let noStream = TimeInterval(max(5, config?.messagePollSecondsNoStream ?? 10))
        return messagesTabActive ? min(5, noStream) : noStream
    }

    /// What a message check fetches besides the unread count
    struct MessageRefresh: Equatable {
        /// The conversation list
        var list = false
        /// The chat that is on screen
        var openChat = false
    }

    /// The periodic check. Besides the unread count it reloads the
    /// conversation list only while that screen is showing, and the chat
    /// on screen (the stream brings new messages, but edits and read
    /// receipts only arrive this way). It used to reload the list and every
    /// chat opened this session, every time.
    static func messageTick(streamHealthy: Bool, conversationsVisible: Bool, chatOpen: Bool) -> MessageRefresh {
        MessageRefresh(list: conversationsVisible, openChat: chatOpen)
    }

    /// The unread count came back from a tick: a changed count means
    /// something arrived, so fetch what the tick did not already.
    static func afterUnreadCount(changed: Bool, chatOpen: Bool, tick: MessageRefresh) -> MessageRefresh {
        guard changed else { return MessageRefresh() }
        return MessageRefresh(list: !tick.list, openChat: chatOpen && !tick.openChat)
    }

    /// Seconds between checks of the bell's unread count. The stream reports
    /// new notifications, so with a healthy one this is a safety net (it
    /// used to be every 30 s regardless).
    static func bellPollInterval(streamHealthy: Bool) -> TimeInterval {
        streamHealthy ? 300 : 30
    }

    /// Whether Home asks the server for the bell's count when an activity
    /// event (`place_added`, `new_activity`, ...) arrives. The stream sends
    /// `new_notification` / `notification_count` for the bell itself, so
    /// with a healthy stream that request only repeated what was coming.
    static func bellFetchOnActivityEvent(streamHealthy: Bool) -> Bool {
        !streamHealthy
    }

    /// Wait before retry `attempt` (1...) of registering this phone for
    /// pushes; nil = stop (the next launch tries again). It used to retry
    /// every 5 seconds for as long as the server kept failing.
    static func deviceTokenRetryDelay(attempt: Int) -> TimeInterval? {
        switch attempt {
        case 1: return 5
        case 2: return 30
        case 3: return 120
        default: return nil
        }
    }
}
