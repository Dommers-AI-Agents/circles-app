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
}
