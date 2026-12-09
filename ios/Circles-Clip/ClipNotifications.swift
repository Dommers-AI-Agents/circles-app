import UIKit
import UserNotifications

// App Clips may post notifications for 8 hours after a launch without asking
// (NSAppClipRequestEphemeralUserNotification). The clip hands its device token
// to the server, which sends at most one reminder in that window, and only if
// they haven't installed the app (controllers/clipController, clip-reminders).
// Every way into the clip registers (Wes, 2026-12-09): a store scan or the
// Join code (ClipSuccessViewController), a friend's card (code CONNECT) and a
// Scan Action (its /q code). The push names what's waiting for them.
@MainActor
final class ClipNotifications {
    static let shared = ClipNotifications()
    private var pending: (bearer: String, code: String?)?

    func register(session: ClipSession, code: String?) {
        pending = (session.token, code)
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            // .ephemeral: granted for the clip's 8 hours; never prompt
            guard settings.authorizationStatus == .ephemeral || settings.authorizationStatus == .authorized else { return }
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    /// For something they asked to be told about (a spot in a store's line):
    /// make sure this phone can be notified, asking when iOS hasn't already
    /// granted the clip its 8 hours. A clip opened from TestFlight never
    /// handed over a token (2026-12-01), so "Your table is ready" had nowhere
    /// to go. Returns whether a notification can reach this clip.
    func ensureCanNotify() async -> Bool {
        let center = UNUserNotificationCenter.current()
        var status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            status = await center.notificationSettings().authorizationStatus
        }
        guard status == .ephemeral || status == .authorized || status == .provisional else { return false }
        UIApplication.shared.registerForRemoteNotifications()
        return true
    }

    func didRegister(deviceToken: Data) {
        guard let pending else { return }
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task {
            try? await ClipAPIClient.shared.registerDevice(token: token, code: pending.code, bearer: pending.bearer)
        }
    }
}
