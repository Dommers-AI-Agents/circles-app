import Foundation

/// The first time someone opens a widget, a notice drops down saying it can
/// be one tap away: pin it and it's in the menu when they press and hold the
/// FavCircles icon (Wes, 2026-12-18). Once per widget, never for one that's
/// already pinned; a store widget has its own "Pin to Home Screen" bar. Pure.
enum WidgetPinTip {
    static let seenKey = "widgetPinTip.seen"

    static func shouldShow(widgetId: String, isPinned: Bool, isStoreWidget: Bool, seen: Set<String>) -> Bool {
        !isPinned && !isStoreWidget && !seen.contains(widgetId)
    }

    static func title(widgetTitle: String) -> String { "\(widgetTitle) in one tap" }

    static let message = "Pin it, then press and hold the FavCircles icon on your Home Screen to jump straight here."
}
