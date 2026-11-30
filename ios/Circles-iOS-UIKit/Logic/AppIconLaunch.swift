import Foundation

/// Remembers that the app was opened from a widget's app-icon shortcut, so
/// the widget's page can tell (a store widget marks its "press and hold the
/// icon" step done the moment the customer actually does it). Pure: no
/// UIKit, a clock you can pass in.
enum AppIconLaunch {
    private static var pending: (widgetId: String, at: Date)?
    /// A shortcut tap that hasn't reached its page within this long (a
    /// sign-in in between) no longer counts.
    static let window: TimeInterval = 120

    static func record(widgetId: String, now: Date = Date()) {
        pending = (widgetId, now)
    }

    /// Whether the page for `widgetId` is the one the shortcut asked for;
    /// clears the record either way once a page opens.
    static func consume(widgetId: String, now: Date = Date()) -> Bool {
        guard let pending else { return false }
        self.pending = nil
        return pending.widgetId == widgetId && now.timeIntervalSince(pending.at) <= window
    }

    /// The widget id a shortcut type names (`com.favcircles.circles.widget.<id>`).
    static func widgetId(forShortcutType type: String) -> String? {
        guard type.hasPrefix(HomeShortcutCatalog.widgetTypePrefix) else { return nil }
        let id = String(type.dropFirst(HomeShortcutCatalog.widgetTypePrefix.count))
        return id.isEmpty ? nil : id
    }
}
