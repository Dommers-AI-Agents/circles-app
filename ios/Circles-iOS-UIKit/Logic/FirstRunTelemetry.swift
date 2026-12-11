import Foundation

/// The first run after signing up in the app, screen by screen (Wes,
/// 2026-12-11: Lance Snipes downloaded the app, signed in and left with no
/// places, and nothing said whether he saw "the place you love most"). Same
/// endpoint as the home tour (POST /api/next-steps/events); the server keeps
/// `firstRun.<step>` = the latest action on the user, and the admin
/// dashboard's "First run in the app" funnel reads it.
enum FirstRunTelemetry {
    enum Step: String, CaseIterable {
        case name = "first_name"
        case favorite = "first_favorite"
        case favoriteResult = "first_favorite_result"
        case people = "first_people"
        case location = "first_location"
        case photos = "first_photos"
        case morePlaces = "first_more_places"
        case notifications = "first_notifications"
    }

    enum Action: String {
        case shown, done, saved, searched, skipped, allowed, denied, followed, left
        case savedPopular = "saved_popular"

        /// The screen is finished with: a later "left the app" isn't about it
        var endsScreen: Bool {
            switch self {
            case .shown, .searched, .followed: return false
            default: return true
            }
        }
    }

    static let surface = "first_run"

    /// One event, as the server reads it
    static func event(_ step: Step, _ action: Action) -> [String: String] {
        ["step": step.rawValue, "surface": surface, "kind": action.rawValue]
    }

    /// The screen still up after this event (nil = none), given the one up before it
    static func screenAfter(_ step: Step, _ action: Action, current: Step?) -> Step? {
        if action == .shown { return step }
        if action.endsScreen, current == step { return nil }
        return current
    }
}
