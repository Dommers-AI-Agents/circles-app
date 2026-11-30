import UIKit
import FavWidgets
import FavWidgetsCore

/// Pins a widget to the app icon's press-and-hold menu (and the Home tab's
/// menu, which moves with it). One path for the pin button on every
/// widget's page and for a store widget's own "Pin" step (2026-11-30).
@MainActor
enum WidgetIconPinner {
    /// Every widget the icon menu can offer: the package's, plus this
    /// account's store widgets and "My Stores" (cached on the phone, so this
    /// works offline and before the Widgets tab ever loads).
    static var descriptors: [FavWidgetDescriptor] {
        FavWidgetRegistry.descriptors + StoreWidgetDirectory.cachedDescriptors(userId: AuthService.shared.getUserId())
    }

    static var shortcutOptions: [HomeShortcutOption] {
        HomeShortcutCatalog.options(widgets: descriptors.map {
            HomeShortcutCatalog.Widget(id: $0.id, title: $0.title, symbolName: $0.symbolName)
        })
    }

    static var knownIds: Set<String> { Set(descriptors.map(\.id)) }

    private static var storedShortcuts: [String]? { HomeShortcutSettings.storedSelection }

    static func isPinned(widgetId: String) -> Bool {
        (storedShortcuts ?? HomeShortcutCatalog.defaultSelection).contains(HomeShortcutCatalog.optionId(forWidget: widgetId))
            || HomeButtonPins.isPinned(widgetId, in: HomeButtonPinStore.load())
    }

    static func unpin(widgetId: String) {
        let optionId = HomeShortcutCatalog.optionId(forWidget: widgetId)
        let stored = storedShortcuts ?? HomeShortcutCatalog.defaultSelection
        save(stored.filter { $0 != optionId }, pin: HomeButtonPin(id: widgetId, title: ""), homeTabPinned: false)
    }

    /// Pins, asking which shortcut goes when all four are taken. For a store
    /// widget with "My Stores" available, the full-menu prompt also offers
    /// pinning My Stores in one slot instead. `completion(true)` = pinned.
    static func pin(widgetId: String, title: String, from viewController: UIViewController,
                    explain: Bool = true, completion: @escaping (Bool) -> Void = { _ in }) {
        let pin = HomeButtonPin(id: widgetId, title: title)
        let optionId = HomeShortcutCatalog.optionId(forWidget: widgetId)
        let result = HomeShortcutCatalog.pinToggled(widgetId: widgetId, stored: storedShortcuts)
        guard result.outcome == .full else {
            save(result.selection, pin: pin, homeTabPinned: true)
            announce(pinned: true, title: title, widgetId: widgetId, explain: explain, from: viewController)
            completion(true)
            return
        }
        let current = HomeShortcutCatalog.selection(stored: result.selection, options: shortcutOptions)
        let myStoresId = HomeShortcutCatalog.optionId(forWidget: StoreWidgetIds.myStores)
        let offerStack = StoreWidgetIds.isStore(widgetId)
            && knownIds.contains(StoreWidgetIds.myStores)
            && !result.selection.contains(myStoresId)
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = current.map { option in
            (title: "Replace \(option.title)", style: .default, handler: {
                save(HomeShortcutCatalog.replacing(option.id, with: optionId, in: result.selection), pin: pin, homeTabPinned: true)
                AnalyticsService.shared.logEvent("home_shortcut_swapped", parameters: ["added": optionId, "removed": option.id])
                announce(pinned: true, title: title, widgetId: widgetId, explain: false, from: viewController)
                completion(true)
            })
        }
        if offerStack, let last = current.last {
            // One slot for every store: swap the last shortcut for My Stores
            actions.insert((title: "Pin My Stores instead (replaces \(last.title))", style: .default, handler: {
                save(HomeShortcutCatalog.replacing(last.id, with: myStoresId, in: result.selection),
                     pin: HomeButtonPin(id: StoreWidgetIds.myStores, title: "My Stores"), homeTabPinned: true)
                AnalyticsService.shared.logEvent("home_shortcut_swapped", parameters: ["added": myStoresId, "removed": last.id])
                announce(pinned: true, title: "My Stores", widgetId: StoreWidgetIds.myStores, explain: false, from: viewController)
                completion(true)
            }), at: 0)
        }
        AlertPresenter.showActionSheet(
            title: "Your shortcut menu is full",
            message: """
            Pressing and holding the FavCircles icon on your iPhone's Home Screen opens a menu of up to \(HomeShortcutCatalog.maxSelected) shortcuts, and yours are all taken.

            Pick one to replace with \(title), or Cancel to keep them as they are.
            """,
            actions: actions,
            from: viewController
        )
    }

    /// The app-icon menu and the Home tab menu move together.
    private static func save(_ selection: [String], pin: HomeButtonPin, homeTabPinned: Bool) {
        UserDefaults.standard.set(selection, forKey: HomeShortcutCatalog.selectionKey)
        let pins = HomeButtonPinStore.load().filter { $0.id != pin.id }
        // Both on the account too (2026-11-01): one save sends the pair
        HomeShortcutSettings.savePins(homeTabPinned ? HomeButtonPins.toggle(pin, in: pins) : pins)
        QuickCheckInShortcuts.updateFromCache()
        NotificationCenter.default.post(name: .widgetIconPinsChanged, object: nil)
    }

    private static func announce(pinned: Bool, title: String, widgetId: String, explain: Bool, from viewController: UIViewController) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        AnalyticsService.shared.logEvent(pinned ? "widget_pinned_home_button" : "widget_unpinned_home_button",
                                         parameters: ["widget_id": widgetId])
        if explain {
            HomeShortcutPrompts.showPinned(title: title, from: viewController)
            return
        }
        AlertPresenter.showBriefMessage(
            pinned ? "Pinned. Press and hold the FavCircles icon (or the Home tab) to jump to \(title)."
                   : "Unpinned.",
            from: viewController, duration: pinned ? 2.4 : 1.2)
    }
}
