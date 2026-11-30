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
}
