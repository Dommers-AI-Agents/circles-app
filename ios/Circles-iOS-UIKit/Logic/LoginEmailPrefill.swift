import Foundation

/// What the login screen fills in (Wes, 2026-12-17: "every time i sign out
/// of favcircles, some old email keeps populating ... why doesn't it use the
/// most recent?"). The most recent account wins; the saved password login is
/// used only when it's that same account. Pure, tested.
enum LoginEmailPrefill: Equatable {
    /// The saved email + password (it's the most recent account, or there's no record of one)
    case savedLogin
    /// Just the most recent account's email
    case email(String)
    case none

    static func choose(recentEmail: String?, savedEmail: String?) -> LoginEmailPrefill {
        let recent = recentEmail?.trimmingCharacters(in: .whitespaces).lowercased()
        let saved = savedEmail?.trimmingCharacters(in: .whitespaces).lowercased()
        if let saved, !saved.isEmpty, recent == nil || recent == saved { return .savedLogin }
        if let recentEmail, let recent, !recent.isEmpty { return .email(recentEmail) }
        return .none
    }
}
