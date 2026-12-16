import Foundation
import UserNotifications
import UIKit

class NotificationService {
    static let shared = NotificationService()
    
    private var deviceToken: String?
    
    private init() {}
    
    // MARK: - Device Token Management
    
    func registerDeviceToken(_ token: String) {
        Logger.debug("🔔 ===== REGISTER DEVICE TOKEN =====")
        Logger.debug("🔔 Token length: \(token.count)")
        Logger.debug("🔔 Token preview: \(token.prefix(30))...")
        Logger.debug("🔔 User logged in: \(AuthService.shared.isLoggedIn)")
        
        self.deviceToken = token
        
        // Save to UserDefaults for persistence
        UserDefaults.standard.set(token, forKey: "FCMToken")
        UserDefaults.standard.synchronize()
        Logger.debug("🔔 Saved FCM token to UserDefaults")
        
        // Only send to backend if user is logged in
        guard AuthService.shared.isLoggedIn else {
            Logger.debug("🔔 User not logged in, storing device token for later registration")
            Logger.debug("🔔 Token will be sent when user logs in")
            return
        }
        
        Logger.debug("🔔 User is logged in, sending token to backend NOW")
        sendDeviceTokenToBackend(token)
    }
    
    /// Tells the server whether notifications are actually allowed. iOS hands
    /// out a push token even when they're off, so the token alone can't say;
    /// the server emails the important things (messages, followers, comments)
    /// to people a push can't reach. Sent on launch and on every return to
    /// the app, and only when it changed, since Settings can flip it anytime.
    func reportPushStatus() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status: String
            switch settings.authorizationStatus {
            case .authorized: status = "authorized"
            case .denied: status = "denied"
            case .provisional: status = "provisional"
            case .ephemeral: status = "ephemeral"
            case .notDetermined: status = "notDetermined"
            @unknown default: return
            }
            let key = "lastReportedPushStatus"
            if UserDefaults.standard.string(forKey: key) == status { return }
            APIService.shared.request(
                endpoint: "users/push-status",
                method: .put,
                body: ["status": status],
                requiresAuth: true
            ) { (result: Result<EmptyResponse, APIError>) in
                if case .success = result { UserDefaults.standard.set(status, forKey: key) }
            }
        }
    }

    /// The token (for this account) already registered this session, or on
    /// its way: launch sent the same one up to four times (2026-11-03)
    private var sentTokenKey: String?
    /// Failed registrations in a row (`RealtimePolicy.deviceTokenRetryDelay`)
    private var deviceTokenRetries = 0
    /// Whose icon count was last asked for, and when (`syncBadge(onReturn:)`)
    private var badgeSynced: (userId: String?, at: Date)?

    private func sendDeviceTokenToBackend(_ token: String) {
        let key = "\(AuthService.shared.getUserId() ?? "")|\(token)"
        guard key != sentTokenKey else { return }
        sentTokenKey = key
        Logger.debug("🔔 Sending device token to backend...")
        let body: [String: Any] = [
            "deviceToken": token,
            "platform": "ios",
            "replaceExisting": true  // Tell backend to replace all existing tokens
        ]
        
        APIService.shared.request(
            endpoint: "users/device-token",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                self.deviceTokenRetries = 0
                Logger.debug("🔔 ✅ Device token registered successfully with backend")
                Logger.debug("🔔 Old tokens have been automatically cleaned up")
            case .failure(let error):
                self.sentTokenKey = nil   // not registered: the retry (and later calls) may send it
                Logger.debug("🔔 ❌ Failed to register device token: \(error)")
                Logger.debug("🔔 Error details: \(error.localizedDescription)")
                
                // Retry a few times, further apart, then leave it to the next
                // launch. This used to retry every 5 seconds for as long as
                // the server kept failing (capacity audit, 2026-12-09).
                self.deviceTokenRetries += 1
                guard let delay = RealtimePolicy.deviceTokenRetryDelay(attempt: self.deviceTokenRetries) else {
                    Logger.debug("🔔 Device token registration: giving up until the next launch")
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                    Logger.debug("🔔 Retrying device token registration...")
                    self.sendDeviceTokenToBackend(token)
                }
            }
        }
    }
    
    func unregisterDeviceToken() {
        guard let token = deviceToken else { return }
        
        let body: [String: Any] = [
            "deviceToken": token
        ]
        
        APIService.shared.request(
            endpoint: "users/device-token",
            method: .delete,
            body: body,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                Logger.debug("🔔 Device token unregistered successfully")
            case .failure(let error):
                Logger.debug("🔔 Failed to unregister device token: \(error)")
            }
        }
    }
    
    // MARK: - Badge Management
    
    func updateApplicationBadge(count: Int) {
        Logger.debug("🔔 NotificationService: Setting application badge count to \(count)")
        DispatchQueue.main.async {
            UIApplication.shared.applicationIconBadgeNumber = count
        }
    }
    
    func clearBadge() {
        Logger.debug("🔔 NotificationService: Clearing application badge count")
        updateApplicationBadge(count: 0)
    }

    /// Ask the server what the badge should say, and say it.
    ///
    /// The count spans unread messages, unanswered connection requests and
    /// unread notifications, so the client can't work it out for itself — and
    /// guessing is what produced a badge that sat on the icon for hours with
    /// nothing behind it. Called on every foreground; failures are ignored
    /// rather than left to strand a stale number, since the next foreground
    /// will try again.
    ///
    /// `onReturn`: the call made each time the app becomes active, which is
    /// several times per return and on every quick app switch. That one asks
    /// at most once per `RefreshPacing.iconBadge`; a read (a chat opened,
    /// the bell's list) always asks.
    func syncBadge(onReturn: Bool = false) {
        let userId = AuthService.shared.getUserId()
        if onReturn {
            let last = badgeSynced.flatMap { $0.userId == userId ? $0.at : nil }
            guard RefreshPacing.due(last: last, every: RefreshPacing.iconBadge) else { return }
        }
        // Stamped when asked, not when answered: the activations of one
        // return arrive together. A failure clears it so the next one asks.
        badgeSynced = (userId, Date())
        APIService.shared.request(
            endpoint: "notifications/badge",
            method: .get,
            requiresAuth: true
        ) { [weak self] (result: Result<BadgeCountResponse, APIError>) in
            switch result {
            case .success(let response):
                self?.updateApplicationBadge(count: response.count)
            case .failure(let error):
                Logger.debug("🔔 Badge sync failed (will retry next foreground): \(error)")
                DispatchQueue.main.async { self?.badgeSynced = nil }
            }
        }
    }
    
    /// Something notifications are about was just opened (a chat, say): the
    /// server settles its bell rows, its banners leave Notification Center,
    /// and the icon count is re-read. `kind` is a key of the server's
    /// SETTLES table (services/notificationSeen.js); `userInfoKey` is the
    /// push payload field that names the same thing.
    func originSeen(kind: String, id: String, userInfoKey: String) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { delivered in
            let ids = delivered
                .filter { ($0.request.content.userInfo[userInfoKey] as? String) == id }
                .map(\.request.identifier)
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
        let path = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        APIService.shared.request(
            endpoint: "notifications/seen/\(kind)/\(path)",
            method: .post,
            body: [:],
            requiresAuth: true
        ) { [weak self] (_: Result<EmptyResponse, APIError>) in
            DispatchQueue.main.async {
                self?.syncBadge()
                NotificationCenter.default.post(name: .notificationOriginSeen, object: nil)
            }
        }
    }

    // MARK: - Notification Permissions
    
    func checkNotificationPermissions(completion: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            DispatchQueue.main.async {
                completion(settings.authorizationStatus == .authorized)
            }
        }
    }
    
    func requestNotificationPermissions(completion: @escaping (Bool) -> Void) {
        let authOptions: UNAuthorizationOptions = [.alert, .badge, .sound]
        UNUserNotificationCenter.current().requestAuthorization(
            options: authOptions,
            completionHandler: { granted, error in
                DispatchQueue.main.async {
                    if granted {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                    completion(granted)
                }
            }
        )
    }
    
    // MARK: - Local Notifications (for testing)
    
    func scheduleTestNotification() {
        let content = UNMutableNotificationContent()
        content.title = "Test Notification"
        content.body = "This is a test notification from Circles"
        content.badge = 1
        content.sound = .default
        
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)
        let request = UNNotificationRequest(identifier: "test", content: content, trigger: trigger)
        
        UNUserNotificationCenter.current().add(request) { error in
            if let error = error {
                Logger.debug("🔔 Error scheduling test notification: \(error)")
            } else {
                Logger.debug("🔔 Test notification scheduled")
            }
        }
    }
    
    // MARK: - Handle User Login/Logout
    
    func handleUserLogin() {
        // Send stored device token to backend if available
        if let token = deviceToken {
            sendDeviceTokenToBackend(token)
        } else if let fcmToken = UserDefaults.standard.string(forKey: "FCMToken") {
            // If no device token but FCM token exists, use that
            registerDeviceToken(fcmToken)
        }
    }
    
    func updatePushToken() {
        // Called when FCM token is refreshed
        if let fcmToken = UserDefaults.standard.string(forKey: "FCMToken") {
            registerDeviceToken(fcmToken)
        }
    }
    
    func handleUserLogout() {
        // Unregister device token from backend
        unregisterDeviceToken()

        // Location-triggered check-in banners are per account
        ProximityNotificationScheduler.shared.cancelAll()
        // So are the "Check in at <place>" rows on the app icon's long-press menu
        QuickCheckInShortcuts.clear()

        // Clear badge
        clearBadge()
    }
}

// MARK: - Notification Preferences

extension NotificationService {
    struct NotificationPreferences: Codable {
        var newMessages: Bool = true
        var newSuggestions: Bool = true
        var newPlaces: Bool = true
        var connectionRequests: Bool = true
        var circleInvites: Bool = true
        var dailyDigest: Bool = false
        var quietHoursEnabled: Bool = false
        var quietHoursStart: String = "22:00" // 10 PM
        var quietHoursEnd: String = "08:00"   // 8 AM
    }
    
    func updateNotificationPreferences(_ preferences: NotificationPreferences, completion: @escaping (Result<Void, Error>) -> Void) {
        let encoder = JSONEncoder()
        guard let data = try? encoder.encode(preferences),
              let prefsDict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            completion(.failure(APIError.invalidResponse))
            return
        }
        
        let body: [String: Any] = [
            "notificationPreferences": prefsDict
        ]
        
        APIService.shared.request(
            endpoint: "users/notification-preferences",
            method: .put,
            body: body,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    // MARK: - In-App Notifications
    
    func getNotifications(limit: Int = 50, offset: Int = 0, archived: Bool = false, completion: @escaping (Result<NotificationsResponse, Error>) -> Void) {
        Logger.debug("🚀 NotificationService: getNotifications called")
        Logger.debug("🚀 NotificationService: limit: \(limit), offset: \(offset), archived: \(archived)")
        
        let queryParams: [String: String] = [
            "limit": "\(limit)",
            "offset": "\(offset)",
            "archived": archived ? "true" : "false"
        ]
        
        Logger.debug("🚀 NotificationService: Making API request to 'notifications' endpoint")
        
        APIService.shared.request(
            endpoint: "notifications",
            method: .get,
            queryParams: queryParams,
            requiresAuth: true
        ) { (result: Result<NotificationsResponse, APIError>) in
            Logger.debug("📡 NotificationService: API callback received")
            
            switch result {
            case .success(let response):
                Logger.debug("✅ NotificationService: Successfully fetched notifications")
                Logger.debug("✅ NotificationService: Notification count: \(response.notifications.count)")
                completion(.success(response))
            case .failure(let error):
                Logger.debug("❌ NotificationService: Failed to fetch notifications: \(error)")
                Logger.debug("❌ NotificationService: Error type: \(type(of: error))")
                completion(.failure(error))
            }
        }
    }
    
    func markNotificationAsRead(notificationId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/\(notificationId)/read",
            method: .put,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func getUnreadNotificationCount(completion: @escaping (Result<Int, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/unread-count",
            method: .get,
            requiresAuth: true
        ) { (result: Result<NotificationUnreadCountResponse, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.unreadCount))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func markAllNotificationsAsRead(completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/read-all",
            method: .put,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func archiveAllNotifications(completion: @escaping (Result<String, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/archive-all",
            method: .put,
            requiresAuth: true
        ) { (result: Result<NotificationActionResponse, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.message))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func deleteNotification(notificationId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/\(notificationId)",
            method: .delete,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func clearArchivedNotifications(completion: @escaping (Result<String, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "notifications/archived",
            method: .delete,
            requiresAuth: true
        ) { (result: Result<NotificationActionResponse, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.message))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
}

// MARK: - Response Models

private struct NotificationUnreadCountResponse: Codable {
    let success: Bool
    let unreadCount: Int
}

private struct NotificationActionResponse: Codable {
    let success: Bool
    let message: String
}

/// `GET /notifications/badge`
private struct BadgeCountResponse: Codable {
    let success: Bool
    let count: Int
}
