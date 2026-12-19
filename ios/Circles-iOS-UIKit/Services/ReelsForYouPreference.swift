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
            AccountSwitches.set(deviceKey, newValue)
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

    /// Reels shared from Instagram, TikTok and YouTube (2026-12-19): the
    /// server's `reels.shared`. Missing = off; debug builds show them for testing.
    static var sharedOnServer: Bool {
        #if DEBUG
        return ClientConfigService.shared.config.reels?.shared ?? true
        #else
        return ClientConfigService.shared.config.reels?.shared ?? false
        #endif
    }

    // MARK: One bar for both views (Wes, 2026-12-17)

    /// "Rather than have different looking nav bars to swap between reels and
    /// my network activity, it would be ideal if it was intuitive that tapping
    /// that bar swapped you back and forth." Two switches like the bar itself:
    /// the server's `reels.switcher` and this phone's toggle. Off, the two
    /// earlier bars ("Reels for You" / "Back to Activity") are back.
    static let switcherDeviceKey = "reels.switcher"

    static var switcherOnThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: switcherDeviceKey) as? Bool ?? true }
        set {
            AccountSwitches.set(switcherDeviceKey, newValue)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    static var switcherOnServer: Bool {
        #if DEBUG
        return ClientConfigService.shared.config.reels?.switcher ?? true
        #else
        return ClientConfigService.shared.config.reels?.switcher ?? false
        #endif
    }

    static var usesSwitcher: Bool { switcherOnServer && switcherOnThisPhone }

    static let switcherRowTitle = "One bar for Activity and Reels"
    static let switcherRowDetail = "The same bar in Activity and in the reels; tap it to swap between them"

    // MARK: Which one Home opens on

    /// The account's choice (`homeFirst` in the reel settings), kept here so
    /// launch doesn't wait for the network. The account is the truth: this is
    /// rewritten whenever the settings load or save.
    static let homeFirstCacheKey = "reels.homeFirst"

    static var opensHomeOnReels: Bool {
        get { UserDefaults.standard.bool(forKey: homeFirstCacheKey) }
        set { UserDefaults.standard.set(newValue, forKey: homeFirstCacheKey) }
    }

    /// Home starts on the reels: their choice, and the reels are on at all.
    static var startsHomeOnReels: Bool { isOn && opensHomeOnReels }

    static let rowTitle = "Reels for You"
    static let rowDetail = "Short videos at the top of Activity, picked from your interests and places near you"
}
