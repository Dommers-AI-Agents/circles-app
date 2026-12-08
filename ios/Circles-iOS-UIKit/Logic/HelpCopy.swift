import Foundation

/// The counted words on Help and Show Someone How (rich screens,
/// 2026-12-08), kept out of the views so they're tested
enum HelpCopy {

    /// "1 topic", "12 topics"
    static func topics(_ count: Int) -> String {
        count == 1 ? "1 topic" : "\(count) topics"
    }

    /// Show Someone How's header line; nil before the guides arrive
    static func guidesLine(_ count: Int) -> String? {
        guard count > 0 else { return nil }
        return "\(count) \(count == 1 ? "guide" : "guides") to walk a friend through, in their own FavCircles"
    }
}
