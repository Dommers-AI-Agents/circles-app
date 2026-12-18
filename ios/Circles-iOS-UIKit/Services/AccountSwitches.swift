import Foundation
import FavWidgetsCore

/// Keeps the Settings → Data switches on the account, not only on the phone
/// (Wes's rule: settings survive delete + reinstall; account documents,
/// UserDefaults is a cache). Document `app_switches` through the same
/// per-user document store as the Home Screen shortcuts. Each preference
/// still reads its UserDefaults key; it writes through `set`.
enum AccountSwitches {
    static let documentId = "app_switches"

    /// Every switch that's kept on the account (each Preference's key)
    static let keys: [String] = [
        "home.storeCard", "storeOwner.tour", "placePage.actionBar",
        "activityFeed.lively", "activityFeed.groupPages", "activityFeed.groupByPlace", "activityFeed.smartOrder",
        "chat.polished", "screens.rich", "coinDeposit.slot", "momentShare.simple",
        "connection.walk", "reels.forYou", "reels.switcher", "profileActivity.cards",
        "store.welcomeBackCard"
    ]

    /// Posted after the account's choices were taken onto this phone
    static let restored = Notification.Name.accountSwitchesRestored

    private struct Document: Codable { var switches: [String: AccountSwitch] }
    private static func stampKey(_ key: String) -> String { "accountSwitchAt.\(key)" }

    /// This phone's switches that it has changed itself (with when)
    private static func local() -> [String: AccountSwitch] {
        var out: [String: AccountSwitch] = [:]
        for key in keys {
            let at = UserDefaults.standard.double(forKey: stampKey(key))
            guard at > 0, let on = UserDefaults.standard.object(forKey: key) as? Bool else { continue }
            out[key] = AccountSwitch(on: on, at: at)
        }
        return out
    }

    /// A switch flipped on this phone: kept here at once, then on the account
    static func set(_ key: String, _ on: Bool) {
        UserDefaults.standard.set(on, forKey: key)
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: stampKey(key))
        sync()
    }

    private static var syncing = false

    /// The account's choices onto this phone (a reinstall, a new phone, the
    /// other phone's change), and this phone's newer ones up. At foreground.
    static func sync() {
        guard AuthService.shared.isLoggedIn, !syncing else { return }
        syncing = true
        Task {
            defer { Task { @MainActor in syncing = false } }
            let store = HomeWidgetsAPIDataStore()
            for _ in 0..<2 {
                let current: WidgetDocument?
                do { current = try await store.load(id: documentId) } catch { return } // offline: the phone keeps them
                let remote = current.flatMap { try? JSONDecoder().decode(Document.self, from: $0.payload) }?.switches ?? [:]
                let mine = await MainActor.run { local() }
                let adopt = AccountSwitchMerge.toAdopt(local: mine, remote: remote)
                if !adopt.isEmpty {
                    await MainActor.run {
                        for (key, value) in adopt where keys.contains(key) {
                            UserDefaults.standard.set(value.on, forKey: key)
                            UserDefaults.standard.set(value.at, forKey: stampKey(key))
                        }
                        NotificationCenter.default.post(name: restored, object: nil)
                        NotificationCenter.default.post(name: OwnedStoreCache.changed, object: nil)
                        NotificationCenter.default.post(name: .placeActionBarPreferenceChanged, object: nil)
                        NotificationCenter.default.post(name: .activityFeedPreferenceChanged, object: nil)
                    }
                }
                let merged = AccountSwitchMerge.merged(local: await MainActor.run { local() }, remote: remote)
                guard merged != remote, let payload = try? JSONEncoder().encode(Document(switches: merged)) else { return }
                // A save that lost a race (409) reads again and retries once
                if (try? await store.save(id: documentId, document: WidgetDocument(version: current?.version ?? 0, payload: payload, schemaVersion: 1))) != nil { return }
            }
        }
    }
}
