import Foundation

/// Whether a saved store's code opens the "Welcome back" card with next steps
/// (Wes, 2026-12-18; Logic/WelcomeBackPlan) or the earlier plain alert. Same
/// two switches as the other look changes, both on by default: the server's
/// `placePage.welcomeBackCard` (STORE_WELCOME_BACK_CARD=false = every phone
/// goes back at next launch, no release) AND this phone's own toggle under
/// Settings → Data.
enum WelcomeBackCardPreference {
    static let deviceKey = "store.welcomeBackCard"

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set { AccountSwitches.set(deviceKey, newValue) }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.placePage?.welcomeBackCard ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Welcome back card"
    static let rowDetail = "Scanning a store you already saved shows a card with what to do next"
}
