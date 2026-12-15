import Foundation

/// Whether the Reels for You bar shows in Activity (Wes, 2026-12-15: "make it
/// easy to turn this off if the feedback is poor"). Two switches: the
/// server's `reels.forYou` (off = gone from every phone within the 30-minute
/// config refresh, no release) AND this phone's own toggle under
/// Settings → Data. Off, Activity is exactly what it was before.
enum ReelsForYouPreference {
    static let deviceKey = "reels.forYou"
    static let changed = Notification.Name.reelsForYouPreferenceChanged

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: deviceKey)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    /// The server's switch. Missing = off, so an older server never shows a
    /// bar with nothing behind it. Debug builds show it for testing.
    static var onServer: Bool {
        #if DEBUG
        return ClientConfigService.shared.config.reels?.forYou ?? true
        #else
        return ClientConfigService.shared.config.reels?.forYou ?? false
        #endif
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Reels for You"
    static let rowDetail = "Short videos at the top of Activity, picked from your interests and places near you"
}
