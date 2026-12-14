import Foundation

/// Whether a store's team sees "Your store" on Home (Wes, 2026-12-14). Same
/// two switches as the other look changes, both on by default: the server's
/// `placePage.homeStoreCard` (HOME_STORE_CARD=false = every phone, no
/// release) AND this phone's toggle under Settings → Data.
enum HomeStoreCardPreference {
    static let deviceKey = "home.storeCard"

    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: deviceKey)
            NotificationCenter.default.post(name: OwnedStoreCache.changed, object: nil)
        }
    }

    static var onServer: Bool { ClientConfigService.shared.config.placePage?.homeStoreCard ?? true }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Your store on Home"
    static let rowDetail = "Store owners and managers see their store's card on Home, one tap from Manage Store"
}
