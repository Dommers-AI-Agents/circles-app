import Foundation

/// The Settings → Data switches kept on the account (Wes, 2026-12-17: "I've
/// toggled off Your store on Home ... it seems to reset when I delete and
/// reinstall the app. Can you ensure a user's settings are always retained").
/// Each switch carries when it was last changed; the newer side wins. Pure,
/// tested.
struct AccountSwitch: Codable, Equatable {
    var on: Bool
    /// Seconds since 1970 of the change
    var at: Double
}

enum AccountSwitchMerge {
    /// What this phone should take from the account: switches the phone has
    /// never changed, or changed before the account's copy.
    static func toAdopt(local: [String: AccountSwitch], remote: [String: AccountSwitch]) -> [String: AccountSwitch] {
        remote.filter { key, theirs in
            guard let mine = local[key] else { return true }
            return theirs.at > mine.at
        }
    }

    /// The account's new copy: the newer of each switch.
    static func merged(local: [String: AccountSwitch], remote: [String: AccountSwitch]) -> [String: AccountSwitch] {
        var out = remote
        for (key, mine) in local where (out[key]?.at ?? -1) < mine.at { out[key] = mine }
        return out
    }
}
