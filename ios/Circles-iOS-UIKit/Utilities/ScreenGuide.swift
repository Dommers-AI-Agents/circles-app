import UIKit

/// Bubbles on a screen the home tour's "Show me" opened: what it is, then a
/// next step, so nobody lands on a new screen with nothing to go on (Wes,
/// 2026-11-07). Runs only when the tour sent them (OnboardingManager
/// takeGuide), so opening the screen normally shows nothing. Done ends the
/// tour; "Back to the tour" returns to Home, where it carries on.
enum ScreenGuide {
    struct Stop {
        let copy: ScreenGuideCopy.Stop
        let target: () -> UIView?
        var arrow: BubbleView.ArrowDirection = .top
        /// Runs before the bubble (switch a tab, scroll)
        var prepare: (() -> Void)? = nil
    }

    /// The on-screen view of a bar button (its custom view, or the bar's own button)
    static func view(of item: UIBarButtonItem?) -> UIView? {
        guard let item else { return nil }
        if let custom = item.customView { return custom }
        return item.value(forKey: "view") as? UIView
    }

    /// A tab's own walk (Profile, My Network, Messages): every stop points at
    /// something on the page, Skip on each bubble ends the tour, the last one
    /// goes back to Home's tour (Wes, 2026-12-09)
    static func runTabWalk(_ kind: ScreenGuideKind, in host: UIViewController,
                           targets: [(target: () -> UIView?, arrow: BubbleView.ArrowDirection, prepare: (() -> Void)?)]) {
        let copy = ScreenGuideCopy.stops(kind)
        let stops = zip(copy, targets).map { Stop(copy: $0, target: $1.target, arrow: $1.arrow, prepare: $1.prepare) }
        run(stops, finish: ScreenGuideCopy.finish(kind), in: host, skipTitle: "Skip",
            onNext: { addPlace(from: host) },
            onBack: { [weak host] in
                guard let host else { return }
                backToTour(from: host)
            })
    }

    /// "Back to the tour": Home, where the paused tour carries on
    static func backToTour(from host: UIViewController) {
        let go = {
            guard let tabs = host.view.window?.rootViewController as? UITabBarController ?? (UIApplication.shared.connectedScenes
                .compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow }?.rootViewController }.first as? UITabBarController),
                  let nav = tabs.viewControllers?.first as? UINavigationController else { return }
            tabs.selectedIndex = 0
            nav.popToRootViewController(animated: true)
            (nav.viewControllers.first as? CirclesHomeViewController)?.resumeHomeTourIfPaused()
        }
        if host.navigationController?.presentingViewController != nil || host.presentingViewController != nil {
            host.dismiss(animated: true, completion: go)
        } else {
            go()
        }
    }

    /// "Add a place you love" from a guide
    static func addPlace(from host: UIViewController) {
        let go = { OnboardingManager.shared.startAddPlaceFromGuide() }
        if host.navigationController?.presentingViewController != nil || host.presentingViewController != nil {
            host.dismiss(animated: true, completion: go)
        } else {
            go()
        }
    }

    /// The one-bubble screens: what it is, then "Add a place you love" or back
    static func runSimple(_ kind: ScreenGuideKind, in host: UIViewController, target: (() -> UIView?)? = nil,
                          arrow: BubbleView.ArrowDirection = .top) {
        let stops = ScreenGuideCopy.stops(kind).map { Stop(copy: $0, target: target ?? { nil }, arrow: arrow) }
        run(stops, finish: ScreenGuideCopy.finish(kind), in: host,
            onNext: { addPlace(from: host) },
            onBack: { [weak host] in
                guard let host else { return }
                // Got it on Add Place: stay and add the place
                if kind == .addPlace { return }
                backToTour(from: host)
            })
    }

    /// `skipTitle` is the way out on every bubble ("Done" by default; a guide
    /// nobody asked for, like a suggested place's, says "Skip").
    static func run(_ stops: [Stop], finish: ScreenGuideCopy.Finish, in host: UIViewController,
                    skipTitle: String = "Done",
                    onNext: (() -> Void)? = nil, onBack: @escaping () -> Void,
                    onSkip: (() -> Void)? = nil, onAbandon: (() -> Void)? = nil) {
        // A guide someone scanned a QR for has no tour to return to: its
        // last button just ends it (Scan Actions, 2026-11-11)
        let manager = OnboardingManager.shared
        if manager.isScanGuide {
            let done = ScreenGuideCopy.Finish(title: nil, message: nil, next: nil, back: finish.title == nil && finish.next == nil ? finish.back : "Done")
            show(index: 0, stops: stops, finish: done, host: host, skipTitle: skipTitle, onNext: nil,
                 onBack: { manager.endScanGuide() }, attempt: 0)
            return
        }
        show(index: 0, stops: stops, finish: finish, host: host, skipTitle: skipTitle, onNext: onNext, onBack: onBack, onSkip: onSkip,
             onAbandon: onAbandon, attempt: 0)
    }

    private static func show(index: Int, stops: [Stop], finish: ScreenGuideCopy.Finish, host: UIViewController,
                             skipTitle: String = "Done", onNext: (() -> Void)?, onBack: @escaping () -> Void,
                             onSkip: (() -> Void)? = nil, onAbandon: (() -> Void)? = nil, attempt: Int) {
        // Can't show (the screen went away, or something stayed on top for a
        // minute): `onAbandon` lets a guide that's part of a longer walk carry
        // on, instead of the walk stopping silently (Wes, 2026-11-28: confetti
        // on the store's page, "then nothing")
        // Never under a sheet or alert (stray taps would hit its buttons)
        guard host.viewIfLoaded?.window != nil else { onAbandon?(); return }
        if host.presentedViewController != nil {
            if attempt < 60 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    show(index: index, stops: stops, finish: finish, host: host, skipTitle: skipTitle, onNext: onNext, onBack: onBack, onSkip: onSkip,
                         onAbandon: onAbandon, attempt: attempt + 1)
                }
            } else {
                onAbandon?()
            }
            return
        }
        let hasCard = finish.title != nil
        let total = stops.count + (hasCard ? 1 : 0)
        let isLast = index == total - 1
        let stop: Stop? = index < stops.count ? stops[index] : nil
        stop?.prepare?()
        // A beat for layout (a just-switched tab, a just-pushed screen)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            guard host.viewIfLoaded?.window != nil else { onAbandon?(); return }
            let manager = OnboardingManager.shared
            manager.dismissCurrentBubble()
            let bubble = BubbleView()
            let title = stop?.copy.title ?? finish.title ?? ""
            let message = stop?.copy.message ?? finish.message ?? ""
            bubble.configureTour(title: title, description: message, arrowDirection: stop?.arrow ?? .bottom,
                                 stepText: total > 1 ? "\(index + 1) of \(total)" : nil,
                                 canGoBack: index > 0,
                                 learnMore: isLast && finish.next != nil, video: false,
                                 skipTitle: skipTitle, nextTitle: isLast ? finish.back : "Next",
                                 learnMoreTitle: isLast ? finish.next : nil)
            bubble.onNext = {
                manager.dismissCurrentBubble()
                if isLast { onBack() } else {
                    show(index: index + 1, stops: stops, finish: finish, host: host, skipTitle: skipTitle, onNext: onNext, onBack: onBack, onSkip: onSkip,
                         onAbandon: onAbandon, attempt: 0)
                }
            }
            bubble.onBack = {
                manager.dismissCurrentBubble()
                show(index: index - 1, stops: stops, finish: finish, host: host, skipTitle: skipTitle, onNext: onNext, onBack: onBack, onSkip: onSkip,
                 onAbandon: onAbandon, attempt: 0)
            }
            bubble.onLearnMore = {
                manager.dismissCurrentBubble()
                onNext?()
            }
            bubble.onSkip = {
                manager.dismissCurrentBubble()
                // A guide with its own way out (the store tour carries on into the first run)
                if let onSkip { onSkip(); return }
                if manager.isScanGuide { manager.endScanGuide() } else { manager.completeOnboarding() }
            }
            host.view.addSubview(bubble)
            bubble.pointTo(stop?.target(), in: host.view)
            bubble.show()
            manager.currentBubbleView = bubble
        }
    }
}
