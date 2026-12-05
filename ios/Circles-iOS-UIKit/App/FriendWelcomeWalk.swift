import UIKit

/// The app's first launch after a friend's card brought someone in through
/// the App Clip (Wes, 2026-12-03): the friend's profile with a short guide
/// (who they are, their circles, their places on the map), then, for a new
/// account, the app's own first run and tour. The clip already toured the
/// same profile; this is the real screen they'll come back to.
///
/// Server switch: `onboarding.friendWalk` (CLIP_FRIEND_WALK=false) puts every
/// phone back on the old path: the plain first run, the friend's profile not
/// opened (the connect itself still happens).
@MainActor
final class FriendWelcomeWalk {
    static let shared = FriendWelcomeWalk()
    private init() {}

    static var isEnabled: Bool { ClientConfigService.shared.config.onboarding?.friendWalk ?? true }

    private var running = false

    func start(_ friend: ClipFriendWelcome) {
        guard !running,
              let scene = UIApplication.shared.connectedScenes.first(where: { $0 is UIWindowScene }) as? UIWindowScene,
              let delegate = scene.delegate as? SceneDelegate,
              let tabBar = delegate.window?.rootViewController as? CirclesTabBarController else { return }
        running = true
        let firstSession = delegate.firstSession
        let isFirstRun = firstSession.clipWalkPending
        let carryOn = { [weak self] in
            self?.running = false
            UserDefaults.standard.removeObject(forKey: ClipFriendWelcome.handledConnectKey)
            (tabBar.selectedViewController as? UINavigationController)?.popToRootViewController(animated: true)
            guard isFirstRun else { return }
            // The account safety ask waited for this walk (ownsAccountSafetyAsk)
            let go = { firstSession.startFirstSessionWithoutStore() }
            if let email = AccountSafetyPrompt.stashedEmail {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    AccountSafetyPrompt.present(email: email, from: tabBar) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: go) }
                }
            } else {
                go()
            }
        }
        waitUntilNothingPresented(over: tabBar) {
            UserService.shared.fetchUserProfile(userId: friend.userId) { result in
                DispatchQueue.main.async {
                    guard case .success(let user) = result,
                          let nav = tabBar.selectedViewController as? UINavigationController else { return carryOn() }
                    let profile = ProfileViewController(user: user)
                    nav.pushViewController(profile, animated: true)
                    // A moment on the page (its circles load), then the guide
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [weak profile] in
                        guard let profile, profile.view.window != nil else { return carryOn() }
                        profile.runFriendWelcomeGuide(friendName: friend.shortName, connected: friend.connected,
                                                      isFirstRun: isFirstRun, then: carryOn)
                    }
                }
            }
        }
    }

    private func waitUntilNothingPresented(over host: UIViewController, attempt: Int = 0, then: @escaping () -> Void) {
        guard host.presentedViewController != nil, attempt < 120 else { then(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.waitUntilNothingPresented(over: host, attempt: attempt + 1, then: then)
        }
    }
}

// MARK: - The guide on the friend's profile

extension ProfileViewController {
    /// Who they are, their circles, their places on the map; then `then`
    /// (the first run). Skip, and a guide that can't show, also carry on.
    func runFriendWelcomeGuide(friendName: String, connected: Bool, isFirstRun: Bool, then: @escaping () -> Void) {
        let copy = FriendWelcomeGuideCopy.stops(friendName: friendName, connected: connected)
        let visible = { (view: UIView) -> UIView? in view.isHidden || view.window == nil || view.bounds.height < 1 ? nil : view }
        let scrollTo = { [weak self] (view: UIView) in
            guard let self else { return }
            let rect = view.convert(view.bounds, to: self.scrollView).insetBy(dx: 0, dy: -100)
            self.scrollView.scrollRectToVisible(rect, animated: false)
        }
        let stops = [
            ScreenGuide.Stop(copy: copy[0], target: { [weak self] in self.flatMap { visible($0.profileImageView) } },
                             prepare: { [weak self] in
                                 guard let self else { return }
                                 self.scrollView.setContentOffset(CGPoint(x: 0, y: -self.scrollView.adjustedContentInset.top), animated: false)
                             }),
            ScreenGuide.Stop(copy: copy[1], target: { [weak self] in self.flatMap { visible($0.circlesCollectionView) } },
                             prepare: { [weak self] in if let self { scrollTo(self.circlesHeaderView) } }),
            // The map itself, not just the switch to it (Wes, 2026-12-05)
            ScreenGuide.Stop(copy: copy[2], target: { [weak self] in self.flatMap { visible($0.mapContainerView) ?? visible($0.mapToggleButton) } },
                             prepare: { [weak self] in
                                 guard let self else { return }
                                 self.setViewMode(.map)
                                 scrollTo(self.mapToggleButton)
                             })
        ]
        var finished = false
        let carryOn = {
            guard !finished else { return }
            finished = true
            then()
        }
        ScreenGuide.run(stops, finish: FriendWelcomeGuideCopy.finish(friendName: friendName, isFirstRun: isFirstRun), in: self,
                        skipTitle: "Skip", onBack: carryOn, onSkip: carryOn, onAbandon: carryOn)
    }
}
