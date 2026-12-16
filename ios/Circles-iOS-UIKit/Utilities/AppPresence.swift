import UIKit

/// The one answer to "is the app on screen?" for the live stream and the
/// polls (`AppPresenceState` holds the rule). Posts `.appCameOnScreen` once
/// per arrival and `.appLeftScreen` once per leaving; listen to those, not
/// to UIApplication's own notifications, which fire several times per
/// return. Main thread only.
final class AppPresence {
    static let shared = AppPresence()

    private var state = AppPresenceState()

    var isOnScreen: Bool { state.isOnScreen }

    private init() {
        let center = NotificationCenter.default
        let forward: (Notification) -> Void = { [weak self] _ in
            guard let self, self.state.cameForward() else { return }
            center.post(name: .appCameOnScreen, object: nil)
        }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main, using: forward)
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main, using: forward)
        center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main, using: forward)
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.state.wentToBackground() else { return }
            center.post(name: .appLeftScreen, object: nil)
        }
    }

    /// Call early in launch, before anything that asks
    func start() {}
}
