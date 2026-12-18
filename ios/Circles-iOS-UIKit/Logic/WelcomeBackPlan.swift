import Foundation

/// What a store's code says to someone who already saved the store (Wes,
/// 2026-12-18: a figure's code "brought me to the store page in the app, but
/// it didn't give me a pretty pop up with any next steps"). One card over the
/// store's page, for the window code and for a points code at a store whose
/// rewards aren't on: a welcome, what the store is saying, and a few things
/// worth doing next, each one optional. No rewards wording where the store's
/// rewards aren't live. Pure.
enum WelcomeBackPlan {

    /// One thing worth doing next, in the order they're offered
    enum Step: Equatable {
        /// Their rewards at this store (only where rewards are live)
        case rewards(canRedeem: Bool)
        /// The store's bell: its specials, events and news as notifications
        case alerts
        /// A quick FavCircles rating (PostVisitRatingRule decides how often)
        case rate(firstTime: Bool)
        case whoSaved
        case whereSaved
    }

    struct Input {
        var storeName: String
        var rewardsLive = false
        var canRedeem = false
        /// "75 more points for a free coffee.", where rewards are live
        var rewardLine: String? = nil
        /// "Visit 12", where rewards are live
        var visitLine: String? = nil
        /// The store's newest announcement, in the server's words
        var specialLine: String? = nil
        /// A flyer's coupon that came along with the scan
        var couponLine: String? = nil
        /// Their own save of the store is known (who saved it, rating)
        var hasSave = false
        /// The circle it's saved in is known
        var hasCircle = false
        /// The bell, when the store's page could be read; nil = not known
        var alertsOn: Bool? = nil
        /// Their rating could be read (never ask to rate blind)
        var knowsRating = false
        var hasRating = false
        var ratedAt: Date? = nil
    }

    struct Card: Equatable {
        let title: String
        let storeName: String
        /// Under the store's name, top to bottom
        let lines: [String]
        let steps: [Step]
    }

    /// Never a wall of buttons: the most useful few
    static let maxSteps = 4

    static func card(_ input: Input, now: Date = Date()) -> Card {
        var lines: [String] = []
        if let coupon = input.couponLine { lines.append(coupon) }
        var status = "It\u{2019}s on your map."
        if input.rewardsLive, let visit = input.visitLine { status = "\(visit). " + status }
        lines.append(status)
        if input.rewardsLive, let reward = input.rewardLine { lines.append(reward) }
        if let special = input.specialLine { lines.append(special) }

        var steps: [Step] = []
        if input.rewardsLive { steps.append(.rewards(canRedeem: input.canRedeem)) }
        if input.alertsOn != true { steps.append(.alerts) }
        // The same rule the rating sheet itself asks (it would refuse otherwise)
        if input.hasSave, input.knowsRating, PostVisitRatingRule.shouldAskAgain(userRatedAt: input.ratedAt, now: now) {
            steps.append(.rate(firstTime: !input.hasRating))
        }
        if input.hasSave { steps.append(.whoSaved) }
        if input.hasSave, input.hasCircle { steps.append(.whereSaved) }

        return Card(title: "Welcome back to", storeName: input.storeName, lines: lines,
                    steps: Array(steps.prefix(maxSteps)))
    }

    // MARK: - Words

    struct StepCopy: Equatable {
        let title: String
        let detail: String
        /// SF Symbol
        let symbol: String
        /// Stays on the card and shows as done (the bell); the others leave the card
        let staysOnCard: Bool
    }

    static func copy(_ step: Step, storeName: String) -> StepCopy {
        switch step {
        case .rewards(let canRedeem):
            return StepCopy(title: canRedeem ? "Use my reward" : "See my rewards",
                            detail: canRedeem ? "You have enough points for one here." : "Your points at \(storeName) and what they buy.",
                            symbol: "gift.fill", staysOnCard: false)
        case .alerts:
            return StepCopy(title: "Get news from \(storeName)",
                            detail: "Specials, events and news as notifications. At most one a day.",
                            symbol: "bell.fill", staysOnCard: true)
        case .rate(let firstTime):
            return StepCopy(title: firstTime ? "Rate \(storeName)" : "How was it this time?",
                            detail: firstTime ? "One tap. It helps your friends decide." : "Update your rating in one tap.",
                            symbol: "star.fill", staysOnCard: false)
        case .whoSaved:
            return StepCopy(title: "See who else saved it",
                            detail: "The people who keep \(storeName) on their maps.",
                            symbol: "person.2.fill", staysOnCard: false)
        case .whereSaved:
            return StepCopy(title: "See where it\u{2019}s saved",
                            detail: "The circle you keep it in.",
                            symbol: "mappin.circle.fill", staysOnCard: false)
        }
    }

    static let stepsHeading = "WHILE YOU\u{2019}RE HERE"
    static let alertsOnTitle = "Alerts are on"
    static func alertsOnDetail(storeName: String) -> String {
        "You\u{2019}ll hear from \(storeName), at most once a day."
    }
    static let done = "Done"

    /// For analytics
    static func name(_ step: Step) -> String {
        switch step {
        case .rewards: return "rewards"
        case .alerts: return "alerts"
        case .rate: return "rate"
        case .whoSaved: return "who_saved"
        case .whereSaved: return "where_saved"
        }
    }

    // MARK: - After a points code at a store whose rewards aren't on

    /// The store's page is open and there are no points to talk about. What
    /// then? There is always something: this used to end in silence for
    /// someone who had the store saved.
    enum QuietStoreNext: Equatable { case offerSave, welcomeBack }

    static func afterPointsCodeWithoutRewards(alreadySaved: Bool?) -> QuietStoreNext {
        alreadySaved == true ? .welcomeBack : .offerSave
    }
}
