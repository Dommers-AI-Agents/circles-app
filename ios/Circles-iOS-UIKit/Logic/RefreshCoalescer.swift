import Foundation

/// One refresh at a time, and at most one more after it: requests that
/// arrive while a refresh is running fold into a single follow-up. A burst
/// of live events (about 20 on each reconnect before 2026-12-04) then costs
/// two fetches, not twenty.
struct RefreshCoalescer {
    private(set) var isRunning = false
    private(set) var hasQueued = false

    /// A refresh is wanted. True when the caller should start it now; false
    /// when one is running and this request joins its single follow-up.
    mutating func request() -> Bool {
        if isRunning {
            hasQueued = true
            return false
        }
        isRunning = true
        return true
    }

    /// The running refresh finished. True when the caller should start the
    /// queued follow-up now (it stays running); false when it's idle.
    mutating func finish() -> Bool {
        if hasQueued {
            hasQueued = false
            return true
        }
        isRunning = false
        return false
    }
}
