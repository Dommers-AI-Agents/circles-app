import Foundation

/// What the bar at the top of Activity shows (Reels for You, 2026-12-15). Pure.
enum ReelBarState: Equatable {
    /// Switched off (server or this phone): no bar, Activity as before
    case off
    /// In Activity: "Reels for You" + a few of your interests
    case activity(subtitle: String)
    /// In the reels: "Back to Activity" + Modify
    case reels

    static func make(isOn: Bool, showingReels: Bool, interestTitles: [String]) -> ReelBarState {
        guard isOn else { return .off }
        if showingReels { return .reels }
        return .activity(subtitle: subtitle(for: interestTitles))
    }

    /// "Coffee · Fishing · Comedy · and 3 more"; a plain line with none picked yet.
    static func subtitle(for titles: [String]) -> String {
        let shown = titles.prefix(3)
        guard !shown.isEmpty else { return "Short videos from places near you" }
        let rest = titles.count - shown.count
        return shown.joined(separator: " · ") + (rest > 0 ? " · and \(rest) more" : "")
    }
}
