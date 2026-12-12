import Foundation

/// Whether a store setup code (QR or NFC) opens the owner's welcome and the
/// owner tour (Wes, 2026-12-12) or the old four bubbles on Manage Store. Same
/// two switches as the other big changes, both on by default: the server's
/// `onboarding.ownerTour` (STORE_OWNER_TOUR=false = every phone goes back at
/// next launch, no release) AND this phone's own toggle under Settings → Data.
enum StoreOwnerTourPreference {
    static let deviceKey = "storeOwner.tour"

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: deviceKey) }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.onboarding?.ownerTour ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Store owner tour"
    static let rowDetail = "A store setup code opens a welcome and a step-by-step tour of Manage Store"
}
