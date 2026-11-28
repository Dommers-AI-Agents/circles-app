import Testing
@testable import Circles_iOS

/// Wes, 2026-11-28: page → where it's saved → the map with it selected → the
/// usual first run and tutorial, for a new account made in the App Clip.
struct ClipStoreWalkPlanTests {
    @Test func aNewAccountWalksPageCircleMapThenFirstRun() {
        let plan = ClipStoreWalkPlan(isNewAccount: true, hasCircle: true, hasLocation: true)
        #expect(plan.steps == [.storePage, .savedCircle, .homeMap, .firstRun])
        #expect(plan.step(after: .storePage) == .savedCircle)
        #expect(plan.step(after: .savedCircle) == .homeMap)
        #expect(plan.step(after: .homeMap) == .firstRun)
        #expect(plan.step(after: .firstRun) == nil)
    }

    @Test func noCircleGoesFromThePageToTheMap() {
        let plan = ClipStoreWalkPlan(isNewAccount: true, hasCircle: false, hasLocation: true)
        #expect(plan.steps == [.storePage, .homeMap, .firstRun])
    }

    @Test func noLocationSkipsTheMapButNeverTheFirstRun() {
        let plan = ClipStoreWalkPlan(isNewAccount: true, hasCircle: true, hasLocation: false)
        #expect(plan.steps == [.storePage, .savedCircle, .firstRun])
        #expect(ClipStoreWalkPlan(isNewAccount: true, hasCircle: false, hasLocation: false).steps == [.storePage, .firstRun])
    }

    @Test func someoneAlreadyOnFavCirclesSkipsTheCircleAndMap() {
        #expect(ClipStoreWalkPlan(isNewAccount: false, hasCircle: true, hasLocation: true).steps == [.storePage, .firstRun])
    }
}
