import UIKit

/// When a connection request is accepted, both people get walked through the
/// other's profile (Wes, 2026-12-14: "add a better flow that encourages the
/// sender and receiver to explore … They can click skip … Right now it simply
/// gives an alert. No further guidance."):
///  - the sender, from the "Heather accepted your request" push or its alert row
///  - the person who accepted, right after any Accept in the app
///    (NetworkManager posts `.connectionAcceptedByMe`)
/// Their profile opens, then four bubbles (who they are, their circles, their
/// map, Message) and a "Your turn: add a place" card. Skip ends it anywhere.
/// Once per person; later taps just open the profile.
///
/// Switches: server `onboarding.connectionWalk` (CONNECTION_WALK=false) and
/// Settings → Data → "New connection walk" (ConnectionWalkPreference).
@MainActor
final class NewConnectionWalk {
    static let shared = NewConnectionWalk()
    private init() {}

    private static let shownKey = "connectionWalk.shown"
    private static let pendingKey = "connectionWalk.pending"
    /// An Accept from the lock screen waits this long for the app to open
    private static let pendingFor: TimeInterval = 30 * 60

    private var running = false
    private var observing = false
    private var burstUserId: String?
    private var burstToken = 0

    /// Listen for this phone's own accepts. Called once at launch.
    func observe() {
        guard !observing else { return }
        observing = true
        NotificationCenter.default.addObserver(forName: .connectionAcceptedByMe, object: nil, queue: .main) { note in
            guard let userId = note.userInfo?["userId"] as? String else { return }
            MainActor.assumeIsolated { NewConnectionWalk.shared.acceptedByMe(userId: userId) }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { NewConnectionWalk.shared.runPending() }
        }
    }

    /// Will tapping "connection accepted" for this person start the walk?
    func wouldRun(for userId: String) -> Bool {
        ConnectionWalkPreference.isOn && !userId.isEmpty && !Self.shown.contains(userId)
    }

    /// Start the walk for `userId`. False when it won't run (switched off,
    /// already shown), so the caller does what it did before. When it can't
    /// finish starting (no profile, the first run took the screen), it runs
    /// `fallback` instead, so a tap never ends in nothing.
    @discardableResult
    func start(userId: String, role: NewConnectionGuideCopy.Role, fallback: (() -> Void)? = nil) -> Bool {
        guard wouldRun(for: userId), !running, !OnboardingManager.shared.isScanGuide else { return false }
        running = true
        let bail = { [weak self] in
            self?.running = false
            fallback?()
        }
        waitForTabBar { [weak self] tabBar in
            guard let self else { return }
            guard let tabBar, !OnboardingManager.shared.isFirstSessionFlowActive else { return bail() }
            self.waitUntilNothingPresented(over: tabBar) {
                // Accepted inside their chat: they're already talking, leave them there
                if role == .iAccepted, Self.isInChat() { self.running = false; return }
                self.openProfile(userId: userId, role: role, in: tabBar, bail: bail)
            }
        }
        return true
    }

    // MARK: - My own accepts

    private func acceptedByMe(userId: String) {
        // The first run (its people step accepts requests too) has its own story
        guard ConnectionWalkPreference.isOn, !OnboardingManager.shared.isFirstSessionFlowActive,
              !Self.shown.contains(userId) else { return }
        guard UIApplication.shared.applicationState == .active else {
            // Accepted from the notification's button: walk when they open the app
            UserDefaults.standard.set(["userId": userId, "at": Date().timeIntervalSince1970], forKey: Self.pendingKey)
            return
        }
        // Let the Accept's own confirmation (row, coin) read for a beat. Several
        // accepts in a row (working through a list of requests): one walk, for
        // the last, once they've stopped
        burstUserId = userId
        burstToken += 1
        let token = burstToken
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
            guard token == self.burstToken, let last = self.burstUserId else { return }
            self.burstUserId = nil
            self.start(userId: last, role: .iAccepted)
        }
    }

    private func runPending() {
        guard let pending = UserDefaults.standard.dictionary(forKey: Self.pendingKey) else { return }
        UserDefaults.standard.removeObject(forKey: Self.pendingKey)
        guard let userId = pending["userId"] as? String,
              let at = pending["at"] as? Double,
              Date().timeIntervalSince1970 - at < Self.pendingFor else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
            self.start(userId: userId, role: .iAccepted)
        }
    }

    // MARK: - The walk

    private func openProfile(userId: String, role: NewConnectionGuideCopy.Role, in tabBar: CirclesTabBarController,
                             bail: @escaping () -> Void) {
        UserService.shared.fetchUserProfile(userId: userId) { result in
            DispatchQueue.main.async {
                guard case .success(let user) = result,
                      let nav = tabBar.selectedViewController as? UINavigationController else { return bail() }
                // Accepted from their profile: walk the page they're on
                let profile: ProfileViewController
                if let current = nav.topViewController as? ProfileViewController, current.user?.id == userId {
                    profile = current
                } else {
                    profile = ProfileViewController(user: user)
                    nav.pushViewController(profile, animated: true)
                }
                let name = NewConnectionGuideCopy.shortName(user.displayName)
                // A moment for the page and its circles to load, then the guide
                Self.whenLoaded(profile) { [weak profile] in
                    guard let profile, profile.view.window != nil else {
                        self.running = false
                        return
                    }
                    Self.markShown(userId)
                    AnalyticsService.shared.logEvent("connection_walk_started", parameters: ["role": role == .iAccepted ? "accepter" : "sender"])
                    profile.runNewConnectionGuide(friendName: name, role: role) { finished in
                        self.running = false
                        AnalyticsService.shared.logEvent(finished ? "connection_walk_finished" : "connection_walk_skipped",
                                                         parameters: ["role": role == .iAccepted ? "accepter" : "sender"])
                    }
                }
            }
        }
    }

    /// Circles in hand (or ~4 s gone: a profile with none), then `then`
    private static func whenLoaded(_ profile: ProfileViewController, attempt: Int = 0, then: @escaping () -> Void) {
        let wait = attempt < 3 || (profile.circles.isEmpty && attempt < 8)
        guard wait else { then(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak profile] in
            guard let profile else { return then() }
            whenLoaded(profile, attempt: attempt + 1, then: then)
        }
    }

    /// The screen on top is a conversation
    private static func isInChat() -> Bool {
        let root = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first
        var top = root
        while let presented = top?.presentedViewController { top = presented }
        if let tabs = top as? UITabBarController { top = tabs.selectedViewController }
        if let nav = top as? UINavigationController { top = nav.topViewController }
        return top is ChatViewController
    }

    // MARK: - Once per person

    private static var shown: Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: shownKey) ?? [])
    }

    private static func markShown(_ userId: String) {
        var ids = UserDefaults.standard.stringArray(forKey: shownKey) ?? []
        guard !ids.contains(userId) else { return }
        ids.append(userId)
        UserDefaults.standard.set(ids, forKey: shownKey)
    }

    // MARK: - Waiting for the screen

    /// A cold start from the push: the tab bar comes a moment after the tap
    private func waitForTabBar(attempt: Int = 0, then: @escaping (CirclesTabBarController?) -> Void) {
        let tabBar = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.delegate as? SceneDelegate }
            .compactMap { $0.window?.rootViewController as? CirclesTabBarController }
            .first
        if let tabBar { then(tabBar); return }
        guard attempt < 40 else { then(nil); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.waitForTabBar(attempt: attempt + 1, then: then)
        }
    }

    private func waitUntilNothingPresented(over host: UIViewController, attempt: Int = 0, then: @escaping () -> Void) {
        guard host.presentedViewController != nil, attempt < 120 else { then(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.waitUntilNothingPresented(over: host, attempt: attempt + 1, then: then)
        }
    }
}

// MARK: - The guide on their profile

extension ProfileViewController {
    /// Who they are, their circles, their map, the Message button; then
    /// "Your turn: add a place". `then(true)` at the end, `then(false)` on Skip.
    func runNewConnectionGuide(friendName: String, role: NewConnectionGuideCopy.Role, then: @escaping (Bool) -> Void) {
        let copy = NewConnectionGuideCopy.stops(friendName: friendName, role: role)
        let visible = { (view: UIView) -> UIView? in view.isHidden || view.window == nil || view.bounds.height < 1 ? nil : view }
        let scrollTo = { [weak self] (view: UIView) in
            guard let self else { return }
            let rect = view.convert(view.bounds, to: self.scrollView).insetBy(dx: 0, dy: -100)
            self.scrollView.scrollRectToVisible(rect, animated: false)
        }
        let toTop = { [weak self] in
            guard let self else { return }
            self.scrollView.setContentOffset(CGPoint(x: 0, y: -self.scrollView.adjustedContentInset.top), animated: false)
        }
        var stops = [
            ScreenGuide.Stop(copy: copy[0], target: { [weak self] in self.flatMap { visible($0.profileImageView) } },
                             prepare: toTop),
            ScreenGuide.Stop(copy: copy[1], target: { [weak self] in self.flatMap { visible($0.circlesCollectionView) } },
                             prepare: { [weak self] in if let self { scrollTo(self.circlesHeaderView) } }),
            ScreenGuide.Stop(copy: copy[2], target: { [weak self] in self.flatMap { visible($0.mapContainerView) ?? visible($0.mapToggleButton) } },
                             prepare: { [weak self] in
                                 guard let self else { return }
                                 self.setViewMode(.map)
                                 scrollTo(self.mapToggleButton)
                             }),
            ScreenGuide.Stop(copy: copy[3], target: { [weak self] in self.flatMap { visible($0.messageButton) } },
                             prepare: { [weak self] in
                                 guard let self else { return }
                                 self.setViewMode(.circles)
                                 toTop()
                             })
        ]
        // Nobody's circles yet (a new account): no "Heather's circles" over
        // nothing, no map of no pins. Who they are, Message, and the ask.
        if circles.isEmpty { stops.removeSubrange(1...2) }
        var ended = false
        let end = { (finished: Bool) in
            guard !ended else { return }
            ended = true
            then(finished)
        }
        ScreenGuide.run(stops, finish: NewConnectionGuideCopy.finish(friendName: friendName), in: self,
                        skipTitle: "Skip",
                        onNext: { [weak self] in
                            end(true)
                            if let self { ScreenGuide.addPlace(from: self) }
                        },
                        onBack: { end(true) },
                        onSkip: { end(false) },
                        onAbandon: { end(false) })
    }
}
