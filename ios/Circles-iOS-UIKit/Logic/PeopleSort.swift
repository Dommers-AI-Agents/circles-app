import Foundation

/// Sort orders for My Network → My People (Wes, 2026-12-14: "each tab should
/// have a sort by button, alphabetical, most recent activity, newest").
/// Pure, tested; AllUsersListViewController shows the menu and remembers the
/// choice per tab.
enum PeopleSortOrder: String, CaseIterable {
    case recentActivity
    case newest
    case alphabetical

    var title: String {
        switch self {
        case .recentActivity: return "Recently active"
        case .newest: return "Newest"
        case .alphabetical: return "A–Z"
        }
    }

    var symbol: String {
        switch self {
        case .recentActivity: return "clock"
        case .newest: return "sparkles"
        case .alphabetical: return "textformat.abc"
        }
    }
}

enum PeopleSort {
    /// Which date "Newest" means on this tab
    enum NewestBy { case connected, followed }

    /// Recently active and Newest put people with no date last, then A–Z.
    /// "Newest" = newest to YOUR people: when you connected (Connections) or
    /// when you followed (Following, by follow order); with neither, the
    /// newest account.
    static func sorted(_ users: [User], by order: PeopleSortOrder, newestBy: NewestBy = .connected) -> [User] {
        let byName: (User, User) -> Bool = {
            $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending
        }
        func later<T: Comparable>(_ a: T?, _ b: T?, _ lhs: User, _ rhs: User) -> Bool {
            switch (a, b) {
            case let (x?, y?) where x != y: return x > y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return byName(lhs, rhs)
            }
        }
        switch order {
        case .alphabetical:
            return users.sorted(by: byName)
        case .recentActivity:
            return users.sorted { later($0.lastActive, $1.lastActive, $0, $1) }
        case .newest:
            return users.sorted { lhs, rhs in
                switch newestBy {
                case .connected where lhs.connectedAt != nil || rhs.connectedAt != nil:
                    return later(lhs.connectedAt, rhs.connectedAt, lhs, rhs)
                case .followed where lhs.followRank != nil || rhs.followRank != nil:
                    return later(lhs.followRank, rhs.followRank, lhs, rhs)
                default:
                    return later(lhs.createdAt, rhs.createdAt, lhs, rhs)
                }
            }
        }
    }
}
