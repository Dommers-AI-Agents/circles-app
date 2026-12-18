import Testing
@testable import Circles_iOS

/// Settings → Data switches survive a reinstall: the account's copy is taken
/// where the phone has none or an older one; the newer side always wins (2026-12-17)
struct AccountSwitchMergeTests {
    @Test func aReinstalledPhoneTakesTheAccountsChoices() {
        let remote = ["home.storeCard": AccountSwitch(on: false, at: 100)]
        #expect(AccountSwitchMerge.toAdopt(local: [:], remote: remote) == remote)
    }

    @Test func theNewerChangeWins() {
        let older = ["home.storeCard": AccountSwitch(on: false, at: 100)]
        let newer = ["home.storeCard": AccountSwitch(on: true, at: 200)]
        #expect(AccountSwitchMerge.toAdopt(local: older, remote: newer) == newer)
        #expect(AccountSwitchMerge.toAdopt(local: newer, remote: older).isEmpty)
        #expect(AccountSwitchMerge.merged(local: newer, remote: older) == newer)
        #expect(AccountSwitchMerge.merged(local: older, remote: newer) == newer)
    }

    @Test func switchesOnlyOneSideHasAreKept() {
        let local = ["chat.polished": AccountSwitch(on: false, at: 50)]
        let remote = ["home.storeCard": AccountSwitch(on: false, at: 100)]
        let merged = AccountSwitchMerge.merged(local: local, remote: remote)
        #expect(merged.count == 2)
    }

    @Test func everySettingsSwitchIsKeptOnTheAccount() {
        let all = [HomeStoreCardPreference.deviceKey, StoreOwnerTourPreference.deviceKey, PlaceActionBarPreference.deviceKey,
                   ActivityFeedPreference.deviceKey, ActivityFeedPreference.groupPagesDeviceKey, ActivityFeedPreference.groupByPlaceDeviceKey, ActivityFeedPreference.smartOrderDeviceKey,
                   ChatLookPreference.deviceKey, RichScreensPreference.deviceKey, CoinDepositPreference.deviceKey,
                   MomentSharePreference.deviceKey, ConnectionWalkPreference.deviceKey,
                   ReelsForYouPreference.deviceKey, ReelsForYouPreference.switcherDeviceKey,
                   ProfileActivityLayoutPreference.key, WelcomeBackCardPreference.deviceKey]
        #expect(Set(all) == Set(AccountSwitches.keys))
    }
}
