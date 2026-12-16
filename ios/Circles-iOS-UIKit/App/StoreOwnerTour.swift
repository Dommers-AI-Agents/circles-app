import UIKit
import SafariServices

/// The store owner tour (Wes, 2026-12-12): a store setup code (QR or NFC)
/// made a store theirs, in the App Clip or here. The app welcomes the owner by
/// name on an outline of the tour (StoreOwnerTourViewController, on the Me
/// tab over Manage Store's stack); each chapter opens Manage Store and points
/// at its rows (VenueManageViewController.runOwnerTourChapter), then comes
/// back to the outline with that chapter ticked and the next one ready. Their
/// website opens in a sheet over wherever they are, so they never lose their
/// place. The way back: Manage Store → Owner tour (it leads the screen until
/// every chapter is done).
///
/// A store owner is a customer too: the last chapter is Home, and a brand-new
/// account's own first run (name, a favorite place, people, permissions,
/// Home's tour) waits until they leave the outline, then starts.
///
/// Switches: `onboarding.ownerTour` (STORE_OWNER_TOUR=false) and Settings →
/// Data → Store owner tour; either off = the old four bubbles on Manage Store.
@MainActor
final class StoreOwnerTour: NSObject, SFSafariViewControllerDelegate {
    static let shared = StoreOwnerTour()
    private override init() {}

    nonisolated static var isEnabled: Bool { StoreOwnerTourPreference.isOn }

    /// A new account's first run waits for this tour (holdForClipWalk)
    private var firstRunWaiting = false
    private var safariClosed: (() -> Void)?
    private var starting = false
    /// A chapter's screen (or Home, for the last one) is up: the outline
    /// going off screen then isn't them leaving it
    private(set) var isRunningChapter = false

    private var sceneDelegate: SceneDelegate? {
        UIApplication.shared.connectedScenes.compactMap { $0.delegate as? SceneDelegate }.first
    }

    private var tabBar: CirclesTabBarController? {
        sceneDelegate?.window?.rootViewController as? CirclesTabBarController
    }

    // MARK: - Starting

    /// The store is theirs (the clip's hand-off, or a code redeemed in the
    /// app): the welcome and the outline. The claim's approval can take a
    /// moment to show the store in their list, so it asks a few times.
    func start(venueId: String, storeName: String, ownerFirstName: String?, websiteUrl: String?,
               goals: [String]? = nil, attempt: Int = 0) {
        guard attempt > 0 || !starting else { return }
        starting = true
        if attempt == 0, sceneDelegate?.firstSession.clipWalkPending == true { firstRunWaiting = true }
        RewardsService.shared.getMyVenues { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if let venue = (try? result.get())?.first(where: { $0.venueId == venueId }) {
                    self.starting = false
                    // A claim's push knows only the store: its name, and the owner's own first name
                    let first = ownerFirstName ?? AuthService.shared.currentUser?.displayName
                        .split(separator: " ").first.map(String.init)
                    self.showWelcome(venue: venue, storeName: storeName.isEmpty ? venue.venueName : storeName, ownerFirstName: first,
                                     websiteUrl: websiteUrl ?? venue.websiteUrl, goals: goals ?? venue.ownerGoals)
                } else if attempt < 6 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                        self.start(venueId: venueId, storeName: storeName, ownerFirstName: ownerFirstName,
                                   websiteUrl: websiteUrl, goals: goals, attempt: attempt + 1)
                    }
                } else {
                    self.starting = false
                    if let host = self.topViewController() {
                        AlertPresenter.showInfo(title: "Almost there",
                                                message: "\(storeName.isEmpty ? "Your store" : storeName) is being set up. Find it on your Me tab under your store icon in a minute; the owner tour is there too.",
                                                from: host)
                    }
                    self.startFirstRunIfWaiting()
                }
            }
        }
    }

    private func showWelcome(venue: AdminVenue, storeName: String, ownerFirstName: String?, websiteUrl: String?, goals: [String]?) {
        guard let tabs = tabBar else { return }
        waitUntilNothingPresented(over: tabs) { [weak self] in
            guard let self else { return }
            StoreOwnerTourStore.load(venueId: venue.venueId, storeName: storeName) { progress in
                var progress = progress
                if progress.ownerFirstName == nil { progress.ownerFirstName = ownerFirstName }
                if let goals, !goals.isEmpty { progress.goals = goals }
                let firstVisit = !progress.welcomed
                progress.welcomed = true
                StoreOwnerTourStore.save(progress)
                tabs.selectedIndex = 3
                guard let nav = tabs.selectedViewController as? UINavigationController else { return }
                nav.popToRootViewController(animated: false)
                let outline = StoreOwnerTourViewController(venue: venue, progress: progress, websiteUrl: websiteUrl, firstVisit: firstVisit)
                nav.pushViewController(outline, animated: true)
                AnalyticsService.shared.logEvent("store_owner_tour_opened", parameters: ["first": firstVisit ? "1" : "0"])
            }
        }
    }

    /// Manage Store → Owner tour: the outline for that store
    func openOutline(venue: AdminVenue, from host: UIViewController) {
        StoreOwnerTourStore.load(venueId: venue.venueId, storeName: venue.venueName) { progress in
            var progress = progress
            progress.welcomed = true
            if (progress.goals ?? []).isEmpty, let goals = venue.ownerGoals, !goals.isEmpty { progress.goals = goals }
            StoreOwnerTourStore.save(progress)
            let outline = StoreOwnerTourViewController(venue: venue, progress: progress, websiteUrl: venue.websiteUrl, firstVisit: false)
            host.navigationController?.pushViewController(outline, animated: true)
        }
    }

    // MARK: - Chapters

    /// Opens the chapter's screen and walks it; `ended(finished)` is back on the outline
    func run(_ chapter: StoreOwnerChapter, from outline: StoreOwnerTourViewController) {
        // (A chapter left by switching tabs never said it ended: a new one starts fresh)
        isRunningChapter = true
        AnalyticsService.shared.logEvent("store_owner_tour_chapter", parameters: ["chapter": chapter.rawValue])
        if chapter == .customerSide {
            runCustomerSide(from: outline)
            return
        }
        guard let nav = outline.navigationController else { isRunningChapter = false; return }
        let manage = VenueManageViewController(venue: outline.venue)
        nav.pushViewController(manage, animated: true)
        // A beat for the screen and its rows to load
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { [weak self, weak manage, weak outline] in
            guard let self else { return }
            guard let manage, let outline else { self.isRunningChapter = false; return }
            let back = { [weak self, weak outline] (finished: Bool) in
                self?.isRunningChapter = false
                guard let outline else { return }
                outline.navigationController?.popToViewController(outline, animated: true)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { outline.chapterEnded(chapter, finished: finished) }
            }
            manage.runOwnerTourChapter(chapter, hasWebsite: outline.websiteUrl != nil,
                                       onNextStep: { [weak self, weak manage, weak outline] in
                                           if chapter == .business {
                                               // The close: ticked, then the plan screen over the outline
                                               // (Back on it lands on the outline)
                                               back(true)
                                               DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { outline?.openBusinessPlan() }
                                               return
                                           }
                                           guard let self, let manage, let url = outline?.websiteUrl.flatMap(URL.init(string:)) else { return back(true) }
                                           self.openWebsite(url, from: manage) { back(true) }
                                       },
                                       then: back)
        }
    }

    /// "FavCircles for you, too": Home, pointing at Add Place and the Me tab
    private func runCustomerSide(from outline: StoreOwnerTourViewController) {
        guard let tabs = tabBar,
              let homeNav = tabs.viewControllers?.first as? UINavigationController,
              let home = homeNav.viewControllers.first as? CirclesHomeViewController else { isRunningChapter = false; return }
        tabs.selectedIndex = 0
        homeNav.popToRootViewController(animated: false)
        let copy = StoreOwnerTourCopy.stops(.customerSide, storeName: outline.venue.venueName)
        let meTab = { [weak tabs] () -> UIView? in
            guard let tabs else { return nil }
            let buttons = tabs.tabBar.subviews
                .filter { String(describing: type(of: $0)).contains("TabBarButton") }
                .sorted { $0.frame.minX < $1.frame.minX }
            return buttons.indices.contains(3) ? buttons[3] : nil
        }
        let stops = [
            ScreenGuide.Stop(copy: ScreenGuideCopy.Stop(title: copy[0].title, message: copy[0].message),
                             target: { [weak home] in home?.quickAddPlaceButton }),
            ScreenGuide.Stop(copy: ScreenGuideCopy.Stop(title: copy[1].title, message: copy[1].message),
                             target: meTab, arrow: .bottom)
        ]
        var ended = false
        let back = { [weak self, weak tabs, weak outline] (finished: Bool) in
            guard !ended else { return }
            ended = true
            self?.isRunningChapter = false
            tabs?.selectedIndex = 3
            guard let outline else { return }
            outline.navigationController?.popToViewController(outline, animated: false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { outline.chapterEnded(.customerSide, finished: finished) }
        }
        OnboardingManager.shared.endScanGuide()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            ScreenGuide.run(stops, finish: StoreOwnerTourCopy.finish(.customerSide, hasWebsite: false), in: home,
                            skipTitle: "Outline",
                            onBack: { back(true) }, onSkip: { back(false) }, onAbandon: { back(false) })
        }
    }

    // MARK: - The website, over wherever they are

    /// A sheet: closing it leaves them exactly where they were
    func openWebsite(_ url: URL, from host: UIViewController, closed: (() -> Void)? = nil) {
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = Constants.Colors.primary
        safari.delegate = self
        safariClosed = closed
        AnalyticsService.shared.logEvent("store_owner_tour_website")
        host.present(safari, animated: true)
    }

    nonisolated func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        Task { @MainActor in
            let closed = self.safariClosed
            self.safariClosed = nil
            // After the sheet is gone (a bubble never shows under a sheet)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { closed?() }
        }
    }

    // MARK: - Leaving the outline

    /// They're done with the outline for now (or finished it): a new
    /// account's own first run, which waited, starts now
    func leftOutline() {
        startFirstRunIfWaiting()
    }

    private func startFirstRunIfWaiting() {
        guard firstRunWaiting, let delegate = sceneDelegate else { return }
        firstRunWaiting = false
        let firstSession = delegate.firstSession
        // Their own first run starts on Home, like everyone's
        if let tabs = tabBar, tabs.selectedIndex != 0 {
            tabs.selectedIndex = 0
            (tabs.viewControllers?.first as? UINavigationController)?.popToRootViewController(animated: false)
        }
        let go = { firstSession.startFirstSessionWithoutStore() }
        if let email = AccountSafetyPrompt.stashedEmail, let tabs = tabBar {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                AccountSafetyPrompt.present(email: email, from: tabs) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: go) }
            }
        } else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: go)
        }
    }

    // MARK: - Helpers

    private func topViewController() -> UIViewController? {
        var top: UIViewController? = tabBar
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    private func waitUntilNothingPresented(over host: UIViewController, attempt: Int = 0, then: @escaping () -> Void) {
        guard host.presentedViewController != nil, attempt < 120 else { then(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.waitUntilNothingPresented(over: host, attempt: attempt + 1, then: then)
        }
    }
}
