import Foundation

/// A friend's card or profile QR opened the App Clip (Wes, 2026-12-03): the
/// clip signed them in, connected them and toured the friend's profile. The
/// app's first launch opens that profile with a short guide, then its own
/// first run. Same JSON as the clip's ClipHandoff.FriendInvite.
struct ClipFriendWelcome: Codable, Equatable {
    let userId: String
    let displayName: String
    let inviteToken: String?
    /// Connected both ways in the clip; false = the app sends the connect again
    let connected: Bool

    /// "Wes" in the guide's words
    var shortName: String {
        displayName.split(separator: " ").first.map(String.init) ?? displayName
    }

    private static let stashKey = "clipFriendWelcome"
    /// The invite link iOS replays on the first launch after the clip: already handled
    static let handledConnectKey = "clipHandledConnectUserId"

    /// Held until the tab bar is up (adoption runs before the login state is read)
    static func stash(_ welcome: ClipFriendWelcome) {
        if let data = try? JSONEncoder().encode(welcome) {
            UserDefaults.standard.set(data, forKey: stashKey)
        }
        UserDefaults.standard.set(welcome.userId, forKey: handledConnectKey)
    }

    static func takeStashed() -> ClipFriendWelcome? {
        guard let data = UserDefaults.standard.data(forKey: stashKey) else { return nil }
        UserDefaults.standard.removeObject(forKey: stashKey)
        return try? JSONDecoder().decode(ClipFriendWelcome.self, from: data)
    }

    static var hasStashed: Bool { UserDefaults.standard.data(forKey: stashKey) != nil }

    /// True once for the friend the clip already connected (the replayed
    /// invitation link): the caller skips its own connect + banner
    static func consumeHandledConnect(userId: String) -> Bool {
        guard let handled = UserDefaults.standard.string(forKey: handledConnectKey),
              IDNormalizer.isSameUser(handled, userId) else { return false }
        UserDefaults.standard.removeObject(forKey: handledConnectKey)
        return true
    }
}
