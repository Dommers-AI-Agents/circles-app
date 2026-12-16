import Foundation

/// When a failed request is sent again, and after how long (capacity audit,
/// 2026-12-16). `APIService` is the one layer that asks; a caller that
/// retries on top multiplies the load exactly when the server is struggling.
///
/// - Every wait is spread at random, so phones that failed together do not
///   come back together.
/// - A write (POST/PUT/PATCH/DELETE) is not sent again after an answer or a
///   drop that leaves it unknown whether the server performed it, unless the
///   caller says a repeat is harmless (`replaySafe`).
/// - A server's `Retry-After` is never undercut.
///
/// Pure: no UIKit, no services.
enum RequestRetryPolicy {

    /// Sends per request, the first included
    static let maxAttempts = 2

    /// The longest wait worth holding a caller for; past it the request fails
    static let longestWait: TimeInterval = 10

    enum Failure: Equatable {
        /// The server was never reached, so nothing happened there
        case neverSent
        /// Dropped or timed out part-way: the server may have acted
        case connectionLost
        /// The server answered with this status
        case http(Int)
    }

    /// The kind of failure a connection error is, nil when it is not one a
    /// second try could fix.
    static func failure(for code: URLError.Code) -> Failure? {
        switch code {
        case .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet:
            return .neverSent
        case .networkConnectionLost, .timedOut:
            return .connectionLost
        default:
            return nil
        }
    }

    /// A read can always be repeated; a write only when the caller vouches
    /// for it (it carries a request id the server dedupes on, or it sets a
    /// value that a repeat sets again).
    static func replaySafe(method: String, callerSaysSo: Bool) -> Bool {
        method.uppercased() == "GET" || callerSaysSo
    }

    /// Seconds to wait before sending again, nil = don't.
    /// - attempt: sends made so far (1 = only the original).
    /// - retryAfter: the server's `Retry-After`, when it sent one.
    /// - random: 0..<1.
    static func retryDelay(replaySafe: Bool, failure: Failure, attempt: Int,
                           retryAfter: TimeInterval? = nil, random: Double) -> TimeInterval? {
        guard attempt < maxAttempts else { return nil }
        switch failure {
        case .neverSent:
            return spread(1, random: random)
        case .connectionLost:
            return replaySafe ? spread(1, random: random) : nil
        case .http(500), .http(502):
            // The handler may have done its work before failing
            return replaySafe ? spread(2, random: random) : nil
        case .http(429):
            // Refused before it ran, so any method may ask again
            return wait(asked: retryAfter ?? 2, random: random)
        case .http(503):
            // Only when the server says when; unknown for a write
            guard replaySafe, let retryAfter else { return nil }
            return wait(asked: retryAfter, random: random)
        case .http:
            return nil
        }
    }

    /// `base` spread from half to one and a half times
    static func spread(_ base: TimeInterval, random: Double) -> TimeInterval {
        base * (0.5 + min(max(random, 0), 1))
    }

    /// `base` to one and a half times: for a wait the server named, which
    /// may be stretched but not cut short
    static func spreadUp(_ base: TimeInterval, random: Double) -> TimeInterval {
        base * (1 + 0.5 * min(max(random, 0), 1))
    }

    /// What the server asked for, spread upward only; nil when too long
    private static func wait(asked: TimeInterval, random: Double) -> TimeInterval? {
        let asked = max(asked, 0.5)
        guard asked <= longestWait else { return nil }
        return spreadUp(asked, random: random)
    }

    /// A `Retry-After` header as seconds from `now`: a number of seconds or
    /// an HTTP date. nil when missing, unreadable or already past.
    static func retryAfterSeconds(_ header: String?, now: Date = Date()) -> TimeInterval? {
        guard let text = header?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        if let seconds = Double(text) { return seconds > 0 ? seconds : nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let date = formatter.date(from: text) else { return nil }
        let seconds = date.timeIntervalSince(now)
        return seconds > 0 ? seconds : nil
    }
}
