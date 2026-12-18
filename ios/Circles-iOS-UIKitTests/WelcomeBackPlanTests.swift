import Foundation
import Testing
@testable import Circles_iOS

/// The card a saved store's code opens (Wes, 2026-12-18)
struct WelcomeBackPlanTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func aPointsCodeAtAStoreWithoutRewardsNeverEndsInSilence() {
        // The bug: saved already + rewards off = the page and nothing else
        #expect(WelcomeBackPlan.afterPointsCodeWithoutRewards(alreadySaved: true) == .welcomeBack)
        #expect(WelcomeBackPlan.afterPointsCodeWithoutRewards(alreadySaved: false) == .offerSave)
        #expect(WelcomeBackPlan.afterPointsCodeWithoutRewards(alreadySaved: nil) == .offerSave)
    }

    @Test func aStoreWithoutRewardsGetsNoRewardsWording() {
        var input = WelcomeBackPlan.Input(storeName: "Rhino Market")
        input.rewardLine = "75 more points for a free coffee."
        input.visitLine = "Visit 12"
        input.canRedeem = true
        input.hasSave = true
        input.hasCircle = true
        input.alertsOn = false
        input.knowsRating = true
        let card = WelcomeBackPlan.card(input, now: now)
        #expect(card.title == "Welcome back to")
        #expect(card.storeName == "Rhino Market")
        #expect(card.lines == ["It\u{2019}s on your map."])
        #expect(card.steps == [.alerts, .rate(firstTime: true), .whoSaved, .whereSaved])
    }

    @Test func liveRewardsLeadAndTheListStaysShort() {
        var input = WelcomeBackPlan.Input(storeName: "Port Coffee")
        input.rewardsLive = true
        input.canRedeem = true
        input.rewardLine = "You've got enough points for a free coffee here!"
        input.visitLine = "Visit 12"
        input.specialLine = "Now at Port Coffee: Pumpkin latte is back"
        input.couponLine = "Your coupon is saved."
        input.hasSave = true
        input.hasCircle = true
        input.knowsRating = true
        let card = WelcomeBackPlan.card(input, now: now)
        #expect(card.lines == ["Your coupon is saved.", "Visit 12. It\u{2019}s on your map.",
                               "You've got enough points for a free coffee here!",
                               "Now at Port Coffee: Pumpkin latte is back"])
        #expect(card.steps == [.rewards(canRedeem: true), .alerts, .rate(firstTime: true), .whoSaved])
        #expect(card.steps.count == WelcomeBackPlan.maxSteps)
    }

    @Test func aStepAlreadyDoneIsNotOffered() {
        var input = WelcomeBackPlan.Input(storeName: "Port Coffee")
        input.hasSave = true
        input.hasCircle = true
        input.alertsOn = true
        input.knowsRating = true
        input.hasRating = true
        input.ratedAt = now.addingTimeInterval(-24 * 60 * 60)
        #expect(WelcomeBackPlan.card(input, now: now).steps == [.whoSaved, .whereSaved])
        // Rated long enough ago: "How was it this time?"
        input.ratedAt = now.addingTimeInterval(-PostVisitRatingRule.askAgainAfter - 60)
        #expect(WelcomeBackPlan.card(input, now: now).steps == [.rate(firstTime: false), .whoSaved, .whereSaved])
    }

    @Test func withNothingKnownTheBellIsStillOffered() {
        // The page couldn't be read and the save wasn't sent: still a step
        let card = WelcomeBackPlan.card(WelcomeBackPlan.Input(storeName: "Rhino Market"), now: now)
        #expect(card.steps == [.alerts])
        // A rating is never asked for blind
        var input = WelcomeBackPlan.Input(storeName: "Rhino Market")
        input.hasSave = true
        #expect(!WelcomeBackPlan.card(input, now: now).steps.contains(.rate(firstTime: true)))
    }

    @Test func theWordsNameTheStore() {
        let bell = WelcomeBackPlan.copy(.alerts, storeName: "Rhino Market")
        #expect(bell.title == "Get news from Rhino Market")
        #expect(bell.staysOnCard)
        #expect(WelcomeBackPlan.copy(.rewards(canRedeem: true), storeName: "Port").title == "Use my reward")
        #expect(WelcomeBackPlan.copy(.rewards(canRedeem: false), storeName: "Port").title == "See my rewards")
        #expect(WelcomeBackPlan.copy(.rate(firstTime: false), storeName: "Port").title == "How was it this time?")
        for step in [WelcomeBackPlan.Step.rewards(canRedeem: false), .rate(firstTime: true), .whoSaved, .whereSaved] {
            #expect(!WelcomeBackPlan.copy(step, storeName: "Port").staysOnCard)
        }
    }
}
