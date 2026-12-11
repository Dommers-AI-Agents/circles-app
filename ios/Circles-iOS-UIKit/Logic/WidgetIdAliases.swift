import Foundation

/// Widget ids that were merged into another widget. A link, Home Screen
/// shortcut or push that names the old id opens the new one.
/// - Sleep Score ("sleep") and Heartbeat ("heartbeat") became tabs of Health &
///   Body ("health") on 2026-12-11 (Wes: "Just make one integrated health &
///   body widget"); their saved nights and readings live on inside it.
enum WidgetIdAliases {
    static let merged: [String: String] = ["sleep": "health", "heartbeat": "health"]

    static func current(_ id: String) -> String { merged[id] ?? id }
}
