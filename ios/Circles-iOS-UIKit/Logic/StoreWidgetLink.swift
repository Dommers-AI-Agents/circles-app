import Foundation

/// A store's install page (`/app/widget/store-<slug>`) leaves
/// "favcircles-widget:store-<slug>" on the clipboard when the visitor taps
/// Get FavCircles: an App Store install loses the link, so the first launch
/// reads it back and the store's widget is added and opened after sign-in
/// (2026-11-30, store widgets).
enum StoreWidgetLink {
    static let pasteboardPrefix = "favcircles-widget:"

    /// The widget id in pasteboard text, if it's a store widget's hand-off.
    static func widgetId(fromPasteboard text: String) -> String? {
        guard let range = text.range(of: #"favcircles-widget:(store-[a-z0-9][a-z0-9-]{1,29})"#,
                                     options: .regularExpression) else { return nil }
        let id = String(text[range].dropFirst(pasteboardPrefix.count))
        return id.range(of: "^[a-z][a-z0-9_-]{1,47}$", options: .regularExpression) == nil ? nil : id
    }

    /// The pending deep link that opens it once the app is ready.
    static func pendingLink(widgetId: String) -> String { "widget:\(widgetId)" }

    /// The place page's ⋯ menu row for a store with its own widget
    /// (Wes, 2026-12-01: in the menu, not another button on the page).
    static func placeMenuTitle(storeTitle: String, added: Bool) -> String {
        added ? "Open \(storeTitle) Widget" : "Add \(storeTitle) Widget"
    }

    /// Only ids the widget tab can resolve (a store's widget id).
    static func isStoreWidgetId(_ id: String) -> Bool {
        id.range(of: "^store-[a-z0-9][a-z0-9-]{1,29}$", options: .regularExpression) != nil
    }
}
