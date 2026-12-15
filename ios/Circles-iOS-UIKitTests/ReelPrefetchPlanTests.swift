import Testing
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
