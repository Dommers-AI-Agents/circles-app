import UIKit

/// The first-session chain for a fresh signup (name → first people →
/// location → photo map → notifications → home tour) and the
/// notification onboarding later sessions can get. Owned by SceneDelegate.
@MainActor
final class FirstSessionCoordinator: SceneCoordinator {
    weak var host: SceneDelegate?

    init(host: SceneDelegate) {
        self.host = host
    }

    /// Arms the first-session chain for a fresh signup. The welcome carousel
    /// was CUT (Wes, 2026-08-19: "a terrible waste of space") — new users go
    /// straight into the app, and the home-page bubble tour does the teaching.
    /// Chain: home installs → "Your first people" sheet → notification
    /// onboarding → home tour (finishFirstSessionChain).
    func armFirstSessionChain() {
        OnboardingManager.shared.isFirstSessionFlowActive = true
        UserDefaults.standard.set(false, forKey: "pendingWelcomeCarousel")
        AnalyticsService.shared.logEvent(AnalyticsService.Events.onboardingStarted, parameters: [:])
        Logger.info("First-session chain armed (no carousel)")

        // Failsafe: if any link's completion never fires, isFirstSessionFlowActive
        // sticks and silently suppresses the tour for the whole session. Force
        // the terminal step after 25s; reschedule once if a chain modal is
        // legitimately holding the screen (up to ~15 minutes: picking a favorite
        // place can take a while).
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
            self?.firstSessionFailsafeFired()
        }
    }

    private var firstSessionFailsafeReschedules = 0
    private func firstSessionFailsafeFired() {
        guard OnboardingManager.shared.isFirstSessionFlowActive else { return }
        // The store walk after the App Clip is on screen as bubbles, not
        // sheets: it's not stuck while it runs (up to ~15 minutes)
        if clipWalkPending, firstSessionFailsafeReschedules < 36 {
            firstSessionFailsafeReschedules += 1
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
                self?.firstSessionFailsafeFired()
            }
            return
        }
        // A chain screen still up (people / location / notifications) means
        // they're reading, not stuck: keep waiting, up to ~15 minutes
        if window?.rootViewController?.presentedViewController != nil, firstSessionFailsafeReschedules < 36 {
            firstSessionFailsafeReschedules += 1
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
                self?.firstSessionFailsafeFired()
            }
            return
        }
        Logger.warning("⏰ First-session chain stalled — failsafe finishing it")
        finishFirstSessionChain()
    }

    // MARK: - First-session chain (after home installs)

    /// Waits until pendingConnections is trustworthy — the welcome requests
    /// exist server-side before signup even returns, so this is one fetch at
    /// most. A 5s timeout keeps a dead network from stalling onboarding.
    private func ensurePendingConnectionsLoaded(completion: @escaping () -> Void) {
        if !NetworkManager.shared.pendingConnections.isEmpty {
            completion()
            return
        }
        var finished = false
        let finish = { if !finished { finished = true; completion() } }
        NetworkManager.shared.loadConnections { finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5.0) { finish() }
    }

    /// first-people sheet → notification onboarding → home tour decision.
    /// Runs from runPostLaunchSideEffects when the first-session flow is active.
    func continueFirstSessionAfterCarousel() {
        // The App Clip's first run owns this session (store result instead of
        // the people sheet). Running both put the people sheet over the Face
        // ID sheet and cut it off (Wes, 2026-11-07: "Oops" on Face ID).
        guard !clipFirstSessionStarted, !clipWalkPending else { return }
        guard let tabBarController = window?.rootViewController as? CirclesTabBarController else {
            finishFirstSessionChain()
            return
        }
        // "What should friends call you?" first, when signup didn't give a name
        if NameOnboardingViewController.isNeeded {
            let nameVC = NameOnboardingViewController()
            nameVC.onCompletion = { [weak self] in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self?.presentFirstFavorite(over: tabBarController) }
            }
            nameVC.modalPresentationStyle = .fullScreen
            var presenter: UIViewController = tabBarController
            while let presented = presenter.presentedViewController { presenter = presented }
            presenter.present(nameVC, animated: true)
        } else {
            presentFirstFavorite(over: tabBarController)
        }
    }

    /// The App Clip's first run started (startClipFirstSession)
    private var clipFirstSessionStarted = false

    /// A new account's store walk after the App Clip (ClipStoreWalkPlan) is
    /// coming or running: the regular first run and the post-launch
    /// notification and tutorial prompts wait for it. They used to start
    /// beside it, and the store page, the people sheet and notifications
    /// fought for the screen (Wes, 2026-11-28: confetti, "then nothing").
    private(set) var clipWalkPending = false

    /// The store walk or the clip's first run asks "Sign in with Face ID?"
    /// itself (offerAccountSafety), so nothing else should ask meanwhile
    var ownsAccountSafetyAsk: Bool { clipWalkPending || clipFirstSessionStarted }

    /// Called when the app takes the clip's handoff with a saved store for a
    /// new sign-in, before anything else can claim the first screen
    func holdForClipWalk() {
        guard !clipWalkPending, !clipFirstSessionStarted else { return }
        clipWalkPending = true
        if !OnboardingManager.shared.isFirstSessionFlowActive { armFirstSessionChain() }
        Logger.info("First session held for the App Clip store walk")
    }

    /// The store's page couldn't open: the usual first run, from its start
    func startFirstSessionWithoutStore() {
        clipWalkPending = false
        if !OnboardingManager.shared.isFirstSessionFlowActive { armFirstSessionChain() }
        continueFirstSessionAfterCarousel()
    }

    /// The place they saved as their first favorite, for the steps after it
    private var firstFavoriteName: String?
    private var firstFavoritePlace: Place?

    /// Joined in the App Clip, which already saved the store (Wes,
    /// 2026-11-01: they said yes on "Love it here? Save us!" — never ask
    /// again). The store is their first favorite: name when missing → keep
    /// the account safe (Face ID) when they joined with just an email →
    /// "Your place, your people" for that store → location → photos →
    /// notifications → tour.
    func startClipFirstSession(store place: Place) {
        // Held for the store walk (holdForClipWalk): already armed, and this
        // is the walk's last step. Otherwise it starts the chain itself.
        guard !clipFirstSessionStarted,
              clipWalkPending || !OnboardingManager.shared.isFirstSessionFlowActive,
              let tabBarController = window?.rootViewController as? CirclesTabBarController else {
            clipWalkPending = false
            return
        }
        if !OnboardingManager.shared.isFirstSessionFlowActive { armFirstSessionChain() }
        clipWalkPending = false
        clipFirstSessionStarted = true
        firstFavoriteName = place.name
        firstFavoritePlace = place
        FirstFavoriteViewController.recordFirstFavorite(named: place.name)
        // The clip's steps after the save (2026-11-24): skip what they finished there
        let plan = ClipFirstRunPlan(summary: ClipOnboardingSummary.stashed)
        if plan.skipsMorePlaces { UserDefaults.standard.set(true, forKey: "hasShownPhotoMapOnboarding") }
        let afterName = { [weak self] in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                self?.offerAccountSafety(over: tabBarController) {
                    if plan.skipsPeople {
                        // They met their people in the clip
                        if let me = AuthService.shared.currentUser { WelcomeConnectionsViewController.markShown(for: me.id) }
                        self?.continueOnboardingAfterContacts()
                    } else {
                        self?.presentStoreResult(place, over: tabBarController)
                    }
                }
            }
        }
        if NameOnboardingViewController.isNeeded {
            let nameVC = NameOnboardingViewController()
            nameVC.onCompletion = { afterName() }
            nameVC.modalPresentationStyle = .fullScreen
            topPresenter(over: tabBarController).present(nameVC, animated: true)
        } else {
            afterName()
        }
    }

    /// "Sign in with Face ID?" (AccountSafetyPrompt), for an account
    /// made with just an email in the clip; straight on otherwise
    private func offerAccountSafety(over tabBarController: CirclesTabBarController, then: @escaping () -> Void) {
        guard let email = AccountSafetyPrompt.stashedEmail else { return then() }
        AccountSafetyPrompt.present(email: email, from: topPresenter(over: tabBarController)) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { then() }
        }
    }

    /// The people who also love the store and its rewards, as if they'd
    /// picked it on the favorite step
    private func presentStoreResult(_ place: Place, over tabBarController: CirclesTabBarController) {
        ensurePendingConnectionsLoaded { [weak self] in
            guard let self else { return }
            let result = FirstFavoriteResultViewController(place: place)
            let nav = UINavigationController(rootViewController: result)
            nav.modalPresentationStyle = .fullScreen
            result.onContinue = { [weak self, weak nav] in
                if let me = AuthService.shared.currentUser {
                    WelcomeConnectionsViewController.markShown(for: me.id)
                }
                // The rest of the first run (and the tour) belongs on Home,
                // where "You saved <store>. Add two more" now waits
                (tabBarController.selectedViewController as? UINavigationController)?.popToRootViewController(animated: false)
                nav?.dismiss(animated: true) { self?.continueOnboardingAfterContacts() }
            }
            self.topPresenter(over: tabBarController).present(nav, animated: true)
        }
    }

    private func topPresenter(over tabBarController: CirclesTabBarController) -> UIViewController {
        var presenter: UIViewController = tabBarController
        while let presented = presenter.presentedViewController { presenter = presented }
        return presenter
    }

    /// Step 2 (Wes, 2026-10-31): "What's the one place near you that you
    /// love most?" Saved → "Your place, your people" already showed the
    /// people, so location follows; skipped → today's people sheet.
    private func presentFirstFavorite(over tabBarController: CirclesTabBarController) {
        // Joined through the clip's generic code and took its steps
        // (2026-11-24): what they finished there isn't asked again
        let plan = ClipFirstRunPlan(summary: ClipOnboardingSummary.stashed)
        if plan.skipsMorePlaces { UserDefaults.standard.set(true, forKey: "hasShownPhotoMapOnboarding") }
        if plan.skipsFirstFavorite, let name = ClipOnboardingSummary.stashed?.favoriteNames.first {
            firstFavoriteName = name
            FirstFavoriteViewController.recordFirstFavorite(named: name)
        }
        guard FirstFavoriteViewController.isNeeded else {
            if plan.skipsPeople {
                if let me = AuthService.shared.currentUser { WelcomeConnectionsViewController.markShown(for: me.id) }
                continueOnboardingAfterContacts()
            } else {
                presentFirstPeopleSheet(over: tabBarController)
            }
            return
        }
        // Requests waiting show on the people step; have them ready
        ensurePendingConnectionsLoaded { [weak self] in
            guard let self else { return }
            let favoriteVC = FirstFavoriteViewController()
            favoriteVC.onCompletion = { [weak self] placeName in
                guard let self else { return }
                if let placeName {
                    self.firstFavoriteName = placeName
                    // They met their people on the result screen
                    if let me = AuthService.shared.currentUser {
                        WelcomeConnectionsViewController.markShown(for: me.id)
                    }
                    self.continueOnboardingAfterContacts()
                } else {
                    self.presentFirstPeopleSheet(over: tabBarController)
                }
            }
            let nav = UINavigationController(rootViewController: favoriteVC)
            nav.modalPresentationStyle = .fullScreen
            var presenter: UIViewController = tabBarController
            while let presented = presenter.presentedViewController { presenter = presented }
            presenter.present(nav, animated: true)
        }
    }

    /// Step 2: the "Explore other people's maps" sheet, then location.
    private func presentFirstPeopleSheet(over tabBarController: CirclesTabBarController) {
        ensurePendingConnectionsLoaded { [weak self] in
            guard let self = self else { return }
            var presenter: UIViewController = tabBarController
            while let presented = presenter.presentedViewController { presenter = presented }
            let presented = WelcomeConnectionsViewController.presentIfNeeded(from: presenter, photoUrl: self.firstFavoritePlace?.photos?.first) { [weak self] in
                self?.continueOnboardingAfterContacts()
            }
            if !presented {
                self.continueOnboardingAfterContacts()
            }
        }
    }

    /// Terminal step of the first-session chain: one decision function —
    /// home's checkTutorialAndOverlay — picks tutorial vs. suggested-users
    /// overlay, now that the chain's modals are done.
    private func finishFirstSessionChain() {
        let wasActive = OnboardingManager.shared.isFirstSessionFlowActive
        OnboardingManager.shared.isFirstSessionFlowActive = false
        ClipOnboardingSummary.clearStashed()
        if wasActive {
            AnalyticsService.shared.logEvent(AnalyticsService.Events.onboardingCompleted,
                                             parameters: ["first_favorite": firstFavoriteName != nil])
        }
        guard wasActive,
              let tabBarController = window?.rootViewController as? CirclesTabBarController,
              let navController = tabBarController.viewControllers?.first as? UINavigationController,
              let homeVC = navController.viewControllers.first as? CirclesHomeViewController else {
            // Home unreachable — fall back to the legacy direct check
            if wasActive {
                OnboardingManager.shared.checkIfUserNeedsTutorial { needsTutorial in
                    if needsTutorial { OnboardingManager.shared.startTutorial() }
                }
            }
            return
        }
        homeVC.checkTutorialAndOverlay()
    }

    // (showContactsOnboarding was deleted: the phone-contacts import is gone
    // from the app entirely — invites go out via the share sheet instead.)

    /// After the first-people sheet: location (Wes, 2026-10-09 — it powers
    /// the map, nearby, weather and more), then notifications, then the tour.
    private func continueOnboardingAfterContacts() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            guard let self = self else { return }
            guard LocationOnboardingViewController.isNeeded,
                  let tabBarController = self.window?.rootViewController as? CirclesTabBarController else {
                self.continueOnboardingAfterLocation()
                return
            }
            let locationVC = LocationOnboardingViewController()
            locationVC.onCompletion = { [weak self] in self?.continueOnboardingAfterLocation() }
            let nav = UINavigationController(rootViewController: locationVC)
            nav.modalPresentationStyle = .fullScreen
            var presenter: UIViewController = tabBarController
            while let presented = presenter.presentedViewController { presenter = presented }
            presenter.present(nav, animated: true)
        }
    }

    /// After location: "More places like <favorite>" (Wes, 2026-11-01:
    /// nearby places to tap, search, and photos as one option; it was a
    /// photos-only page), once, during the first session; then notifications.
    private func continueOnboardingAfterLocation() {
        guard OnboardingManager.shared.isFirstSessionFlowActive, PhotoMapOnboardingViewController.isNeeded,
              let tabBarController = window?.rootViewController as? CirclesTabBarController else {
            return continueOnboardingAfterPhotoMap()
        }
        UserDefaults.standard.set(true, forKey: "hasShownPhotoMapOnboarding")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            guard let self else { return }
            let moreVC = MorePlacesLikeViewController(favorite: self.firstFavoritePlace, favoriteName: self.firstFavoriteName)
            let nav = UINavigationController(rootViewController: moreVC)
            nav.modalPresentationStyle = .fullScreen
            moreVC.onFinished = { [weak self, weak nav] _ in
                nav?.dismiss(animated: true) { self?.continueOnboardingAfterPhotoMap() }
            }
            self.topPresenter(over: tabBarController).present(nav, animated: true)
        }
    }

    private func continueOnboardingAfterPhotoMap() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            self?.shouldShowNotificationOnboarding { [weak self] show in
                guard let self = self else { return }
                self.continueOnboardingAfterLocation(showNotifications: show)
            }
        }
    }

    private func continueOnboardingAfterLocation(showNotifications: Bool) {
        if showNotifications {
            // Its onCompletion callback ends the chain
            showNotificationOnboarding()
        } else if OnboardingManager.shared.isFirstSessionFlowActive {
            finishFirstSessionChain()
        } else {
            OnboardingManager.shared.checkIfUserNeedsTutorial { needsTutorial in
                if needsTutorial {
                    OnboardingManager.shared.startTutorial()
                    Logger.info("Starting tutorial after onboarding")
                }
            }
        }
    }

    /// Not yet shown on this install and notifications aren't already on.
    /// Answers on the main queue (it used to block the main thread on a
    /// semaphore while iOS looked the setting up).
    func shouldShowNotificationOnboarding(_ completion: @escaping (Bool) -> Void) {
        guard !UserDefaults.standard.bool(forKey: "hasShownNotificationOnboarding") else { completion(false); return }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let enabled = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            DispatchQueue.main.async { completion(!enabled) }
        }
    }
    
    func showNotificationOnboarding() {
        guard let tabBarController = window?.rootViewController as? CirclesTabBarController else { return }
        
        Logger.info("Showing notification onboarding")
        
        // Create notification onboarding view controller
        let notificationVC = NotificationOnboardingViewController()
        // Joined at a store in the App Clip: the page leads with that store
        if clipFirstSessionStarted { notificationVC.storeName = firstFavoriteName }
        
        // Configure completion callback
        notificationVC.onCompletion = { [weak self] in
            if OnboardingManager.shared.isFirstSessionFlowActive {
                // First-session chain: one terminal decision (tutorial vs
                // suggested-users overlay) via home's checkTutorialAndOverlay
                self?.finishFirstSessionChain()
            } else {
                // Check if user needs tutorial after notification onboarding
                OnboardingManager.shared.checkIfUserNeedsTutorial { needsTutorial in
                    if needsTutorial {
                        OnboardingManager.shared.startTutorial()
                        Logger.info("Starting tutorial after notification onboarding")
                    }
                }
            }
        }
        
        // Present in navigation controller
        let navController = UINavigationController(rootViewController: notificationVC)
        navController.modalPresentationStyle = .fullScreen
        
        // Present from the tab bar controller
        tabBarController.present(navController, animated: true)
    }
}
