import Foundation

/// A store's team gets their store on Home and on the app icon (Wes,
/// 2026-12-14: "should a store owner be able to pin their store to the home
/// page and perhaps the home icon?"). Pure: the words and the shortcut, tested.
enum HomeStoreCardCopy {
    static let title = "Your store"

    /// The card's line: orders waiting lead; otherwise what's happening,
    /// never a row of zeros; nothing yet = what to do first
    static func line(newOrders: Int, saves: Int, visits: Int, followers: Int) -> String {
        if newOrders > 0 { return newOrders == 1 ? "1 new order waiting" : "\(newOrders) new orders waiting" }
        var parts: [String] = []
        if saves > 0 { parts.append(saves == 1 ? "1 save" : "\(saves) saves") }
        if visits > 0 { parts.append(visits == 1 ? "1 visit" : "\(visits) visits") }
        if followers > 0 { parts.append(followers == 1 ? "1 follower" : "\(followers) followers") }
        return parts.isEmpty ? "Put up your window QR to get your first saves" : parts.joined(separator: " · ")
    }

    static let button = "Manage Store"
}

/// The app icon's long-press "Manage <store>" (iOS shows four items; this
/// one leads for the store's team)
enum StoreOwnerShortcut {
    static let type = "com.favcircles.circles.manageStore"
    static let venueIdKey = "venueId"
    static let symbolName = "storefront.fill"

    static func title(storeName: String) -> String {
        let name = storeName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "Manage Store" : "Manage \(name)"
    }

    static func pendingLink(venueId: String) -> String { "manage-store:\(venueId)" }

    /// The store goes on the menu only into a free slot: what the person
    /// pinned themselves always stays (Wes, 2026-12-15: pinned Sleep Sounds,
    /// and the store had pushed it off)
    static func showsStore(selectedCount: Int, hasStore: Bool) -> Bool {
        hasStore && selectedCount < HomeShortcutCatalog.maxSelected
    }

    /// How many check-in rows fit beside the user's chosen actions and the store
    static func nearbySlots(selectedCount: Int, hasStore: Bool) -> Int {
        let store = showsStore(selectedCount: selectedCount, hasStore: hasStore) ? 1 : 0
        return max(0, HomeShortcutCatalog.maxSelected - selectedCount - store)
    }
}
