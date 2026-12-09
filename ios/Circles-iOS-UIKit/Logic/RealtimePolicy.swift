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

    /// Wait before reconnect attempt `attempt` (1 = the first after a drop):
    /// 2, 4, 8, 16, 30 seconds, each spread from half to one and a half times
    /// so phones that dropped together do not come back in the same second.
    /// `random` is 0..<1.
    static func reconnectDelay(attempt: Int, random: Double) -> TimeInterval {
        let step = max(1, min(attempt, 5))
        let base = min(pow(2.0, Double(step)), 30)
        return base * (0.5 + min(max(random, 0), 1))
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
