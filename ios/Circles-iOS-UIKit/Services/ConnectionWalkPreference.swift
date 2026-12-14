import Foundation

/// Whether an accepted connection request walks both people through the
/// other's profile (Wes, 2026-12-14; App/NewConnectionWalk). Same two
/// switches as the other big changes, both on by default: the server's
/// `onboarding.connectionWalk` (CONNECTION_WALK=false = every phone goes back
/// at next launch, no release) AND this phone's own toggle under Settings → Data.
enum ConnectionWalkPreference {
    static let deviceKey = "connection.walk"

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: deviceKey) }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.onboarding?.connectionWalk ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "New connection walk"
    static let rowDetail = "When a request is accepted, a short tour of your new connection's profile"
}
