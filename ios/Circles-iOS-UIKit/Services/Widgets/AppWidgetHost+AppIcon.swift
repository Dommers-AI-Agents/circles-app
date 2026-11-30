import UIKit
import FavWidgetsCore

/// The app icon's press-and-hold menu, for widgets that coach their own pin
/// (a store widget's "Pin it to the app icon" step, contract 0.66.0).
extension AppWidgetHost {
    func isPinnedToAppIcon(widgetId: String) -> Bool {
        MainActor.assumeIsolated { WidgetIconPinner.isPinned(widgetId: widgetId) }
    }

    func pinToAppIcon(widgetId: String, title: String, completion: @escaping (Bool) -> Void) {
        MainActor.assumeIsolated {
            guard let presenter = presentingViewController else { return completion(false) }
            if WidgetIconPinner.isPinned(widgetId: widgetId) { return completion(true) }
            WidgetIconPinner.pin(widgetId: widgetId, title: title, from: presenter, completion: completion)
        }
    }
}
