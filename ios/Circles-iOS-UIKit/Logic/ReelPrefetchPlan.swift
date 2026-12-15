import Foundation

/// Which reels to have ready around the one on screen (Wes, 2026-12-15: "have
/// the videos load more efficiently so the clip not available and slow loads
/// aren't seen and the videos run immediately"). YouTube's terms don't allow
/// downloading their clips, so a YouTube reel is "ready" when a player already
/// holds it cued; a friend's Moment is our own file, so it is buffered ahead.
/// Pure: no UIKit, no players.
struct ReelPrefetchPlan: Equatable {
    /// YouTube video ids, most important first: the current reel, the next
    /// ones, then the one behind (a swipe back)
    let youtubeIds: [String]
    /// Moment video URLs to buffer, the same order
    let momentURLs: [String]

    /// A reel as the plan sees it
    struct Entry: Equatable {
        let videoId: String?
        let momentVideoURL: String?
    }

    static let ahead = 2
    static let behind = 1

    static func make(entries: [Entry], current: Int, ahead: Int = Self.ahead, behind: Int = Self.behind) -> ReelPrefetchPlan {
        guard !entries.isEmpty else { return ReelPrefetchPlan(youtubeIds: [], momentURLs: []) }
        let here = max(0, min(entries.count - 1, current))
        var order = [here]
        if ahead > 0 { order += (1...ahead).map { here + $0 } }
        if behind > 0 { order += (1...behind).map { here - $0 } }
        let indexes = order.filter { entries.indices.contains($0) }
        var ids: [String] = []
        var urls: [String] = []
        for index in indexes {
            if let id = entries[index].videoId, !ids.contains(id) { ids.append(id) }
            if let url = entries[index].momentVideoURL, !urls.contains(url) { urls.append(url) }
        }
        return ReelPrefetchPlan(youtubeIds: ids, momentURLs: urls)
    }
}

/// What to do when a clip won't play. YouTube sometimes reports an error and
/// recovers, so a failure only counts once it has had a moment to recover;
/// then the reels move on to the next clip without a notice. The notice shows
/// only after several clips in a row failed (something wider is wrong, like
/// the connection), so the person isn't swiped through an empty stream.
enum ReelSkipPolicy {
    /// Seconds a failed clip gets to start playing anyway
    static let graceSeconds: Double = 1.2
    /// Failures in a row before the notice shows instead of skipping
    static let noticeAfter = 3

    enum Action: Equatable { case skip, showNotice }

    static func action(consecutiveFailures: Int, hasNext: Bool) -> Action {
        guard hasNext else { return .showNotice }
        return consecutiveFailures >= noticeAfter ? .showNotice : .skip
    }
}
