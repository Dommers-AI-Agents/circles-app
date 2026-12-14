import Foundation

/// The store this person runs (owner or manager), kept on the phone so Home's
/// "Your store" card and the app icon's "Manage <store>" show at once
/// (2026-12-14). Refreshed from rewards/my-venues whenever Home appears.
enum OwnedStoreCache {
    struct Store: Codable, Equatable {
        let venueId: String
        let name: String
        let newOrders: Int
        let saves: Int
        let visits: Int
        let followers: Int
    }

    static let changed = Notification.Name.ownedStoreChanged

    private static var key: String { "ownedStore_\(AuthService.shared.getUserId() ?? "unknown")" }

    static var current: Store? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(Store.self, from: data)
    }

    private static var refreshing = false

    /// Their stores from the server: the first real one (never the generic
    /// Join code, never an online-only brand with nothing to manage nearby
    /// first), orders waiting first
    static func refresh() {
        guard AuthService.shared.isLoggedIn, !refreshing else { return }
        refreshing = true
        RewardsService.shared.getMyVenues { result in
            DispatchQueue.main.async {
                refreshing = false
                guard case .success(let venues) = result else { return } // offline: keep the phone's copy
                let mine = venues.filter { $0.genericJoin != true && $0.active != false }
                let pick = mine.sorted { ($0.newOrders ?? 0) > ($1.newOrders ?? 0) }.first
                let store = pick.map {
                    Store(venueId: $0.venueId, name: $0.venueName, newOrders: $0.newOrders ?? 0,
                          saves: $0.stats?.saves ?? 0, visits: $0.stats?.visits ?? 0, followers: $0.stats?.followers ?? 0)
                }
                guard store != current else { return }
                if let store, let data = try? JSONEncoder().encode(store) {
                    UserDefaults.standard.set(data, forKey: key)
                } else {
                    UserDefaults.standard.removeObject(forKey: key)
                }
                NotificationCenter.default.post(name: changed, object: nil)
                QuickCheckInShortcuts.updateFromCache()
            }
        }
    }
}
