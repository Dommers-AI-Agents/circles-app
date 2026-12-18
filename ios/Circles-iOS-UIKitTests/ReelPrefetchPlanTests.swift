import Testing
import Foundation
@testable import Circles_iOS

/// Reels ready ahead (Wes, 2026-12-15: "the videos run immediately").
struct ReelPrefetchPlanTests {
    private func yt(_ id: String) -> ReelPrefetchPlan.Entry { .init(videoId: id, momentVideoURL: nil) }
    private func moment(_ url: String) -> ReelPrefetchPlan.Entry { .init(videoId: nil, momentVideoURL: url) }

    @Test func currentFirstThenTheNextTwoThenTheOneBehind() {
        let entries = ["a", "b", "c", "d", "e", "f"].map(yt)
        let plan = ReelPrefetchPlan.make(entries: entries, current: 2)
        #expect(plan.youtubeIds == ["c", "d", "e", "b"])
        #expect(plan.momentURLs.isEmpty)
    }

    @Test func theFirstReelHasNothingBehind() {
        let plan = ReelPrefetchPlan.make(entries: ["a", "b", "c", "d"].map(yt), current: 0)
        #expect(plan.youtubeIds == ["a", "b", "c"])
    }

    @Test func theLastReelHasNothingAhead() {
        let plan = ReelPrefetchPlan.make(entries: ["a", "b", "c"].map(yt), current: 2)
        #expect(plan.youtubeIds == ["c", "b"])
    }

    @Test func momentsAreBufferedInTheSameOrder() {
        let entries = [yt("a"), moment("m1"), yt("b"), moment("m2"), yt("c")]
        let plan = ReelPrefetchPlan.make(entries: entries, current: 1)
        #expect(plan.momentURLs == ["m1", "m2"])
        #expect(plan.youtubeIds == ["b", "a"])
    }

    @Test func photosAndEmptyFeedsPlanNothing() {
        #expect(ReelPrefetchPlan.make(entries: [], current: 0) == ReelPrefetchPlan(youtubeIds: [], momentURLs: []))
        let photo = ReelPrefetchPlan.Entry(videoId: nil, momentVideoURL: nil)
        #expect(ReelPrefetchPlan.make(entries: [photo], current: 0).momentURLs.isEmpty)
    }

    @Test func anOutOfRangeIndexIsClamped() {
        let plan = ReelPrefetchPlan.make(entries: ["a", "b"].map(yt), current: 9)
        #expect(plan.youtubeIds == ["b", "a"])
    }

    @Test func oneBadClipIsSkippedQuietly() {
        #expect(ReelSkipPolicy.action(consecutiveFailures: 1, hasNext: true) == .skip)
        #expect(ReelSkipPolicy.action(consecutiveFailures: 2, hasNext: true) == .skip)
    }

    @Test func severalInARowOrNothingNextShowsTheNotice() {
        #expect(ReelSkipPolicy.action(consecutiveFailures: 3, hasNext: true) == .showNotice)
        #expect(ReelSkipPolicy.action(consecutiveFailures: 1, hasNext: false) == .showNotice)
    }
}

/// Shared reels (Wes, 2026-12-15: "share the video and bring the user back
/// to circles to watch it").
struct ReelShareLinkTests {
    @Test func aClipSharesAFavCirclesLinkWithTheSharer() {
        #expect(ReelShareLink.url(videoId: "abcdefghijk", fromUserId: "u1")?.absoluteString
                == "https://reels.favcircles.com/app/reel/abcdefghijk?from=u1")
        #expect(ReelShareLink.url(videoId: "abcdefghijk", fromUserId: nil)?.absoluteString
                == "https://reels.favcircles.com/app/reel/abcdefghijk")
    }

    // Wes, 2026-12-17: the link's own address, opened by the app like the api one
    @Test func theReelsAddressOpensTheSameClip() {
        let router = DeepLinkRouter()
        let onReels = router.destination(for: URL(string: "https://reels.favcircles.com/app/reel/abcdefghijk?from=u1")!)
        let onApi = router.destination(for: URL(string: "https://api.favcircles.com/app/reel/abcdefghijk?from=u1")!)
        #expect(onReels == onApi)
        #expect(onReels != nil)
    }

    @Test func aBadIdSharesNothingAndAnOddSharerIsLeftOff() {
        #expect(ReelShareLink.url(videoId: "../x", fromUserId: "u1") == nil)
        #expect(ReelShareLink.url(videoId: "abcdefghijk", fromUserId: "a b")?.absoluteString
                == "https://reels.favcircles.com/app/reel/abcdefghijk")
    }

    @Test func theCardTitleFallsBack() {
        #expect(ReelShareLink.title(for: " Best pizza ") == "Best pizza")
        #expect(ReelShareLink.title(for: nil) == "A reel on FavCircles")
    }

    @Test func everyFormOfTheLinkOpensTheClip() {
        let router = DeepLinkRouter()
        let expected = DeepLinkDestination.reel(videoId: "abcdefghijk", fromUserId: "u1")
        #expect(router.destination(for: URL(string: "https://api.favcircles.com/app/reel/abcdefghijk?from=u1")!) == expected)
        #expect(router.destination(for: URL(string: "circles://reel/abcdefghijk?from=u1")!) == expected)
        #expect(router.destination(for: URL(string: "circles:///reel/abcdefghijk?from=u1")!) == expected)
        #expect(router.destination(for: URL(string: "https://api.favcircles.com/app/reel/abcdefghijk")!)
                == .reel(videoId: "abcdefghijk", fromUserId: nil))
    }

    @Test func aStashedReelLinkParses() {
        #expect(PendingLinkParser.parse("reel:abcdefghijk:u1") == .reel(videoId: "abcdefghijk", fromUserId: "u1"))
        #expect(PendingLinkParser.parse("reel:abcdefghijk") == .reel(videoId: "abcdefghijk", fromUserId: nil))
        #expect(PendingLink.reel(videoId: "abcdefghijk", fromUserId: nil).opensInTabBar)
    }
}

/// First open of a widget offers "Pin it" (Wes, 2026-12-18).
struct WidgetPinTipTests {
    @Test func onceForAnUnpinnedWidget() {
        #expect(WidgetPinTip.shouldShow(widgetId: "workouts", isPinned: false, isStoreWidget: false, seen: []))
        #expect(!WidgetPinTip.shouldShow(widgetId: "workouts", isPinned: false, isStoreWidget: false, seen: ["workouts"]))
    }

    @Test func neverWhenPinnedOrAStore() {
        #expect(!WidgetPinTip.shouldShow(widgetId: "workouts", isPinned: true, isStoreWidget: false, seen: []))
        #expect(!WidgetPinTip.shouldShow(widgetId: "store-knightatv", isPinned: false, isStoreWidget: true, seen: []))
    }

    @Test func theWordsNameTheWidget() {
        #expect(WidgetPinTip.title(widgetTitle: "Workouts") == "Workouts in one tap")
        #expect(WidgetPinTip.message.contains("press and hold the FavCircles icon"))
    }
}
