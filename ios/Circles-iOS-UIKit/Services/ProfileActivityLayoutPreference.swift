import Foundation

/// Profile › Activity as the Home feed's cards or as a compact list (Wes,
/// 2026-12-18: "a compress/expand button for the activity cards in the
/// profile section so a user can decide to see more in a single view or
/// scroll through them as the pretty cards"). Cards by default; kept on the
/// account (AccountSwitches) so a reinstall keeps the choice. Cards also need
/// the lively feed on (ActivityFeedPreference).
enum ProfileActivityLayoutPreference {
    static let key = "profileActivity.cards"

    static var prefersCards: Bool {
        get { UserDefaults.standard.object(forKey: key) as? Bool ?? true }
        set { AccountSwitches.set(key, newValue) }
    }
}
