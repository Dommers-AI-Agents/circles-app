import UIKit

/// Store QR (sticker) codes and the App Clip handoff: adopt the clip's
/// session, redeem a scanned code now or once signed in, and the
/// "Rewards Waiting!" prompt. Owned by SceneDelegate.
@MainActor
final class RewardCodeHandler: SceneCoordinator {
    weak var host: SceneDelegate?

    init(host: SceneDelegate) {
        self.host = host
    }

    // MARK: - App Clip Handoff

    private static let clipHandledStickerCodeKey = "clipHandledStickerCode"

    /// Adopts credentials the App Clip left in the shared keychain mailbox
    /// (see ClipKeychain.swift in the Circles-Clip target and
    /// KeychainService.adoptClipCredentialsIfPresent).
    func adoptAppClipSessionIfPresent() {
        let adoption = KeychainService.shared.adoptClipCredentialsIfPresent()
        KeychainService.shared.markInstallLaunched()
        guard let result = adoption else { return }
        if result.adopted, let token = KeychainService.shared.getAuthToken() {
            // The API client read the keychain when it was first touched
            // (AppDelegate, before this runs) — on a reinstall over an old
            // session that was the OLD account's token, so every call went
            // out as that person while the app believed it was the clip's
            // account (2026-11-12: the first people sheet came back empty)
            APIService.shared.setAuthToken(token)
            if let refresh = KeychainService.shared.getRefreshToken() { APIService.shared.setRefreshToken(refresh) }
        }

        // Clip users never saw the Safari landing page, so the one-shot
        // pasteboard check would just be a pointless paste-permission prompt
        UserDefaults.standard.set(true, forKey: "hasCheckedPasteboardForStickerCode")

        if let handledCode = result.handledStickerCode {
            // The clip already redeemed this code — remember it so the
            // invocation URL replay on first launch doesn't re-run the reward UX
            UserDefaults.standard.set(handledCode, forKey: Self.clipHandledStickerCodeKey)
        }
        if let email = result.unconfirmedEmail {
            // Signed up in the clip with just an email: ask them to keep the
            // account (Face ID or confirm the email) once they're in
            AccountSafetyPrompt.stash(email: email)
        }
        if let onboarding = result.onboarding {
            // The clip's steps after the save (2026-11-24): the first run skips
            // what they finished there (Logic/ClipFirstRunPlan)
            ClipOnboardingSummary.stash(onboarding)
        }
        if let friend = result.friendInvite, result.adopted {
            // A friend's card opened the clip (2026-12-03). The clip's
            // connect didn't go through: the app sends it again, with the invite
            if !friend.connected {
                NetworkManager.storePendingConnectionInvite(userId: friend.userId, inviteToken: friend.inviteToken)
            }
            if FriendWelcomeWalk.isEnabled {
                // Their first look at the app is that friend's profile
                ClipFriendWelcome.stash(friend)
            } else {
                UserDefaults.standard.set(friend.userId, forKey: ClipFriendWelcome.handledConnectKey)
            }
        }
        if let owner = result.storeOwner, result.adopted {
            // A store setup code made the store theirs in the clip
            // (2026-12-12): a welcome by name and the owner tour first
            if StoreOwnerTour.isEnabled {
                StoreOwnerWelcome.stash(owner)
            } else {
                // The old path: the code opens Manage Store with its four bubbles
                UserDefaults.standard.set("scan:\(owner.code)", forKey: "pendingDeepLink")
            }
        }
        if let welcome = result.welcome {
            // Their first look at the app is that store's page with what they
            // earned and what the points buy (Wes, 2026-10-31)
            ClipWelcome.stash(welcome)
            // A new sign-in's first session is the store walk (page → circle
            // → map → first run): nothing else claims the screen meanwhile
            if result.adopted, result.isNewSignIn == true, welcome.isOnTheirMap {
                host?.firstSession.holdForClipWalk()
            }
        } else if result.adopted, result.isNewSignIn == true, StoreOwnerWelcome.hasStashed {
            // Joined through their store's setup code: the owner tour first,
            // then their own first run when they leave it (StoreOwnerTour)
            host?.firstSession.holdForClipWalk()
        } else if result.adopted, result.isNewSignIn == true, ClipFriendWelcome.hasStashed {
            // Joined through a friend's card: their profile first
            // (FriendWelcomeWalk), then the first run below
            host?.firstSession.holdForClipWalk()
        } else if result.adopted, result.isNewSignIn == true {
            // Joined through the generic "Join FavCircles" code (no store):
            // the app's own first run — name, "What's your favorite place?",
            // people, location, notifications, tour (Wes, 2026-11-09: the
            // demo "FavCircles" venue is never the destination)
            host?.firstSession.armFirstSessionChain()
        }
        if let pendingCode = result.pendingStickerCode {
            // The clip's scan call failed — the normal pending-code flow
            // (redeemPendingStickerCodeIfNeeded) completes the award
            RewardsService.shared.savePendingStickerCode(pendingCode)
        }
        if let scanCode = result.pendingScanCode.flatMap { ScanActionLink.code($0) } {
            // A Scan Action QR the clip opened (2026-11-11): the app opens on
            // it once it's up — the places the clip saved, or the guide or
            // store setup only the app can run
            UserDefaults.standard.set("scan:\(scanCode)", forKey: "pendingDeepLink")
        }

        if AuthService.shared.isLoggedIn {
            notifyClipInstallConverted()
        }
        Logger.info("📎 App Clip session adoption: adopted=\(result.adopted)")
    }

    /// Tells the backend this user converted from clip to full app (funnel
    /// analytics). Idempotent server-side and a no-op for non-clip accounts —
    /// safe to fire-and-forget.
    private func notifyClipInstallConverted() {
        APIService.shared.request(
            endpoint: "clip/install-converted",
            method: .post,
            body: nil,
            requiresAuth: true
        ) { (result: Result<SimpleResponse, APIError>) in
            switch result {
            case .success:
                Logger.debug("📎 Clip install conversion recorded")
            case .failure(let error):
                Logger.warning("📎 Clip install conversion failed: \(error)")
            }
        }
    }

    // MARK: - Sticker Code Handling

    /// A "Rewards Waiting!" prompt that couldn't show yet (see presentRewardsWaitingPrompt)
    var rewardsPromptOwed = false

    func handleStickerCode(_ code: String) {
        Logger.debug("📱 SceneDelegate: handleStickerCode called with code: \(code)")

        // First launch after a clip install re-delivers the invocation URL as a
        // user activity; the clip already redeemed this code (backend award is
        // idempotent regardless — this guard is just to skip the duplicate UX)
        if code == UserDefaults.standard.string(forKey: Self.clipHandledStickerCodeKey) {
            UserDefaults.standard.removeObject(forKey: Self.clipHandledStickerCodeKey)
            Logger.debug("📱 SceneDelegate: code \(code) already redeemed in App Clip — skipping")
            return
        }

        // If the user is not logged in, save the code — it's redeemed right
        // after signup/login via runPostLaunchSideEffects (all auth routes)
        guard AuthService.shared.isLoggedIn else {
            Logger.debug("📱 SceneDelegate: User not logged in, saving sticker code for later")
            RewardsService.shared.savePendingStickerCode(code)
            presentRewardsWaitingPrompt()
            return
        }

        // A cold launch from the QR card's Open button delivers the link
        // before the window is showing; the scan was silently dropped and
        // the user had to scan again. Keep it pending until the tab bar is
        // up and the app is active (sceneDidBecomeActive / post-launch).
        guard UIApplication.shared.applicationState == .active,
              window?.rootViewController is CirclesTabBarController else {
            RewardsService.shared.savePendingStickerCode(code)
            return
        }
        StickerRewardCoordinator.shared.handleScannedCode(code)
    }

    /// "Rewards Waiting!" for a scan before there's an account. A fresh
    /// install delivers the QR link while the launch root is still up; an
    /// alert presented there was orphaned when the login screen replaced the
    /// root a moment later, and its buttons stopped responding (Wes's iPad,
    /// 2026-10-29). So wait until the login screen is the root and the scene
    /// is active, then present on whatever is on top. Sign Up opens Create
    /// Account; the code stays pending and is redeemed after signup.
    func presentRewardsWaitingPrompt(attempt: Int = 0) {
        // Owed until shown: if the retries below run out (something else
        // presenting for a long time), sceneDidBecomeActive asks again
        rewardsPromptOwed = true
        guard !AuthService.shared.isLoggedIn else { rewardsPromptOwed = false; return }
        let authNav = window?.rootViewController as? UINavigationController
        let loginReady = authNav?.viewControllers.first is LoginViewController
        // Not gated on the app being active: a system alert over a fresh
        // install can keep it inactive with no later activation, and the
        // freeze came from a root swap, not from presenting while inactive
        guard loginReady,
              let presenter = topViewController(), presenter.view.window != nil,
              !(presenter is UIAlertController), !presenter.isBeingPresented, !presenter.isBeingDismissed else {
            // The login root animates in over ~0.3 s; keep trying for ~10 s,
            // then sceneDidBecomeActive asks again
            guard attempt < 40 else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                self?.presentRewardsWaitingPrompt(attempt: attempt + 1)
            }
            return
        }
        rewardsPromptOwed = false
        AlertPresenter.showConfirmation(
            title: "Rewards Waiting! 🎁",
            message: "Sign up for FavCircles to save this place and earn store points you can use on your next visit.",
            confirmTitle: "Sign Up",
            cancelTitle: "Later",
            from: presenter
        ) {
            // Create Account, unless they're already on it
            guard let nav = authNav, !(nav.topViewController is RegisterViewController) else { return }
            nav.pushViewController(RegisterViewController(), animated: true)
        }
    }

    /// Deferred deep link for store QR codes: the App Store install wipes any
    /// link context, so the sticker landing page copies
    /// "favcircles-sticker:<CODE>" to the clipboard when the visitor taps
    /// Get the App. On the very first activation after install we check the
    /// pasteboard once and stash the code so the normal pending-sticker
    /// redemption picks it up after signup. One-shot by design — the paste
    /// permission prompt must not become a recurring launch experience.
    func captureStickerCodeFromPasteboardIfFirstLaunch() {
        let checkedKey = "hasCheckedPasteboardForStickerCode"
        guard !UserDefaults.standard.bool(forKey: checkedKey) else { return }
        UserDefaults.standard.set(true, forKey: checkedKey)

        // hasStrings doesn't trigger the paste permission prompt; reading
        // .string does — which is why this whole check is one-shot
        guard UIPasteboard.general.hasStrings,
              let text = UIPasteboard.general.string else { return }

        // A Scan Action QR's page (/q/<code>) leaves "favcircles-scan:<code>"
        // (2026-11-11): the place or list they scanned waits for sign-in
        // like any link that arrived early, then opens
        if let scanCode = ScanActionLink.code(fromPasteboard: text) {
            UIPasteboard.general.items = []
            ScanActionCoordinator.shared.start(code: scanCode)
            return
        }

        // A store's widget page (/app/widget/store-<slug>, 2026-11-30): the
        // store's widget is added and opened once the app is ready
        if let widgetId = StoreWidgetLink.widgetId(fromPasteboard: text) {
            UIPasteboard.general.items = []
            UserDefaults.standard.set(StoreWidgetLink.pendingLink(widgetId: widgetId), forKey: "pendingDeepLink")
            AnalyticsService.shared.logEvent("store_widget_install_handoff", parameters: ["widget_id": widgetId])
            return
        }

        guard let match = text.range(of: #"favcircles-sticker:([A-Z0-9]{4,16})"#, options: .regularExpression) else {
            return
        }

        let code = String(text[match].dropFirst("favcircles-sticker:".count))
        Logger.debug("📱 SceneDelegate: Found sticker code on pasteboard from pre-install scan: \(code)")
        // The flyer's coupon came along (";c=ABCDEF", 2026-11-14): the scan claims it
        if let couponMatch = text.range(of: #";c=([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6})"#, options: .regularExpression) {
            RewardsService.shared.rememberCoupon(String(text[couponMatch].dropFirst(";c=".count)))
        }

        // Consume it so a later launch (or another app) doesn't see it
        UIPasteboard.general.items = []

        RewardsService.shared.savePendingStickerCode(code)
        if AuthService.shared.isLoggedIn {
            redeemPendingStickerCodeIfNeeded()
        }
        // Not logged in: redeemPendingStickerCodeIfNeeded runs after every
        // auth route via runPostLaunchSideEffects
    }

    /// Redeems a sticker code that was scanned before the user was logged in.
    /// Runs for every auth route (email + social), unlike the referral replay
    /// which only covers email signup.
    func redeemPendingStickerCodeIfNeeded() {
        // Splash or onboarding still up: the post-launch pass picks it up
        guard AuthService.shared.isLoggedIn,
              window?.rootViewController is CirclesTabBarController else { return }
        if let welcome = ClipWelcome.takeStashed() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                StickerRewardCoordinator.shared.showClipWelcome(welcome)
            }
        } else if let owner = StoreOwnerWelcome.takeStashed() {
            // Their store, from its setup code (2026-12-12)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                StoreOwnerTour.shared.start(venueId: owner.venueId, storeName: owner.storeName,
                                            ownerFirstName: owner.ownerFirstName, websiteUrl: owner.websiteUrl,
                                            goals: owner.goals)
            }
        } else if let friend = ClipFriendWelcome.takeStashed() {
            // A friend's card brought them in through the clip (2026-12-03)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                FriendWelcomeWalk.shared.start(friend)
            }
        } else if host?.firstSession.ownsAccountSafetyAsk != true,
                  let email = AccountSafetyPrompt.stashedEmail, let top = topViewController() {
            // (Not during the App Clip store walk: its first run asks in its
            // place. This runs twice at launch, and the second pass, finding
            // the welcome already taken, asked over the store's page and
            // blocked its guide — 2026-11-28.)
            // No store welcome (the generic code): ask on its own
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                AccountSafetyPrompt.present(email: email, from: top)
            }
        }
        guard let code = RewardsService.shared.getPendingStickerCode() else { return }

        RewardsService.shared.clearPendingStickerCode()

        // Already redeemed inside the App Clip — nothing left to do
        if code == UserDefaults.standard.string(forKey: Self.clipHandledStickerCodeKey) {
            UserDefaults.standard.removeObject(forKey: Self.clipHandledStickerCodeKey)
            Logger.debug("📱 SceneDelegate: pending code \(code) already redeemed in App Clip — skipping")
            return
        }
        Logger.debug("📱 SceneDelegate: Redeeming pending sticker code: \(code)")

        // Give the main interface (and any onboarding modals) a moment to settle
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            StickerRewardCoordinator.shared.handleScannedCode(code)
        }
    }
}
