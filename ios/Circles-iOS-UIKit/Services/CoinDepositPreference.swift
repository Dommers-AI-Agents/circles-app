import Foundation

/// How earning FavCoins looks: one gold coin dropping into a slot (Wes,
/// 2026-12-08: the dancing leprechaun read as tacky; coins should feel like
/// real money) or the earlier piggy bank and leprechaun. Same two switches as
/// the other look changes, both on by default: the server's
/// `coinDeposit.slot` (off = every phone goes back on next launch, no
/// release) AND this phone's own toggle under Settings → Data.
enum CoinDepositPreference {
    static let deviceKey = "coinDeposit.slot"

    /// This phone's toggle (default on)
    static var onThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: deviceKey) }
    }

    /// The server's switch (missing = on)
    static var onServer: Bool {
        ClientConfigService.shared.config.coinDeposit?.slot ?? true
    }

    static var isOn: Bool { onServer && onThisPhone }

    static let rowTitle = "Simple coin deposit"
    static let rowDetail = "One gold coin drops into a slot when you earn FavCoins. Off brings back the piggy bank and the leprechaun"
}
