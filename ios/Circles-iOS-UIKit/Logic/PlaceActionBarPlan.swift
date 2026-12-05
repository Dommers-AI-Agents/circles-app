import Foundation

/// The row of tiles under a place's photo (Wes, 2026-12-04: "we should have
/// the key store functionality like rewards, order online at the top near the
/// check-in button"). Up to four equal tiles, the same shape on every place:
/// a store's Order, its line and its rewards first, then Check in, then
/// Directions and Call fill what's left. The store's own team gets its tools
/// instead. Pure: what shows, in what order, with what words.
enum PlaceActionTile: Equatable {
    case order
    case line(PlaceActionLine)
    case rewards(points: Int)
    case checkIn
    case directions
    case call
    /// The store's team
    case manageStore
    case storeOrders
    case hostLine

    enum Style: Equatable { case primary, gold, green, plain, dim }

    struct Look: Equatable {
        let symbol: String
        let title: String
        let subtitle: String?
        let style: Style
    }

    /// Which tile this is, ignoring its state (for finding it on screen)
    var kind: String {
        switch self {
        case .order: return "order"
        case .line: return "line"
        case .rewards: return "rewards"
        case .checkIn: return "checkIn"
        case .directions: return "directions"
        case .call: return "call"
        case .manageStore: return "manageStore"
        case .storeOrders: return "storeOrders"
        case .hostLine: return "hostLine"
        }
    }

    var look: Look {
        switch self {
        case .order:
            return Look(symbol: "bag.fill", title: "Order", subtitle: "ahead", style: .primary)
        case .line(let state):
            switch state {
            case .join, .scanFirst:
                return Look(symbol: "hourglass", title: "Line", subtitle: "Join", style: .plain)
            case .inLine(let position, let minutes):
                return Look(symbol: "hourglass", title: position.map { "#\($0) in line" } ?? "In line",
                            subtitle: minutes.map { "~\($0) min" }, style: .green)
            case .ready:
                return Look(symbol: "bell.fill", title: "Table ready", subtitle: "head in", style: .green)
            }
        case .rewards(let points):
            return Look(symbol: "star.fill", title: "Rewards", subtitle: points > 0 ? "\(points) pts" : "Earn points", style: .gold)
        case .checkIn:
            return Look(symbol: "mappin.and.ellipse", title: "Check in", subtitle: nil, style: .plain)
        case .directions:
            return Look(symbol: "arrow.triangle.turn.up.right.diamond.fill", title: "Directions", subtitle: nil, style: .dim)
        case .call:
            return Look(symbol: "phone.fill", title: "Call", subtitle: nil, style: .dim)
        case .manageStore:
            return Look(symbol: "storefront.fill", title: "Manage", subtitle: "store", style: .primary)
        case .storeOrders:
            return Look(symbol: "list.bullet.rectangle", title: "Orders", subtitle: nil, style: .plain)
        case .hostLine:
            return Look(symbol: "hourglass", title: "Line", subtitle: "host", style: .plain)
        }
    }
}

/// The customer's Line tile
enum PlaceActionLine: Equatable {
    /// They scanned the store's code in the last hour: the sheet lets them join
    case join
    /// Joining takes a scan (Wes, 2026-12-04): the sheet says to scan the code at the door
    case scanFirst
    case inLine(position: Int?, minutes: Int?)
    /// The host tapped Notify
    case ready
}

/// What the bar is planned from
struct PlaceActionBarFacts: Equatable {
    /// The store's owner or a manager (not while they view the page as a customer)
    var isTeam = false
    /// The store takes orders online (an ordering menu with items)
    var takesOrders = false
    /// The store's line, while it takes one
    var waitlistOn = false
    var myWaitlist: WaitlistEntry? = nil
    /// A recent scan lets them join; false = scan first
    var canJoinLine = true
    /// Their points here, while the store's rewards are live for them; nil = no Rewards tile
    var rewardsPoints: Int? = nil
    var hasPhone = false
}

enum PlaceActionBarPlan {
    static let maxTiles = 4

    static func tiles(_ facts: PlaceActionBarFacts) -> [PlaceActionTile] {
        var tiles: [PlaceActionTile] = []
        if facts.isTeam {
            tiles.append(.manageStore)
            if facts.takesOrders { tiles.append(.storeOrders) }
            if facts.waitlistOn { tiles.append(.hostLine) }
        } else {
            if facts.takesOrders { tiles.append(.order) }
            if facts.waitlistOn { tiles.append(.line(lineState(facts))) }
            if let points = facts.rewardsPoints { tiles.append(.rewards(points: points)) }
        }
        // At most three come first, so Check in always has its tile
        tiles = Array(tiles.prefix(maxTiles - 1))
        tiles.append(.checkIn)
        if tiles.count < maxTiles { tiles.append(.directions) }
        if tiles.count < maxTiles, facts.hasPhone { tiles.append(.call) }
        return tiles
    }

    static func lineState(_ facts: PlaceActionBarFacts) -> PlaceActionLine {
        if let entry = facts.myWaitlist, entry.isOpen {
            return entry.isCalled ? .ready : .inLine(position: entry.position, minutes: entry.estimateMinutes)
        }
        return facts.canJoinLine ? .join : .scanFirst
    }

    /// The facts from the place page's store data. `viewAsCustomer`: the
    /// team previewing the page sees what a customer sees.
    static func facts(from data: PlaceVenueData?, viewAsCustomer: Bool, hasPhone: Bool) -> PlaceActionBarFacts {
        var facts = PlaceActionBarFacts(hasPhone: hasPhone)
        guard let data, data.venue != nil else { return facts }
        let team = data.isOwner == true
        facts.isTeam = team && !viewAsCustomer
        if let storefront = data.storefront {
            let menu = storefront.menu.map { !$0.isEmpty } ?? false
            facts.takesOrders = storefront.ordering?.enabled == true && menu
            facts.waitlistOn = storefront.waitlist?.enabled == true
        }
        facts.myWaitlist = data.myWaitlist
        facts.canJoinLine = data.waitlistCanJoin != false
        // The one rule for "Get Rewards" (RewardsAvailability): a tile that
        // shows always opens the page
        facts.rewardsPoints = RewardsAvailability(data, viewAsCustomer: viewAsCustomer).details?.venueBalance
        return facts
    }
}
