import Foundation
import Testing
@testable import Circles_iOS

/// The home people row: no failure retry of its own, the young-account
/// re-ask it keeps, and launch nudges that do not load it twice.
struct PeopleRowLoadTests {
    private let t0 = Date(timeIntervalSince1970: 1_000_000)

    @Test func aFailedLoadWithNobodyShownSaysSoInsteadOfRetrying() {
        #expect(PeopleRowLoad.emptyFirstPage(failed: true, showingPeople: false) == .showError)
    }

    @Test func aLoadThatComesBackEmptyNeverClearsPeopleAlreadyShown() {
        #expect(PeopleRowLoad.emptyFirstPage(failed: true, showingPeople: true) == .keepShown)
        #expect(PeopleRowLoad.emptyFirstPage(failed: false, showingPeople: true) == .keepShown)
    }

    @Test func anEmptyAnswerIsAnAnswer() {
        #expect(PeopleRowLoad.emptyFirstPage(failed: false, showingPeople: false) == .showAnswer)
    }

    @Test func aYoungAccountsEmptyRowIsAskedForAgainAFewTimes() {
        #expect(PeopleRowLoad.reasksEmptyRow(asksSoFar: 0, accountAge: 60))
        #expect(PeopleRowLoad.reasksEmptyRow(asksSoFar: PeopleRowLoad.emptyRowReasks - 1, accountAge: 60))
        #expect(!PeopleRowLoad.reasksEmptyRow(asksSoFar: PeopleRowLoad.emptyRowReasks, accountAge: 60))
    }

    @Test func anOlderOrUnknownAccountsEmptyRowIsNot() {
        #expect(!PeopleRowLoad.reasksEmptyRow(asksSoFar: 0, accountAge: PeopleRowLoad.youngAccount))
        #expect(!PeopleRowLoad.reasksEmptyRow(asksSoFar: 0, accountAge: nil))
    }

    @Test func aLaunchNudgeDoesNotLoadARowThatIsLoadingOrJustLoaded() {
        #expect(!PeopleRowLoad.launchNudgeLoads(loading: true, loadedAt: nil, now: t0))
        #expect(!PeopleRowLoad.launchNudgeLoads(loading: false, loadedAt: t0, now: t0.addingTimeInterval(5)))
    }

    @Test func aLaunchNudgeLoadsARowThatNeverLoadedOrLoadedLongAgo() {
        #expect(PeopleRowLoad.launchNudgeLoads(loading: false, loadedAt: nil, now: t0))
        #expect(PeopleRowLoad.launchNudgeLoads(loading: false, loadedAt: t0, now: t0.addingTimeInterval(RefreshPacing.launchReuse)))
    }
}
