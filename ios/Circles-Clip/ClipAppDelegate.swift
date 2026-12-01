import UIKit
import UserNotifications

// App Clip entry point. The clip is deliberately tiny: UIKit + URLSession +
// AuthenticationServices + StoreKit + AppClip only — no Firebase, no Google, no Facebook.
// Shared app code is duplicated (trimmed), never cross-linked, to keep the
// bundle far under the 15MB App Clip budget.
@main
class ClipAppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    /// "Your table is ready" must show while the clip is still on screen:
    /// without this iOS drops a notification that arrives in the foreground
    /// (Wes, 2026-12-01: he was waiting on the clip's last screen).
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        NotificationCenter.default.post(name: .clipNotificationArrived, object: nil)
        completionHandler([.banner, .list, .sound])
    }

    /// Tapped: the screen it returns to shows where things stand now
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        NotificationCenter.default.post(name: .clipNotificationArrived, object: nil)
        completionHandler()
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = ClipSceneDelegate.self
        return configuration
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        ClipNotifications.shared.didRegister(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("📎 Clip notifications unavailable: \(error.localizedDescription)")
    }
}
