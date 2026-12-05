import UIKit

/// Keeps one request alive if the app goes to the background while it waits
/// (2026-12-05). Without it iOS suspends the app a few seconds after the
/// person switches away, the connection drops, and an answer the server
/// already worked for (a menu read, the circle advisor, an import) is lost.
/// iOS grants roughly 30 s more; `end()` must be called when the request
/// finishes, and is safe to call more than once and from any thread.
final class BackgroundRequestKeepAlive {
    private let lock = NSLock()
    private var taskId: UIBackgroundTaskIdentifier = .invalid

    init(name: String) {
        let id = UIApplication.shared.beginBackgroundTask(withName: "request.\(name)") { [weak self] in
            self?.end()
        }
        lock.lock()
        taskId = id
        lock.unlock()
    }

    func end() {
        lock.lock()
        let id = taskId
        taskId = .invalid
        lock.unlock()
        if id != .invalid {
            UIApplication.shared.endBackgroundTask(id)
        }
    }

    deinit { end() }
}
