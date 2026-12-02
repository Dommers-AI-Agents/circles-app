import Testing
import Foundation
@testable import Circles_iOS

/// Store widgets (2026-11-30): the install hand-off, the app-icon launch
/// record, and the owner editor's rules.
struct StoreWidgetAppTests {
    @Test func pasteboardHandOffFindsAStoreWidget() {
        #expect(StoreWidgetLink.widgetId(fromPasteboard: "favcircles-widget:store-knightatv") == "store-knightatv")
        #expect(StoreWidgetLink.widgetId(fromPasteboard: "hi favcircles-widget:store-knightatv thanks") == "store-knightatv")
        // Only store widgets ride this hand-off
        #expect(StoreWidgetLink.widgetId(fromPasteboard: "favcircles-widget:water") == nil)
        #expect(StoreWidgetLink.widgetId(fromPasteboard: "favcircles-sticker:ABCD") == nil)
        #expect(StoreWidgetLink.pendingLink(widgetId: "store-k1") == "widget:store-k1")
    }

    @Test func appIconLaunchCountsOnceForTheRightWidget() {
        let now = Date()
        AppIconLaunch.record(widgetId: "store-k", now: now)
        #expect(AppIconLaunch.consume(widgetId: "store-k", now: now.addingTimeInterval(3)))
        #expect(!AppIconLaunch.consume(widgetId: "store-k", now: now.addingTimeInterval(4)))
        AppIconLaunch.record(widgetId: "store-k", now: now)
        #expect(!AppIconLaunch.consume(widgetId: "water", now: now))
        AppIconLaunch.record(widgetId: "store-k", now: now)
        #expect(!AppIconLaunch.consume(widgetId: "store-k", now: now.addingTimeInterval(AppIconLaunch.window + 1)))
    }

    @Test func shortcutTypeNamesItsWidget() {
        #expect(AppIconLaunch.widgetId(forShortcutType: HomeShortcutCatalog.widgetTypePrefix + "store-k") == "store-k")
        #expect(AppIconLaunch.widgetId(forShortcutType: "com.favcircles.circles.check-in") == nil)
    }

    @Test func slugAndShopLinkRules() {
        #expect(StoreWidgetEditorCopy.normalizedSlug(" KnightATV ") == "knightatv")
        #expect(StoreWidgetEditorCopy.normalizedSlug("knight atv") == "knight-atv")
        #expect(StoreWidgetEditorCopy.normalizedSlug("k") == nil)
        #expect(StoreWidgetEditorCopy.normalizedSlug("bad_slug!") == nil)
        #expect(StoreWidgetEditorCopy.shopLink(title: "Shop parts", url: "knightatv.com")?.url == "https://knightatv.com")
        #expect(StoreWidgetEditorCopy.shopLink(title: "", url: "knightatv.com") == nil)
        #expect(StoreWidgetEditorCopy.shopLink(title: "X", url: "http://insecure.com") == nil)
        #expect(StoreWidgetEditorCopy.installURL(slug: "knightatv")?.absoluteString == "https://api.favcircles.com/app/widget/store-knightatv")
    }

    @Test func accessLineTellsTheOwnerWhereTheyStand() {
        let now = ISO8601DateFormatter().date(from: "2026-12-01T00:00:00Z")!
        let free = StoreWidgetOwnerSettings.Access(allowed: true, freeUntil: "2027-03-01T00:00:00Z", reason: "free_window")
        #expect(StoreWidgetEditorCopy.accessLine(free, now: now).hasPrefix("Free until"))
        let business = StoreWidgetOwnerSettings.Access(allowed: true, freeUntil: nil, reason: "business")
        #expect(StoreWidgetEditorCopy.accessLine(business, now: now) == "Included with FavCircles Business")
        let locked = StoreWidgetOwnerSettings.Access(allowed: false, freeUntil: "2026-11-01T00:00:00Z", reason: "upgrade_required")
        #expect(StoreWidgetEditorCopy.accessLine(locked, now: now).contains("Customers still see your widget"))
        #expect(StoreWidgetEditorCopy.membersLine(1) == "1 customer added it")
    }

    @Test func colorAndIconTitles() {
        #expect(StoreWidgetEditorCopy.title(forColor: "#d7263d") == "Red")
        #expect(StoreWidgetEditorCopy.title(forColor: nil) == "Blue")
        #expect(StoreWidgetEditorCopy.title(forIcon: "car.side.fill") == "Off-road")
    }

    /// The widget channel signs exactly the calls the server checks
    @Test func onlyStoreRedeemCarriesAppAttest() {
        #expect(WidgetAttestedPaths.needsAttest(method: "POST", path: "widgets/stores/store-knightatv/redeem"))
        #expect(WidgetAttestedPaths.needsAttest(method: "post", path: "widgets/stores/store-k/redeem?x=1"))
        #expect(!WidgetAttestedPaths.needsAttest(method: "GET", path: "widgets/stores/store-k/redeem"))
        #expect(!WidgetAttestedPaths.needsAttest(method: "POST", path: "widgets/stores/store-k/follow"))
        #expect(!WidgetAttestedPaths.needsAttest(method: "POST", path: "widgets/stores/store-k/add"))
        #expect(!WidgetAttestedPaths.needsAttest(method: "POST", path: "widgets/clubs/redeem"))
        // The signed path is the one the server sees
        #expect(AppAttestRequest.path(baseURL: "https://api.favcircles.com/api", endpoint: "widgets/stores/store-k/redeem")
                == "/api/widgets/stores/store-k/redeem")
    }

    @Test func ownerSeesLoyaltyIsIncluded() {
        #expect(StoreWidgetEditorCopy.accessLine(nil).contains("points and rewards included"))
    }

    /// Loyalty setup opens during a store widget's free 90 days; the rest of
    /// Business stays locked (Wes, 2026-11-30)
    @Test func widgetWindowUnlocksLoyaltySetupOnly() {
        typealias L = VenueManageLayout
        for row: L.Row in [.earnRate, .offer(0), .addOffer, .announcement(0), .addAnnouncement,
                           .showRegisterCard, .replaceRegisterCard, .loyaltyCodes] {
            #expect(L.isLocked(row, premium: false, widgetLoyalty: false), "\(row) locked without the window")
            #expect(!L.isLocked(row, premium: false, widgetLoyalty: true), "\(row) open in the window")
        }
        for row: L.Row in [.orders, .onlineOrdering, .insights, .customers, .coupons, .automations] {
            #expect(L.isLocked(row, premium: false, widgetLoyalty: true), "\(row) stays Business")
        }
        #expect(!L.isLocked(.orders, premium: true, widgetLoyalty: false))
        #expect(!L.isLocked(.details, premium: false, widgetLoyalty: false))
        let now = ISO8601DateFormatter().date(from: "2026-12-01T00:00:00Z")!
        #expect(L.widgetLoyaltyOpen(until: "2027-02-28T00:00:00.000Z", now: now))
        #expect(!L.widgetLoyaltyOpen(until: "2026-11-01T00:00:00Z", now: now))
        #expect(!L.widgetLoyaltyOpen(until: nil, now: now))
    }

    @Test func adminLineSaysWhatTheSwitchDoes() {
        #expect(StoreWidgetEditorCopy.adminLine(nil).contains("first 3 months are free"))
        let off = AdminVenueStoreWidget(enabled: false, slug: "knightatv", freeUntil: nil, loyaltyLive: false)
        #expect(StoreWidgetEditorCopy.adminLine(off).hasPrefix("Off (store-knightatv)"))
        let now = ISO8601DateFormatter().date(from: "2026-12-01T00:00:00Z")!
        let on = AdminVenueStoreWidget(enabled: true, slug: "knightatv", freeUntil: "2027-02-28T00:00:00.000Z", loyaltyLive: true)
        #expect(StoreWidgetEditorCopy.adminLine(on, now: now).contains("Free with loyalty until"))
    }

    @Test func placeMenuRowNamesTheStoreAndKnowsIfAdded() {
        #expect(StoreWidgetLink.placeMenuTitle(storeTitle: "KnightATV", added: false) == "Add KnightATV Widget")
        #expect(StoreWidgetLink.placeMenuTitle(storeTitle: "KnightATV", added: true) == "Open KnightATV Widget")
        #expect(StoreWidgetLink.isStoreWidgetId("store-knightatv"))
        #expect(!StoreWidgetLink.isStoreWidgetId("water"))
        #expect(!StoreWidgetLink.isStoreWidgetId("store-BAD"))
    }

    @Test func placeVenueDataReadsTheStoreWidget() throws {
        let json = #"{"venue":null,"storeWidget":{"widgetId":"store-knightatv","title":"KnightATV","added":false}}"#
        let data = try JSONDecoder().decode(PlaceVenueData.self, from: Data(json.utf8))
        #expect(data.storeWidget == PlaceStoreWidget(widgetId: "store-knightatv", title: "KnightATV", added: false))
        let bad = try JSONDecoder().decode(PlaceVenueData.self, from: Data(#"{"venue":null,"storeWidget":{"oops":1}}"#.utf8))
        #expect(bad.storeWidget == nil)
    }

    @Test func homeButtonPinShowsTheCurrentName() {
        let pin = HomeButtonPin(id: "store-knightatv", title: "Sgroi Innovations - KnightATV")
        #expect(HomeButtonPins.title(of: pin, currentTitles: ["store-knightatv": "KnightATV"]) == "KnightATV")
        #expect(HomeButtonPins.title(of: pin, currentTitles: [:]) == "Sgroi Innovations - KnightATV")
    }
}
