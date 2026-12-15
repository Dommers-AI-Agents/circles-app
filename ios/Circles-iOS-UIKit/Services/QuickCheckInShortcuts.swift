import UIKit
import CoreLocation
import FavWidgets

/// Applies `QuickCheckInShortcutPlanner` to the app icon's long-press menu.
enum QuickCheckInShortcuts {
    /// Rebuilds the icon menu: the user's chosen actions, then "Check in at
    /// <place>" rows for the nearest saved places to `around` in whatever
    /// slots remain. Safe to call from any queue.
    static func update(places: [Place], around: CLLocation?) {
        // The widget registry is main-actor; the planner is pure and runs here.
        Task { @MainActor in
            let chosen = HomeShortcutCatalog.selection(
                stored: UserDefaults.standard.stringArray(forKey: HomeShortcutCatalog.selectionKey),
                // The package's widgets plus this account's store widgets
                options: WidgetIconPinner.shortcutOptions
            )
            let chosenItems = chosen.map { option in
                UIApplicationShortcutItem(
                    type: option.shortcutType,
                    localizedTitle: option.title,
                    localizedSubtitle: option.subtitle,
                    icon: UIApplicationShortcutIcon.appSymbol(option.symbolName),
                    userInfo: nil
                )
            }
            // The store they run leads the menu (2026-12-14), only into a free
            // slot: their own pins always stay
            let store = OwnedStoreCache.current.flatMap {
                StoreOwnerShortcut.showsStore(selectedCount: chosen.count, hasStore: true) ? $0 : nil
            }
            let storeItems = store.map { store in
                [UIApplicationShortcutItem(
                    type: StoreOwnerShortcut.type,
                    localizedTitle: StoreOwnerShortcut.title(storeName: store.name),
                    localizedSubtitle: store.newOrders > 0 ? HomeStoreCardCopy.line(newOrders: store.newOrders, saves: 0, visits: 0, followers: 0) : nil,
                    icon: UIApplicationShortcutIcon.appSymbol(StoreOwnerShortcut.symbolName),
                    userInfo: [StoreOwnerShortcut.venueIdKey: store.venueId as NSSecureCoding]
                )]
            } ?? []
            let planned = QuickCheckInShortcutPlanner.plan(
                places: places, around: around,
                limit: StoreOwnerShortcut.nearbySlots(selectedCount: chosen.count, hasStore: store != nil)
            )
            let nearbyItems = planned.map { shortcut in
                UIApplicationShortcutItem(
                    type: QuickCheckInShortcutPlanner.checkInAtPlaceType,
                    localizedTitle: "Check in at \(shortcut.placeName)",
                    localizedSubtitle: nil,
                    icon: UIApplicationShortcutIcon.appSymbol(CheckInSymbol.name),
                    userInfo: [QuickCheckInShortcutPlanner.placeIdKey: shortcut.placeId as NSSecureCoding]
                )
            }
            UIApplication.shared.shortcutItems = Array((storeItems + chosenItems + nearbyItems).prefix(HomeShortcutCatalog.maxSelected))
        }
    }

    /// Recomputes from the disk cache and the last location fix, for hooks
    /// that have neither in hand (backgrounding).
    static func updateFromCache() {
        guard let userId = AuthService.shared.getUserId() else { return }
        let location = LocationService.shared.lastKnownLocation
        PlacesDiskCache.shared.load(userId: userId) { cached in
            update(places: cached ?? [], around: location)
        }
    }

    /// The previous account's place names must not sit on the menu.
    static func clear() {
        DispatchQueue.main.async {
            UIApplication.shared.shortcutItems = []
        }
    }
}
