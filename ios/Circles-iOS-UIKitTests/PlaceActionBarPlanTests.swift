import Testing
import Foundation
@testable import Circles_iOS

/// The tiles under a place's photo (Wes, 2026-12-04): the store's Order, line
/// and rewards first, Check in always, Directions and Call fill the rest.
struct PlaceActionBarPlanTests {
    private func entry(_ status: String, position: Int? = 3, minutes: Int? = 30) -> WaitlistEntry {
        WaitlistEntry(entryId: "e1", venueId: "v1", venueName: "Sal's", placeId: nil, userId: "u1", name: "Ana",
                      partySize: 2, status: status, joinedAt: nil, notifiedAt: nil, position: position,
                      estimateMinutes: minutes, holdMinutes: 15, alreadyInLine: nil)
    }

    @Test func aStoreWithEverythingOn() {
        let facts = PlaceActionBarFacts(takesOrders: true, waitlistOn: true, rewardsPoints: 120, hasPhone: true)
        #expect(PlaceActionBarPlan.tiles(facts) == [.order, .line(.join), .rewards(points: 120), .checkIn])
    }

    @Test func aPlainPlaceFillsWithDirectionsAndCall() {
        #expect(PlaceActionBarPlan.tiles(PlaceActionBarFacts(hasPhone: true)) == [.checkIn, .directions, .call])
        #expect(PlaceActionBarPlan.tiles(PlaceActionBarFacts(hasPhone: false)) == [.checkIn, .directions])
    }

    @Test func aStoreWithOnlyRewards() {
        let facts = PlaceActionBarFacts(rewardsPoints: 0, hasPhone: true)
        #expect(PlaceActionBarPlan.tiles(facts) == [.rewards(points: 0), .checkIn, .directions, .call])
        #expect(PlaceActionBarPlan.tiles(facts)[0].look.subtitle == "Earn points")
    }

    @Test func theLineTileFollowsTheirSpot() {
        var facts = PlaceActionBarFacts(waitlistOn: true)
        facts.canJoinLine = false
        #expect(PlaceActionBarPlan.lineState(facts) == .scanFirst)
        facts.myWaitlist = entry("waiting")
        #expect(PlaceActionBarPlan.lineState(facts) == .inLine(position: 3, minutes: 30))
        #expect(PlaceActionTile.line(.inLine(position: 3, minutes: 30)).look.title == "#3 in line")
        #expect(PlaceActionTile.line(.inLine(position: 3, minutes: 30)).look.subtitle == "~30 min")
        facts.myWaitlist = entry("notified")
        #expect(PlaceActionBarPlan.lineState(facts) == .ready)
        facts.myWaitlist = entry("seated")
        facts.canJoinLine = true
        #expect(PlaceActionBarPlan.lineState(facts) == .join)
    }

    @Test func theStoresTeamGetsItsTools() {
        let facts = PlaceActionBarFacts(isTeam: true, takesOrders: true, waitlistOn: true, rewardsPoints: nil, hasPhone: true)
        #expect(PlaceActionBarPlan.tiles(facts) == [.manageStore, .storeOrders, .hostLine, .checkIn])
        #expect(PlaceActionBarPlan.tiles(PlaceActionBarFacts(isTeam: true)) == [.manageStore, .checkIn, .directions])
    }

    @Test func checkInAlwaysHasATile() {
        let facts = PlaceActionBarFacts(takesOrders: true, waitlistOn: true, rewardsPoints: 5, hasPhone: true)
        let tiles = PlaceActionBarPlan.tiles(facts)
        #expect(tiles.count == PlaceActionBarPlan.maxTiles)
        #expect(tiles.last == .checkIn)
    }
}

/// The store's waitlist reaches the app (it was dropped by the decoder until 2026-12-04)
struct StorefrontWaitlistDecodingTests {
    @Test func theStorefrontKeepsItsWaitlist() throws {
        let json = #"{"offeringsLabel":"Menu","gallery":[],"waitlist":{"enabled":true,"quoteMinutes":15}}"#
        let storefront = try JSONDecoder().decode(VenueStorefront.self, from: Data(json.utf8))
        #expect(storefront.waitlist == StoreWaitlist(enabled: true, quoteMinutes: 15))
        let without = try JSONDecoder().decode(VenueStorefront.self, from: Data(#"{"gallery":[]}"#.utf8))
        #expect(without.waitlist == nil)
    }
}

/// A Rewards tile that shows always opens Get Rewards: one rule
/// (RewardsAvailability) for both (2026-12-04: the tile did nothing for an
/// owner previewing the page as a customer).
struct PlaceActionBarRewardsRuleTests {
    private func data(isOwner: Bool, rewardsLive: Bool = true) throws -> PlaceVenueData {
        let json = """
        {"venue":{"venueId":"v1","venueName":"Sal's"},"rewardsLive":\(rewardsLive),"isOwner":\(isOwner),"venueBalance":40}
        """
        return try JSONDecoder().decode(PlaceVenueData.self, from: Data(json.utf8))
    }

    @Test func tileAndPageAgreeForEveryone() throws {
        for (owner, preview, live) in [(false, false, true), (true, false, true), (true, true, true), (false, false, false)] {
            let d = try data(isOwner: owner, rewardsLive: live)
            let facts = PlaceActionBarPlan.facts(from: d, viewAsCustomer: preview, hasPhone: false)
            let opens = RewardsAvailability(d, viewAsCustomer: preview) != .none
            #expect((facts.rewardsPoints != nil) == opens)
        }
    }

    @Test func anOwnerPreviewingSeesAndOpensRewards() throws {
        let d = try data(isOwner: true)
        #expect(PlaceActionBarPlan.facts(from: d, viewAsCustomer: true, hasPhone: false).rewardsPoints == 40)
        #expect(PlaceActionBarPlan.facts(from: d, viewAsCustomer: false, hasPhone: false).rewardsPoints == nil)
        #expect(RewardsAvailability(d, viewAsCustomer: true) != .none)
        #expect(RewardsAvailability(d) == .none)
    }
}

/// A Store Rewards row whose store is gone says so (2026-12-05)
struct StoreRowCopyTests {
    @Test func goneStoreWords() {
        #expect(StoreRowCopy.goneTitle(storeName: "Fresh Monkee") == "Fresh Monkee isn\u{2019}t on FavCircles anymore")
        #expect(!StoreRowCopy.goneMessage.isEmpty)
    }
}

/// Location off earns nothing; the scan asks them to turn it on (2026-12-05)
struct ScanLocationCopyTests {
    @Test func offWords() {
        #expect(ScanLocationCopy.offTitle == "Turn on Location to earn points")
        #expect(ScanLocationCopy.offMessage(storeName: "Rhino Market & Deli").contains("Rhino Market & Deli"))
        #expect(ScanLocationCopy.offMessage(storeName: "X").contains("scan again"))
    }

    @Test func theScanAnswerCarriesLocationOff() throws {
        let json = #"{"kind":"register","venue":{"venueId":"v1","venueName":"Rhino"},"awarded":null,"balance":0,"locationOff":true}"#
        let scan = try JSONDecoder().decode(RewardScanData.self, from: Data(json.utf8))
        #expect(scan.locationOff == true)
    }
}
