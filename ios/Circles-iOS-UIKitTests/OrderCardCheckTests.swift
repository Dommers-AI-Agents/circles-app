import Foundation
import Testing
@testable import Circles_iOS

/// "Require a card to order" (2026-12-04): a $0 card check, never charged.
struct OrderCardCheckTests {

    @Test func theButtonSaysACardIsComing() {
        #expect(OrderCardCheckRules.placeButtonTitle(requireCard: false, testOrder: false) == "Place order \u{00B7} pay at pickup")
        #expect(OrderCardCheckRules.placeButtonTitle(requireCard: true, testOrder: false) == "Add card \u{00B7} place order")
        #expect(OrderCardCheckRules.placeButtonTitle(requireCard: true, testOrder: true) == "Add card \u{00B7} place test order")
        #expect(OrderCardCheckRules.placeButtonTitle(requireCard: false, testOrder: true) == "Place test order")
    }

    @Test func theFooterSaysNothingIsCharged() {
        let copy = OrderCardCheckRules.paymentFooter(requireCard: true, placeName: "Rhino Market")
        #expect(copy.contains("Rhino Market asks for a card"))
        #expect(copy.contains("nothing is charged"))
    }

    @Test func theCounterSeesTheCardAndName() {
        let card = OrderCard(brand: "visa", last4: "4242", wallet: "apple_pay", name: "Ana Diaz", label: "Visa \u{2022}\u{2022}4242 (Apple Pay)")
        #expect(OrderCardCheckRules.cardLine(card) == "\u{2713} Card checked \u{00B7} Visa \u{2022}\u{2022}4242 (Apple Pay) \u{00B7} Ana Diaz")
        let bare = OrderCard(brand: "mastercard", last4: "5555", wallet: nil, name: nil, label: nil)
        #expect(OrderCardCheckRules.cardLine(bare) == "\u{2713} Card checked \u{00B7} Mastercard \u{2022}\u{2022}5555")
        #expect(OrderCardCheckRules.cardLine(nil) == nil)
    }

    @Test func theCheckIdComesFromItsSecret() {
        #expect(OrderCardCheckRules.setupIntentId(fromClientSecret: "seti_1AbC_secret_xyz") == "seti_1AbC")
        #expect(OrderCardCheckRules.setupIntentId(fromClientSecret: "pi_1AbC_secret_xyz") == nil)
        #expect(OrderCardCheckRules.setupIntentId(fromClientSecret: "seti_") == nil)
    }

    @Test func orderingDecodesTheCardFieldsAndOlderServersStillDecode() throws {
        let customer = #"{"enabled":true,"leadMinutes":15,"note":null,"requireCard":true,"cardPublishableKey":"pk_live_x","applePayMerchantId":"merchant.com.favcircles.postcards"}"#
        let o = try JSONDecoder().decode(StoreOrdering.self, from: Data(customer.utf8))
        #expect(o.requireCard)
        #expect(o.cardPublishableKey == "pk_live_x")
        let owner = #"{"enabled":true,"leadMinutes":20,"cardCheck":{"available":true,"on":false,"working":false}}"#
        let own = try JSONDecoder().decode(StoreOrdering.self, from: Data(owner.utf8))
        #expect(own.cardCheck == OrderCardCheckSetting(available: true, on: false, working: false))
        let old = try JSONDecoder().decode(StoreOrdering.self, from: Data(#"{"enabled":true,"leadMinutes":15}"#.utf8))
        #expect(old.requireCard == false)
        #expect(old.cardCheck == nil)
    }
}
