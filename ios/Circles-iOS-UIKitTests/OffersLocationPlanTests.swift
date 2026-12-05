import Testing
import Foundation
@testable import Circles_iOS

@Suite("Store Rewards offers: location never holds up the load")
struct OffersLocationPlanTests {
    typealias Plan = OffersLocationPlan.Plan

    @Test func aRecentPositionIsUsedAndNoNewFixIsAsked() {
        #expect(OffersLocationPlan.plan(permission: .allowed, knownAge: 30)
                == Plan(usesKnownPosition: true, asksPermission: false, wantsFreshFix: false))
    }

    @Test func anOldPositionIsUsedAndAFreshOneIsAsked() {
        #expect(OffersLocationPlan.plan(permission: .allowed, knownAge: OffersLocationPlan.freshFor + 1)
                == Plan(usesKnownPosition: true, asksPermission: false, wantsFreshFix: true))
    }

    @Test func noPositionLoadsUnsortedAndAsksForAFix() {
        #expect(OffersLocationPlan.plan(permission: .allowed, knownAge: nil)
                == Plan(usesKnownPosition: false, asksPermission: false, wantsFreshFix: true))
    }

    @Test func undecidedAsksPermissionWithoutUsingASavedPosition() {
        #expect(OffersLocationPlan.plan(permission: .undecided, knownAge: 5)
                == Plan(usesKnownPosition: false, asksPermission: true, wantsFreshFix: true))
    }

    @Test func refusedNeverUsesOrAsksForAPosition() {
        #expect(OffersLocationPlan.plan(permission: .refused, knownAge: 5)
                == Plan(usesKnownPosition: false, asksPermission: false, wantsFreshFix: false))
    }
}
