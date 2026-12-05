import Foundation

/// Whether a place page shows the row of tiles under its photo (Order, Line,
/// Rewards, Check in; Wes, 2026-12-04) or the old check-in strip. Same two
/// switches as the other look changes, both on by default: the server's
/// `placePage.actionBar` (off = every phone goes back on next launch, no
/// release) AND this phone's own toggle under Settings → Data.
enum PlaceActionBarPreference {
    static let deviceKey = "placePage.actionBar"
    static let changed = Notification.Name("placeActionBarPreferenceChanged")

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: deviceKey)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.placePage?.actionBar ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Store buttons under the photo"
    static let rowDetail = "Order, the line, rewards and Check in as one row on a place's page"
}
