import Testing
import UIKit
@testable import Circles_iOS

@MainActor
/// The home tour (2026-12-16): tapping what a bubble points at is "Show me",
/// and Add Place explains itself when the tour sent them (Wes tapped the
/// Add Place button the first bubble pointed to and got no guide).
@Suite(.serialized)
struct TourTargetTapTests {
    func window() -> UIWindow {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let w = scene.map { UIWindow(windowScene: $0) } ?? UIWindow()
        w.frame = CGRect(x: 0, y: 0, width: 440, height: 956)
        w.overrideUserInterfaceStyle = .dark
        return w
    }
    func find(_ v: UIView) -> BubbleView? { if let b = v as? BubbleView { return b }; for s in v.subviews.reversed() { if let b = find(s) { return b } }; return nil }
    func labels(_ v: UIView) -> [String] { (v as? UILabel).flatMap { $0.text }.map { [$0] } ?? [] + v.subviews.flatMap(labels) }

    @Test func tappingTheTargetIsShowMe() async {
        let manager = OnboardingManager.shared
        let savedShow = manager.shouldShowTutorial
        manager.shouldShowTutorial = true
        manager.uncompleteStep(.addPlaces)
        let w = window()
        let host = UIViewController()
        let button = UIButton(type: .system)
        button.setTitle("Add Place", for: .normal)
        button.frame = CGRect(x: 40, y: 300, width: 160, height: 44)
        host.view.addSubview(button)
        var shownMe = 0
        var ownTap = 0
        button.addAction(UIAction { _ in ownTap += 1 }, for: .touchUpInside)
        w.rootViewController = host
        w.makeKeyAndVisible()
        manager.showTutorialStep(.addPlaces, targetView: button, in: host, arrowDirection: .top, onLearnMore: { shownMe += 1 })
        try? await Task.sleep(nanoseconds: 400_000_000)
        host.view.layoutIfNeeded()
        // The topmost control over the button's middle is the catcher
        let point = button.convert(CGPoint(x: 80, y: 22), to: host.view)
        let hit = host.view.hitTest(point, with: nil)
        #expect(hit !== button)
        (hit as? UIControl)?.sendActions(for: .touchUpInside)
        #expect(shownMe == 1)
        #expect(ownTap == 0)
        #expect(manager.isTourPaused)
        #expect(manager.hasCompletedStep(.addPlaces))
        try? await Task.sleep(nanoseconds: 600_000_000)
        // Catcher gone: the button is itself again
        #expect(host.view.hitTest(point, with: nil) === button)
        manager.isTourPaused = false
        manager.uncompleteStep(.addPlaces)
        manager.shouldShowTutorial = savedShow
    }

    @Test func addPlaceExplainsItselfWhenTheTourSentThem() async {
        let manager = OnboardingManager.shared
        let savedShow = manager.shouldShowTutorial
        manager.shouldShowTutorial = true
        manager.pendingGuide = .addPlace
        let w = window()
        let addPlace = AddPlaceViewController(circleId: "c1", circles: [])
        w.rootViewController = UINavigationController(rootViewController: addPlace)
        w.makeKeyAndVisible()
        try? await Task.sleep(nanoseconds: 2_500_000_000)
        let bubble = find(w)
        let text = bubble.map(labels) ?? []
        #expect(bubble != nil)
        #expect(text.contains("Add a place you love"))
        manager.dismissCurrentBubble()
        manager.pendingGuide = nil
        manager.shouldShowTutorial = savedShow
    }
}
