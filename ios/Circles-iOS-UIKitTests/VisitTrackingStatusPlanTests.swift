import CoreLocation
import Testing
@testable import Circles_iOS

/// Every Visit Tracking Status that isn't working offers a way to fix it
struct VisitTrackingStatusPlanTests {

    @Test(arguments: [CLAuthorizationStatus.authorizedAlways, .authorizedWhenInUse, .notDetermined])
    func offWhereTheAppCanTurnItOnOffersTurnOn(_ status: CLAuthorizationStatus) {
        #expect(VisitTrackingStatusPlan.make(authorization: status, trackingEnabled: false).action == .turnOn)
    }

    @Test(arguments: [CLAuthorizationStatus.denied, .restricted])
    func deniedSendsToSettings(_ status: CLAuthorizationStatus) {
        for enabled in [true, false] {
            #expect(VisitTrackingStatusPlan.make(authorization: status, trackingEnabled: enabled).action == .openSettings)
        }
    }

    @Test func onButOnlyWhileUsingSendsToSettingsForAlways() {
        #expect(VisitTrackingStatusPlan.make(authorization: .authorizedWhenInUse, trackingEnabled: true).action == .openSettings)
    }

    @Test func workingNeedsNoButton() {
        let plan = VisitTrackingStatusPlan.make(authorization: .authorizedAlways, trackingEnabled: true)
        #expect(plan.action == nil)
        #expect(plan.tone == .good)
    }

    @Test func everyNonWorkingStateHasAnAction() {
        let all: [CLAuthorizationStatus] = [.notDetermined, .restricted, .denied, .authorizedAlways, .authorizedWhenInUse]
        for status in all {
            for enabled in [true, false] where !(status == .authorizedAlways && enabled) {
                #expect(VisitTrackingStatusPlan.make(authorization: status, trackingEnabled: enabled).action != nil)
            }
        }
    }
}
