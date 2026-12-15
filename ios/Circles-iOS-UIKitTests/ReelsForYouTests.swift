import Testing
import Foundation
@testable import Circles_iOS

/// Reels for You on the phone (2026-12-15): what one reel's watching
/// becomes, when batches go out, and the feed's JSON.
struct ReelWatchSessionTests {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func session() -> ReelWatchSession {
        ReelWatchSession(key: "yt:AAAAAAAAAAA", interests: ["coffee", "local"], channel: "Coffee TV", startedAt: t0)
    }

    @Test func swipedAwayInUnderTwoSecondsIsAFastSkip() {
        var s = session()
        s.didStartPlaying(at: t0)
        s.end(at: t0.addingTimeInterval(1.2))
        #expect(s.isFastSkip)
        #expect(s.outcome == "f")
        #expect(s.sessionToken == "coffee:f")
        #expect(s.dwellMs == 1200)
    }

    @Test func onlyPlayingTimeCountsAsWatched() {
        var s = session()
        s.didStartPlaying(at: t0)
        s.didPause(at: t0.addingTimeInterval(3))            // buffering
        s.didStartPlaying(at: t0.addingTimeInterval(5))
        s.end(at: t0.addingTimeInterval(9))
        #expect(s.watchedMs == 7000)
        #expect(s.dwellMs == 9000)
        #expect(s.outcome == "w")
    }

    @Test func endingOnceCompletesThenEachLoopIsAReplay() {
        var s = session()
        s.didReachEnd()
        s.didReachEnd()
        s.didReachEnd()
        s.end(at: t0.addingTimeInterval(1))
        #expect(s.completed)
        #expect(s.replays == 2)
        #expect(!s.isFastSkip)       // finished, however quickly
        #expect(s.outcome == "c")
    }

    @Test func theEventCarriesWhatTheServerFolds() {
        var s = session()
        s.setDuration(seconds: 31.5)
        s.liked = true
        s.end(at: t0.addingTimeInterval(4))
        let e = s.event
        #expect(e["key"] as? String == "yt:AAAAAAAAAAA")
        #expect(e["durationMs"] as? Int == 31500)
        #expect(e["liked"] as? Bool == true)
        #expect(e["channel"] as? String == "Coffee TV")
        #expect((e["interests"] as? [String]) == ["coffee", "local"])
    }

    @Test func theSessionParameterKeepsTheLastSix() {
        let tokens = (1...9).map { "i\($0):w" }
        #expect(ReelWatchSession.sessionString(tokens) == "i4:w,i5:w,i6:w,i7:w,i8:w,i9:w")
    }

    @Test func anUnplayableClipIsNotASkip() {
        var s = session()
        s.unplayable = true
        s.end(at: t0.addingTimeInterval(0.5))
        #expect(!s.isFastSkip)
    }
}

struct ReelFlushPolicyTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func tenEventsOrThirtySecondsOrLeavingOrAStrongSignal() {
        #expect(!ReelFlushPolicy.shouldFlush(pending: 3, oldest: now, now: now, trigger: .added))
        #expect(ReelFlushPolicy.shouldFlush(pending: 10, oldest: now, now: now, trigger: .added))
        #expect(ReelFlushPolicy.shouldFlush(pending: 2, oldest: now, now: now.addingTimeInterval(31), trigger: .timer))
        #expect(ReelFlushPolicy.shouldFlush(pending: 1, oldest: now, now: now, trigger: .leaving))
        #expect(ReelFlushPolicy.shouldFlush(pending: 1, oldest: now, now: now, trigger: .strongSignal))
        #expect(!ReelFlushPolicy.shouldFlush(pending: 0, oldest: nil, now: now, trigger: .leaving))
    }
}

struct ReelFeedDecodingTests {
    @Test func decodesAYouTubeClipWithAPlace() throws {
        let json = """
        {"items":[{"key":"yt:AAAAAAAAAAA","kind":"youtube","interests":["coffee","local"],"distanceKm":2.2,"why":"interest",
          "videoId":"AAAAAAAAAAA","title":"Latte art","channel":"Coffee TV","durationSec":31,
          "place":{"globalPlaceId":"gp1","name":"Not Just Coffee"}}],
         "cursor":"abc","hasMore":true,"sound":true}
        """
        let page = try JSONDecoder().decode(ReelFeedPage.self, from: Data(json.utf8))
        #expect(page.items.count == 1)
        let item = page.items[0]
        #expect(item.kind == .youtube)
        #expect(item.place?.name == "Not Just Coffee")
        #expect(item.channelKey == "Coffee TV")
        #expect(page.sound == true)
    }

    @Test func interestsTitlesFollowTheListOrder() throws {
        let json = """
        {"chosen":false,"interests":["pets","coffee"],"nearMe":true,"familyOnly":false,"sound":true,
         "options":[{"id":"food","title":"Food & recipes"},{"id":"coffee","title":"Coffee"},{"id":"pets","title":"Pets"}]}
        """
        let interests = try JSONDecoder().decode(ReelInterests.self, from: Data(json.utf8))
        #expect(interests.pickedTitles == ["Coffee", "Pets"])
        #expect(!interests.chosen)
    }
}
