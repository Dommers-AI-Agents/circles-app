import Testing
@testable import Circles_iOS

/// The bar at the top of Activity (Reels for You, 2026-12-15).
struct ReelBarStateTests {
    @Test func offWhenEitherSwitchIsOff() {
        #expect(ReelBarState.make(isOn: false, showingReels: true, interestTitles: ["Coffee"]) == .off)
    }

    @Test func activityShowsUpToThreeInterestsAndTheRestAsACount() {
        let state = ReelBarState.make(isOn: true, showingReels: false,
                                      interestTitles: ["Coffee", "Fishing", "Comedy", "Pets", "Music"])
        #expect(state == .activity(subtitle: "Coffee · Fishing · Comedy · and 2 more"))
        #expect(ReelBarState.subtitle(for: ["Coffee", "Pets"]) == "Coffee · Pets")
    }

    @Test func noInterestsYetStillReadsAsAnInvitation() {
        #expect(ReelBarState.subtitle(for: []) == "Short videos from places near you")
    }

    @Test func inTheReelsItIsTheWayBack() {
        #expect(ReelBarState.make(isOn: true, showingReels: true, interestTitles: []) == .reels)
    }

    // Wes, 2026-12-17: one bar that swaps, the same in both views
    @Test func switcherIsOneBarForBothViews() {
        #expect(ReelBarState.make(isOn: true, showingReels: false, interestTitles: ["Coffee"], switcher: true)
                == .switcher(showingReels: false, subtitle: "Coffee"))
        #expect(ReelBarState.make(isOn: true, showingReels: true, interestTitles: ["Coffee"], switcher: true)
                == .switcher(showingReels: true, subtitle: "Coffee"))
    }

    @Test func switchedOffReelsHideTheSwitcherToo() {
        #expect(ReelBarState.make(isOn: false, showingReels: false, interestTitles: [], switcher: true) == .off)
    }

    @Test func withoutTheSwitcherTheTwoBarsAreBack() {
        #expect(ReelBarState.make(isOn: true, showingReels: true, interestTitles: [], switcher: false) == .reels)
    }
}
