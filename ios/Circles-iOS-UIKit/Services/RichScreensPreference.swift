import Foundation

/// Every list screen's look (Wes, 2026-12-08: "we want to have a rule that
/// all screen views are pretty and rich"): the brand wash, a big header and
/// rows as cards, or the plain lists. Same two switches as the other look
/// changes, both on by default: the server's `screens.rich` (off = every
/// phone goes back on next launch, no release) AND this phone's own toggle
/// under Settings → Data. The shared pieces in Views/Rich read it, so one
/// switch covers every screen built from them.
enum RichScreensPreference {
    static let deviceKey = "screens.rich"

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: deviceKey) }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.screens?.rich ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Colorful screens"
    static let rowDetail = "Lists of people, places and settings on a color wash, as cards. Off brings back the plain lists (reopen a screen to see it)"
}
