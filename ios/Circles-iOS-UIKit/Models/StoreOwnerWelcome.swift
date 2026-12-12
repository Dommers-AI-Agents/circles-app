import Foundation

/// A store setup code (QR or NFC) made the store theirs in the App Clip
/// (Wes, 2026-12-12). The app's first launch welcomes the owner by name and
/// opens the owner tour (StoreOwnerTour). Same JSON as the clip's
/// ClipHandoff.StoreOwner.
struct StoreOwnerWelcome: Codable, Equatable {
    let code: String
    let venueId: String
    let storeName: String
    let ownerFirstName: String?
    let websiteUrl: String?

    private static let stashKey = "clipStoreOwnerWelcome"

    /// Held until the tab bar is up (adoption runs before the login state is read)
    static func stash(_ welcome: StoreOwnerWelcome) {
        if let data = try? JSONEncoder().encode(welcome) {
            UserDefaults.standard.set(data, forKey: stashKey)
        }
    }

    static func takeStashed() -> StoreOwnerWelcome? {
        guard let data = UserDefaults.standard.data(forKey: stashKey) else { return nil }
        UserDefaults.standard.removeObject(forKey: stashKey)
        return try? JSONDecoder().decode(StoreOwnerWelcome.self, from: data)
    }

    static var hasStashed: Bool { UserDefaults.standard.data(forKey: stashKey) != nil }
}
