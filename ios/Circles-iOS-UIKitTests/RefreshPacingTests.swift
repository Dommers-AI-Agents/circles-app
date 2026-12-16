import Foundation
import Testing
@testable import Circles_iOS

/// How often the app re-asks on its own, and that a forced ask never waits.
struct RefreshPacingTests {
    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    @Test func neverAskedIsDue() {
        #expect(RefreshPacing.due(last: nil, every: 600, now: t0))
    }

    @Test func notDueInsideTheIntervalAndDueAfter() {
        #expect(!RefreshPacing.due(last: t0, every: 600, now: t0.addingTimeInterval(599)))
        #expect(RefreshPacing.due(last: t0, every: 600, now: t0.addingTimeInterval(600)))
    }

    @Test func aForcedAskIsAlwaysDue() {
        #expect(RefreshPacing.due(last: t0, every: 600, forced: true, now: t0.addingTimeInterval(1)))
    }

    @Test func aClockSetBackDoesNotHoldTheNextAskOff() {
        #expect(RefreshPacing.due(last: t0, every: 600, now: t0.addingTimeInterval(-3600)))
    }

    @Test func theIntervals() {
        #expect(RefreshPacing.ownedStore == 600)
        #expect(RefreshPacing.widgetReminders == 1800)
        #expect(RefreshPacing.iconBadge == 30)
        #expect(RefreshPacing.widgetSnapshot == 900)
        #expect(RefreshPacing.launchReuse == 30)
    }

    // MARK: Home-screen widget snapshot

    @Test func theSnapshotIsSkippedWhenRecentAndNothingChanged() {
        #expect(!RefreshPacing.widgetSnapshotDue(last: t0, changed: false, now: t0.addingTimeInterval(60)))
    }

    @Test func theSnapshotIsWrittenWhenSomethingItShowsChanged() {
        #expect(RefreshPacing.widgetSnapshotDue(last: t0, changed: true, now: t0.addingTimeInterval(60)))
    }

    @Test func theSnapshotIsWrittenWhenOldOrNeverWritten() {
        #expect(RefreshPacing.widgetSnapshotDue(last: t0, changed: false, now: t0.addingTimeInterval(RefreshPacing.widgetSnapshot)))
        #expect(RefreshPacing.widgetSnapshotDue(last: nil, changed: false, now: t0))
    }

    @Test(arguments: ["new_activity", "place_added", "connection_activity", "check_in"])
    func activityOnTheStreamChangesTheSnapshot(type: String) {
        #expect(RefreshPacing.widgetSnapshotChanged(byStreamEvent: type))
    }

    @Test(arguments: ["new_message", "notification_count", "new_notification", "specials_updated", "connected"])
    func otherStreamEventsDoNot(type: String) {
        #expect(!RefreshPacing.widgetSnapshotChanged(byStreamEvent: type))
    }

    // MARK: The store someone runs

    @Test(arguments: ["store_claim_approved", "store_claim", "order_new", "store_feedback"])
    func aPushAboutTheirStoreMakesTheCardAskAgain(type: String) {
        #expect(RefreshPacing.pushChangesOwnedStore(type: type))
    }

    @Test func otherPushesDoNot() {
        #expect(!RefreshPacing.pushChangesOwnedStore(type: "new_message"))
        #expect(!RefreshPacing.pushChangesOwnedStore(type: "order_update"))
        #expect(!RefreshPacing.pushChangesOwnedStore(type: nil))
    }

    // MARK: Tutorial status

    @Test func aFinishedTourIsNotAskedAboutAgain() {
        #expect(RefreshPacing.tutorialStatusReusable(needsTutorial: false, answeredAt: t0, now: t0.addingTimeInterval(86_400)))
    }

    @Test func aTourStillNeededIsOnlyReusedAcrossLaunchCallers() {
        #expect(RefreshPacing.tutorialStatusReusable(needsTutorial: true, answeredAt: t0, now: t0.addingTimeInterval(5)))
        #expect(!RefreshPacing.tutorialStatusReusable(needsTutorial: true, answeredAt: t0, now: t0.addingTimeInterval(RefreshPacing.launchReuse)))
    }

    // MARK: A load shared by launch callers

    @Test func aCallerThatMayNotReuseAlwaysAsks() {
        #expect(RefreshPacing.load(mayReuse: false, answeredAt: t0, inFlight: true, now: t0) == .send)
        #expect(RefreshPacing.load(mayReuse: false, answeredAt: t0, inFlight: false, now: t0) == .send)
    }

    @Test func aLaunchCallerWaitsForTheOneOnItsWay() {
        #expect(RefreshPacing.load(mayReuse: true, answeredAt: nil, inFlight: true, now: t0) == .wait)
        // Even with a recent answer: the one on its way is newer
        #expect(RefreshPacing.load(mayReuse: true, answeredAt: t0, inFlight: true, now: t0) == .wait)
    }

    @Test func aLaunchCallerTakesAnAnswerFromMomentsAgo() {
        #expect(RefreshPacing.load(mayReuse: true, answeredAt: t0, inFlight: false, now: t0.addingTimeInterval(20)) == .reuse)
    }

    @Test func aLaunchCallerAsksWhenThereIsNoRecentAnswer() {
        #expect(RefreshPacing.load(mayReuse: true, answeredAt: nil, inFlight: false, now: t0) == .send)
        #expect(RefreshPacing.load(mayReuse: true, answeredAt: t0, inFlight: false,
                                   now: t0.addingTimeInterval(RefreshPacing.launchReuse)) == .send)
    }
}
