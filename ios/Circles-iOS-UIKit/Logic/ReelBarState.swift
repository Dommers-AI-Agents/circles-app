import Foundation

/// What the bar at the top of Activity shows (Reels for You, 2026-12-15). Pure.
enum ReelBarState: Equatable {
    /// Switched off (server or this phone): no bar, Activity as before
    case off
    /// In Activity: "Reels for You" + a few of your interests
    case activity(subtitle: String)
    /// In the reels: "Back to Activity" + Modify
    case reels
    /// One bar for both views (Wes, 2026-12-17), the same look in each: it
    /// names where a tap takes you ("Reels for You" from Activity, "My
    /// network activity" from the reels).
    /// `isWayBack`: this view isn't the one Home opens on, so the bar is the
    /// way back to it and carries a back arrow ("both have a back arrow to
    /// whichever view is the default"); on the Home view it points forward.
    case switcher(showingReels: Bool, subtitle: String, isWayBack: Bool)

    static func make(isOn: Bool, showingReels: Bool, interestTitles: [String], switcher: Bool = false,
                     homeOpensOnReels: Bool = false) -> ReelBarState {
        guard isOn else { return .off }
        if switcher {
            return .switcher(showingReels: showingReels, subtitle: subtitle(for: interestTitles),
                             isWayBack: showingReels != homeOpensOnReels)
        }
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
