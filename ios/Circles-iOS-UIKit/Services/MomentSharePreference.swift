import Foundation

/// How sharing a Moment looks (Wes, 2026-12-14: "make it obvious", "just photo
/// or video for the buttons with social media link being a different entry
/// point"). On: a labeled "Share a Moment" button on the Moments tab, a Photo /
/// Video screen with the social link as its own smaller way in, and tagging
/// friends shown up front on the place step. Off: the camera icon and the old
/// four cards. Same two switches as the other look changes, both on by
/// default: the server's `momentShare.simple` (off = every phone goes back on
/// next launch, no release) AND this phone's own toggle under Settings → Data.
enum MomentSharePreference {
    static let deviceKey = "momentShare.simple"
    static let changed = Notification.Name.momentSharePreferenceChanged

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
        ClientConfigService.shared.config.momentShare?.simple ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Simple Moment sharing"
    static let rowDetail = "A \"Share a Moment\" button, Photo or Video to start, and tag friends up front"
}
