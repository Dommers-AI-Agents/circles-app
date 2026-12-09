import Foundation
import Testing
@testable import Circles_iOS

/// Orders paid online on the store's own Square (2026-12-05).
struct StorePaymentsTests {

    @Test func pricesBecomeCentsAndMarketPriceCantBePaidAhead() {
        #expect(OrderPaymentMath.cents("13.49") == 1349)
        #expect(OrderPaymentMath.cents("$4.9") == 490)
        #expect(OrderPaymentMath.cents("12") == 1200)
        #expect(OrderPaymentMath.cents("MP") == nil)
        #expect(OrderPaymentMath.cents("8 / 14") == nil)
        let t = OrderPaymentMath.totals(lines: [(name: "Lobster", price: "MP", qty: 1)], taxRateBps: 725, tipPercent: 0)
        #expect(t.unpricedItem == "Lobster")
    }

    @Test func totalsMatchTheServer() {
        // Rhino: $13.49 at 7.25% is $14.47; with an 18% tip, $16.90
        let one = OrderPaymentMath.totals(lines: [(name: "Chicken Torta", price: "13.49", qty: 1)], taxRateBps: 725, tipPercent: 0)
        #expect(one.subtotal == 1349 && one.tax == 98 && one.total == 1447)
        let tipped = OrderPaymentMath.totals(lines: [(name: "Chicken Torta", price: "13.49", qty: 1)], taxRateBps: 725, tipPercent: 18)
        #expect(tipped.tip == 243 && tipped.total == 1690)
        #expect(OrderPaymentMath.dollars(1690) == "$16.90")
    }

    @Test func whatTheCustomerAndTheStoreAreTold() {
        let held = OrderPaymentView(provider: "square", status: "held", captureOn: "accept", subtotal: 1349, tax: 98, tip: 243, total: 1690)
        #expect(OrderPaymentMath.customerLine(held) == "Your card is charged $16.90 when the store accepts it.")
        #expect(OrderPaymentMath.teamLine(held) == "$16.90 (incl. $2.43 tip) paid online, charged when you accept")
        let charged = OrderPaymentView(provider: "square", status: "charged", captureOn: "pickup", subtotal: 1349, tax: 98, tip: 0, total: 1447)
        #expect(OrderPaymentMath.customerLine(charged) == "Paid $14.47.")
        #expect(OrderPaymentMath.teamLine(charged) == "Paid $14.47 online")
        #expect(OrderPaymentMath.customerLine(nil) == "Pay at pickup.")
    }

    @Test func theOwnersFormDefaultsToChargingOnAccept() {
        let s = StorePaymentSettingsForm.settings(online: true, chargeAtPickup: false, tips: true, taxText: "7,25")
        #expect(s == StorePaymentSettings(mode: "pos", captureOn: "accept", tips: true, taxRateBps: 725))
        #expect(StorePaymentSettingsForm.settings(online: true, chargeAtPickup: true, tips: false, taxText: "")?.captureOn == "pickup")
        #expect(StorePaymentSettingsForm.settings(online: false, chargeAtPickup: false, tips: true, taxText: "8")?.mode == "counter")
        #expect(StorePaymentSettingsForm.settings(online: true, chargeAtPickup: false, tips: true, taxText: "abc") == nil)
        #expect(StorePaymentSettingsForm.settings(online: true, chargeAtPickup: false, tips: true, taxText: "35") == nil)
    }

    @Test func theConnectScreenExplainsTheStepsAndListsTheTerms() throws {
        #expect(StorePaymentsCopy.connectSteps.contains("Connect Square"))
        #expect(StorePaymentsCopy.connectSteps.contains("Connect Stripe"))
        #expect(StorePaymentsCopy.connectSteps.contains("Connect Clover"))
        #expect(StorePaymentsCopy.connectSteps.contains("I agree"))
        #expect(StorePaymentsCopy.termsText(["You\u{2019}re the seller.", "Refunds are yours."]) == "\u{2022} You\u{2019}re the seller.\n\n\u{2022} Refunds are yours.")
        let json = #"{"terms":{"version":"2026-12-05","title":"Taking payment online through Square","points":["a","b"],"termsOfServiceUrl":"https://favcircles.com/terms.html"},"termsAccepted":false,"connection":null,"settings":{"mode":"counter"},"canConnect":true,"providers":[]}"#
        let s = try JSONDecoder().decode(StorePaymentsStatus.self, from: Data(json.utf8))
        #expect(s.terms?.version == "2026-12-05")
        #expect(s.termsAccepted == false)
        #expect(s.settings.captureOn == "accept")
    }

    @Test func theMenuSaysHowTheStoreTakesPayment() throws {
        let json = #"{"enabled":true,"leadMinutes":15,"requireCard":false,"payment":{"mode":"pos","provider":"square","client":{"provider":"square","applicationId":"sandbox-sq0idb-x","locationId":"L1","environment":"sandbox"},"captureOn":"accept","tips":true,"tipPercents":[10,15,18,20],"taxRateBps":725}}"#
        let o = try JSONDecoder().decode(StoreOrdering.self, from: Data(json.utf8))
        #expect(o.payment?.client?.locationId == "L1")
        #expect(o.payment?.tipPercents == [10, 15, 18, 20])
        let plain = try JSONDecoder().decode(StoreOrdering.self, from: Data(#"{"enabled":true,"leadMinutes":15}"#.utf8))
        #expect(plain.payment == nil)
    }
}
