import UIKit

/// Which App Store subscription: Premium (a person's) or FavCircles Business
/// (a store owner's). The two are separate entitlements.
enum SubscriptionFamily: Equatable {
    case premium, business
}

/// The phone's App Store subscription is on another FavCircles account (one
/// subscription, one account — Wes, 2026-11-07; Business too, 2026-12-18).
/// Says where it is and offers to move it here; asked once per account and
/// family (a purchase or restore the person just tapped asks again: `force`).
enum SubscriptionMovePrompt {
    private static func askedKey(_ userId: String, _ family: SubscriptionFamily) -> String {
        // Premium keeps the key it has had since 2026-11-07
        family == .business ? "subscriptionMove.asked.business.\(userId)" : "subscriptionMove.asked.\(userId)"
    }

    /// `host`: the screen that asks (a paywall); nil = whatever is on top.
    /// `notNow` runs when they decline, and when nothing was shown.
    static func offer(
        family: SubscriptionFamily = .premium,
        emailHint: String?,
        force: Bool = false,
        from host: UIViewController? = nil,
        move: @escaping () -> Void,
        notNow: @escaping () -> Void = {}
    ) {
        DispatchQueue.main.async {
            guard let userId = AuthService.shared.getUserId() else { return notNow() }
            if !force && UserDefaults.standard.bool(forKey: askedKey(userId, family)) { return notNow() }
            // Never on top of an alert (a "Processing…" spinner): it goes
            // away and takes this with it. Not asked, so the next sync asks.
            guard let top = host ?? topViewController(), !(top is UIAlertController) else { return notNow() }
            UserDefaults.standard.set(true, forKey: askedKey(userId, family))
            AlertPresenter.showAlert(
                title: SubscriptionMoveCopy.title(family),
                message: SubscriptionMoveCopy.message(emailHint: emailHint, family: family),
                actions: [
                    (title: "Move it here", style: .default, handler: move),
                    (title: "Not now", style: .cancel, handler: notNow)
                ],
                from: top
            )
        }
    }

    private static func topViewController() -> UIViewController? {
        let keyWindow = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.isKeyWindow }
        var top = keyWindow?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}

/// Whose move to offer after a verify. Pure.
enum SubscriptionMoveRule {
    /// The server answers with ONE family's part (`scope: "business"` marks
    /// Business; whichever purchase is newest on the receipt), so the offer
    /// is made only when the answer is about the family that was sent:
    /// "Move it here" resends that same purchase.
    static func offer(receiptIsBusiness: Bool, answer: SubscriptionInfo) -> SubscriptionFamily? {
        guard answer.linkedElsewhere == true else { return nil }
        let answered: SubscriptionFamily = isBusiness(answer) ? .business : .premium
        return answered == (receiptIsBusiness ? .business : .premium) ? answered : nil
    }

    static func isBusiness(_ answer: SubscriptionInfo) -> Bool { answer.scope == "business" }
}

/// The words for it. Pure.
enum SubscriptionMoveCopy {
    static func title(_ family: SubscriptionFamily) -> String {
        family == .business ? "Your FavCircles Business subscription is on another account" : "Your subscription is on another account"
    }

    static func message(emailHint: String?, family: SubscriptionFamily = .premium) -> String {
        let account = emailHint.map { "your other FavCircles account (\($0))" } ?? "your other FavCircles account"
        let (what, plan) = family == .business ? ("FavCircles Business subscription", "Business") : ("App Store subscription", "Premium")
        return "The \(what) on this iPhone is on \(account). Sign in there to use it, or move it to this account. Moving it takes \(plan) off the other account."
    }
}
