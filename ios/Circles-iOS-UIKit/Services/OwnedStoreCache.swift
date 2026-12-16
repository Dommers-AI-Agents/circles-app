import Foundation

/// The store this person runs (owner or manager), kept on the phone so Home's
/// "Your store" card and the app icon's "Manage <store>" show at once
/// (2026-12-14). Refreshed from rewards/my-venues when Home appears, but not
/// on every appearance (capacity audit, 2026-12-16): the answer stands for
/// `RefreshPacing.ownedStore` unless something that can change it happened
/// (sign-in, pull to refresh, a claim or order push, an owner's own change,
/// and for someone who runs a store, each return to the app).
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
    /// Whose answer the server last gave, and when. In memory, so a launch
    /// or a new sign-in always asks. Main thread only.
    private static var answered: (userId: String?, at: Date)?
    private static var watching = false

    /// The answer may have changed: the next `refresh()` asks the server
    static func markStale() {
        if Thread.isMainThread { answered = nil } else { DispatchQueue.main.async { answered = nil } }
    }

    /// A push arrived or was tapped
    static func noteNotification(type: String?) {
        if RefreshPacing.pushChangesOwnedStore(type: type) { markStale() }
    }

    /// The in-app events that change the answer
    private static func watchForChanges() {
        guard !watching else { return }
        watching = true
        let center = NotificationCenter.default
        // Orders handled or arrived, a claim decided, the store renamed
        for name in [Notification.Name.venueOrdersChanged, .storeClaimsChanged, .storeDetailsChanged] {
            center.addObserver(forName: name, object: nil, queue: .main) { _ in answered = nil }
        }
        // Someone who runs a store may have had orders while away
        center.addObserver(forName: .appCameOnScreen, object: nil, queue: .main) { _ in
            if current != nil { answered = nil }
        }
        // Signing out and back in asks again, the same account included
        AuthService.shared.addAuthStateListener(id: "OwnedStoreCache") { signedIn in
            if !signedIn { markStale() }
        }
    }

    /// Their stores from the server: the first real one (never the generic
    /// Join code, never an online-only brand with nothing to manage nearby
    /// first), orders waiting first.
    /// `force`: the person asked (pull to refresh) or just changed something.
    static func refresh(force: Bool = false) {
        guard AuthService.shared.isLoggedIn, !refreshing else { return }
        watchForChanges()
        let userId = AuthService.shared.getUserId()
        let last = answered.flatMap { $0.userId == userId ? $0.at : nil }
        guard RefreshPacing.due(last: last, every: RefreshPacing.ownedStore, forced: force) else { return }
        refreshing = true
        RewardsService.shared.getMyVenues { result in
            DispatchQueue.main.async {
                refreshing = false
                guard case .success(let venues) = result else { return } // offline: keep the phone's copy
                if AuthService.shared.getUserId() == userId { answered = (userId, Date()) }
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
