import Testing
@testable import Circles_iOS

/// The lines Manage Store's rich header and rows add (2026-12-08)
struct VenueManageCopyTests {

    @Test func heroSummaryLeadsWithWhatsWaiting() {
        #expect(VenueManageCopy.heroSummary(premium: true, newOrders: 2, waiting: 1, saves: 40, followers: 1)
                == "2 new orders \u{00B7} 1 in line \u{00B7} 40 saves \u{00B7} 1 follower \u{00B7} Business")
    }

    @Test func heroSummaryFoldsZerosAndUnknownPlan() {
        #expect(VenueManageCopy.heroSummary(premium: nil, newOrders: 0, waiting: 0, saves: 0, followers: nil) == nil)
        #expect(VenueManageCopy.heroSummary(premium: false, newOrders: 1, waiting: 0, saves: nil, followers: nil)
                == "1 new order \u{00B7} Free plan")
    }

    @Test func countLinesFallBackWithoutCounts() {
        #expect(VenueManageCopy.saversLine(nil) == "The people with you in their circles")
        #expect(VenueManageCopy.saversLine(1) == "1 person has you in their circles")
        #expect(VenueManageCopy.saversLine(12) == "12 people have you in their circles")
        #expect(VenueManageCopy.followersLine(0) == "People who get your announcements")
        #expect(VenueManageCopy.followersLine(3) == "3 people get your announcements")
    }

    @Test func activityLine() {
        #expect(VenueManageCopy.activityLine(visits: nil, redemptions: 0) == "Every register scan and reward, newest first")
        #expect(VenueManageCopy.activityLine(visits: 5, redemptions: 1)
                == "5 visits \u{00B7} 1 reward redeemed \u{00B7} newest first")
    }

    @Test func photosLine() {
        #expect(VenueManageCopy.photosLine(nil).hasPrefix("Arrange them"))
        #expect(VenueManageCopy.photosLine(1) == "1 photo \u{00B7} arrange them, choose the cover")
    }
}
