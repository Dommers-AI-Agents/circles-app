import UIKit

/// Runs a new account's walk after the App Clip saved a store, one step at a
/// time (Logic/ClipStoreWalkPlan): the store's page (its guide runs on the
/// page) → the circle it was saved in → Home's map with its pin selected →
/// the usual first run and tutorial (Wes, 2026-11-28). Every step carries
/// on by itself when it can't show (a failed load, a screen that went away),
/// so the walk never just stops; `finish` runs exactly once.
@MainActor
final class ClipStoreWalk {
    private let plan: ClipStoreWalkPlan
    private let place: Place
    private let circleId: String?
    private weak var tabBar: CirclesTabBarController?
    private weak var nav: UINavigationController?
    private let finish: () -> Void
    private var started = Set<String>()
    private var finished = false

    init(plan: ClipStoreWalkPlan, place: Place, circleId: String?, tabBar: CirclesTabBarController,
         nav: UINavigationController, finish: @escaping () -> Void) {
        self.plan = plan
        self.place = place
        self.circleId = circleId
        self.tabBar = tabBar
        self.nav = nav
        self.finish = finish
    }

    /// The step after `step` (each runs once)
    func next(after step: ClipStoreWalkPlan.Step) {
        guard let upcoming = plan.step(after: step) else { return end() }
        guard started.insert("\(upcoming)").inserted else { return }
        switch upcoming {
        case .storePage: next(after: .storePage)
        case .savedCircle: showCircle()
        case .homeMap: showMap()
        case .firstRun: end()
        }
    }

    private func end() {
        guard !finished else { return }
        finished = true
        finish()
    }

    // MARK: - The circle it's in

    private func showCircle() {
        guard let circleId, let nav else { return next(after: .savedCircle) }
        CircleService.shared.fetchCircleById(id: circleId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                guard case .success(let circle) = result, let nav = self.nav else { return self.next(after: .savedCircle) }
                let detail = CircleDetailViewController(circle: circle)
                let goesToMap = self.plan.steps.contains(.homeMap)
                detail.mapPrompt = (title: goesToMap ? FirstFavoriteCopy.seeOnMapTitle(placeName: self.place.name) : "Continue",
                                    action: { [weak self] in self?.next(after: .savedCircle) })
                nav.pushViewController(detail, animated: true)
                self.watchLeaving(detail, step: .savedCircle)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak detail] in
                    guard let detail else { return }
                    // One bubble: what a circle is. Its Next and the "See … on
                    // your map" button at the bottom both go on to the map
                    ScreenGuide.run([], finish: StoreWelcomeGuideCopy.savedCircle(storeName: self.place.name, circleName: circle.name),
                                    in: detail, skipTitle: "Skip",
                                    onBack: { [weak self] in self?.next(after: .savedCircle) },
                                    onSkip: { [weak self] in self?.next(after: .savedCircle) },
                                    onAbandon: {})
                }
            }
        }
    }

    /// Back out of a step's screen instead of its button: the walk goes on
    private func watchLeaving(_ screen: UIViewController, step: ClipStoreWalkPlan.Step, checks: Int = 900) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self, weak screen] in
            guard let self, !self.finished, let next = self.plan.step(after: step), !self.started.contains("\(next)") else { return }
            guard let screen, screen.navigationController != nil, checks > 0 else {
                OnboardingManager.shared.dismissCurrentBubble()
                return self.next(after: step)
            }
            self.watchLeaving(screen, step: step, checks: checks - 1)
        }
    }

    // MARK: - Home's map, its pin selected

    private func showMap() {
        guard let tabBar, let coordinate = place.location?.clLocation?.coordinate else { return next(after: .homeMap) }
        OnboardingManager.shared.dismissCurrentBubble()
        tabBar.presentedViewController?.dismiss(animated: false)
        tabBar.selectedIndex = 0
        let homeNav = tabBar.viewControllers?.first as? UINavigationController
        homeNav?.popToRootViewController(animated: true)
        NotificationCenter.default.post(name: .focusHomeMap, object: nil, userInfo: [
            "latitude": coordinate.latitude, "longitude": coordinate.longitude,
            // Their save on the map carries its own id; the store's page had the venue's
            "placeIds": [place.id, place.globalPlaceId].compactMap { $0 }
        ])
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [weak self] in
            guard let self else { return }
            guard let home = homeNav?.viewControllers.first, home.view.window != nil else { return self.next(after: .homeMap) }
            ScreenGuide.run([], finish: StoreWelcomeGuideCopy.onYourMap(storeName: self.place.name), in: home, skipTitle: "Skip",
                            onBack: { [weak self] in self?.next(after: .homeMap) },
                            onSkip: { [weak self] in self?.next(after: .homeMap) },
                            onAbandon: { [weak self] in self?.next(after: .homeMap) })
        }
    }
}
