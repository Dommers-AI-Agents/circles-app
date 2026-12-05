import Foundation

/// How the Store Rewards page uses location when it loads its offers (Wes,
/// 2026-12-05: "Why does the spinner go for so long?"). The page used to wait
/// for a fresh GPS fix before asking the server, so the spinner lasted as long
/// as the fix did. Location only sorts nearby stores by distance, so the page
/// now asks the server at once with whatever position the app already has and
/// re-sorts quietly if a newer fix is worth having.
enum OffersLocationPlan {
    /// A known position older than this is still used for the first load, but
    /// a fresh fix is asked for as well.
    static let freshFor: TimeInterval = 10 * 60

    struct Plan: Equatable {
        /// Send the known position with the first request
        let usesKnownPosition: Bool
        /// Ask for the permission prompt (never decided)
        let asksPermission: Bool
        /// Ask the phone for a new fix and re-sort when it arrives
        let wantsFreshFix: Bool
    }

    enum Permission { case allowed, undecided, refused }

    /// `knownAge` is how old the app's last known position is, nil when it has none.
    static func plan(permission: Permission, knownAge: TimeInterval?) -> Plan {
        switch permission {
        case .refused:
            return Plan(usesKnownPosition: false, asksPermission: false, wantsFreshFix: false)
        case .undecided:
            return Plan(usesKnownPosition: false, asksPermission: true, wantsFreshFix: true)
        case .allowed:
            guard let knownAge else {
                return Plan(usesKnownPosition: false, asksPermission: false, wantsFreshFix: true)
            }
            let fresh = knownAge >= 0 && knownAge <= freshFor
            return Plan(usesKnownPosition: true, asksPermission: false, wantsFreshFix: !fresh)
        }
    }
}
