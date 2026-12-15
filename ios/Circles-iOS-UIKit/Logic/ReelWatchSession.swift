import Foundation

/// What happened while one reel was on screen (Reels for You, 2026-12-15).
/// Pure: the screen feeds it play/pause/progress/ended and the clock; it
/// produces the event the server learns from and the one-letter outcome
/// the next page request carries ("coffee:f" = swiped away fast).
struct ReelWatchSession: Equatable {
    static let fastSkipMs = 2000

    let key: String
    let interests: [String]
    let channel: String?
    let startedAt: Date
    var endedAt: Date?
    /// Time actually playing (pauses and buffering don't count)
    private(set) var watchedMs: Int = 0
    private(set) var durationMs: Int = 0
    private(set) var completed = false
    private(set) var replays = 0
    private var playingSince: Date?
    var liked = false
    var notForMe = false
    var hideChannel = false
    var reported = false
    var unplayable = false

    init(key: String, interests: [String], channel: String?, startedAt: Date) {
        self.key = key
        self.interests = interests
        self.channel = channel
        self.startedAt = startedAt
    }

    mutating func didStartPlaying(at date: Date) {
        if playingSince == nil { playingSince = date }
    }

    mutating func didPause(at date: Date) {
        guard let since = playingSince else { return }
        watchedMs += max(0, Int(date.timeIntervalSince(since) * 1000))
        playingSince = nil
    }

    mutating func setDuration(seconds: Double) {
        if seconds.isFinite, seconds > 0 { durationMs = Int(seconds * 1000) }
    }

    /// The clip reached its end (it loops; each further end is a replay)
    mutating func didReachEnd() {
        if completed { replays += 1 } else { completed = true }
    }

    mutating func end(at date: Date) {
        didPause(at: date)
        if endedAt == nil { endedAt = date }
    }

    var dwellMs: Int {
        max(0, Int(((endedAt ?? startedAt).timeIntervalSince(startedAt)) * 1000))
    }

    var isFastSkip: Bool { !completed && !unplayable && dwellMs < Self.fastSkipMs }

    /// "f" fast skip, "c" completed, "w" watched some
    var outcome: String { isFastSkip ? "f" : completed ? "c" : "w" }

    /// "coffee:c" for the next page request (the first interest stands for the clip)
    var sessionToken: String? {
        guard let interest = interests.first else { return nil }
        return "\(interest):\(outcome)"
    }

    /// The JSON the server folds (POST /api/reels/events)
    var event: [String: Any] {
        var e: [String: Any] = [
            "key": key, "interests": interests, "dwellMs": dwellMs, "watchedMs": watchedMs,
            "durationMs": durationMs, "completed": completed, "replays": replays,
            "liked": liked, "notForMe": notForMe, "hideChannel": hideChannel,
            "reported": reported, "unplayable": unplayable
        ]
        if let channel { e["channel"] = channel }
        return e
    }

    /// The last few outcomes, oldest first, as the feed's `session` parameter
    static func sessionString(_ tokens: [String], keep: Int = 6) -> String {
        tokens.suffix(keep).joined(separator: ",")
    }
}

/// When to send watch events (Reels for You). Pure.
enum ReelFlushPolicy {
    static let batchSize = 10
    static let maxWait: TimeInterval = 30

    enum Trigger { case added, timer, leaving, strongSignal }

    static func shouldFlush(pending: Int, oldest: Date?, now: Date, trigger: Trigger) -> Bool {
        guard pending > 0 else { return false }
        switch trigger {
        case .leaving, .strongSignal: return true
        case .added, .timer:
            if pending >= batchSize { return true }
            if let oldest, now.timeIntervalSince(oldest) >= maxWait { return true }
            return false
        }
    }
}
