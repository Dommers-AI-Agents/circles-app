import Foundation

/// Different people's activity at ONE place, close in time, is one card in
/// the Activity feed (Wes, 2026-12-16: "if multiple users have activity at
/// the same place within a short period of time perhaps you can somehow
/// group them in the activity card"). Pure, table-tested.
///
/// The rule, in order:
/// 1. Only rows about a place take part (a save, a check-in, a photo, a
///    moment, a like or a comment on the place). Circle rows, store posts,
///    workouts, runs and mail never do.
/// 2. Two rows are at the same place when they share a place id (the venue
///    id when the row carries one, else the save's id), or have the same
///    name AND sit within `sameSpot` metres of each other (or carry the same
///    address). Two people's saves of one venue have different ids, so the
///    name-and-pin match is what joins them. A name alone never matches
///    (two branches of one chain are two places).
/// 3. Rows are walked newest first. A row joins a group when it is at the
///    group's place, no more than `window` older than the group's oldest
///    row so far, and inside `maxSpan` of its newest. Rows need not be next
///    to each other in the feed.
/// 4. A group counts only with two or more DIFFERENT people in it. One
///    person's rows at one place are left to the feed's same-person burst
///    rule, as before.
///
/// How it composes (HomeActivityFeedViewController.group): photo likes fold
/// into their upload first (PhotoLikeFolding), then these place groups are
/// taken out, then the same-person bursts are made from what remains. So a
/// row is in exactly one card. The group sits where its newest row is.
enum ActivityPlaceGrouping {
    /// The longest gap between neighbours in a group
    static let window: TimeInterval = 6 * 3600
    /// The most time a group covers, newest row to oldest (so a busy place
    /// doesn't chain days of activity into one card)
    static let maxSpan: TimeInterval = 24 * 3600
    /// How far apart two pins of the same-named place may be, in metres
    static let sameSpot: Double = 150

    /// What a row says about where it happened
    struct Venue: Equatable {
        /// Every place id the row carries (venue id, save id)
        var ids: Set<String> = []
        /// The place's name, folded for comparing ("finderscoffee")
        var nameKey: String?
        var latitude: Double?
        var longitude: Double?
        /// The address, folded for comparing
        var addressKey: String?

        var isEmpty: Bool { ids.isEmpty && nameKey == nil }
    }

    struct Row: Equatable {
        let id: String
        let actorId: String
        let time: Date
        let venue: Venue
    }

    // MARK: Which rows take part, and where they happened

    /// The activity types that are about a place
    static func isAboutPlace(_ activity: Activity) -> Bool {
        switch activity.type {
        case .placeAdded, .placeLiked, .placeCommented, .placeDiscovered, .checkIn,
             .photoUploaded, .videoUploaded, .globalPlaceLiked:
            return true
        case .commentAdded:
            return activity.targetType == "place"
        default:
            return false
        }
    }

    /// The place a row is about; nil for rows that take no part
    static func venue(of activity: Activity) -> Venue? {
        guard isAboutPlace(activity) else { return nil }
        let meta = activity.metadata
        var venue = Venue()
        for id in [meta?.globalPlaceId, meta?.placeId, activity.targetType == "place" ? activity.targetId : nil] {
            if let id, !id.isEmpty { venue.ids.insert(id) }
        }
        venue.nameKey = nameKey(activity.targetName)
        if let lat = meta?.latitude, let lng = meta?.longitude, lat != 0 || lng != 0, abs(lat) <= 90, abs(lng) <= 180 {
            venue.latitude = lat
            venue.longitude = lng
        }
        venue.addressKey = fold(meta?.placeAddress)
        return venue.isEmpty ? nil : venue
    }

    /// A place name folded for comparing: case, accents, spaces and
    /// punctuation don't count ("Finders’ Coffee" = "finders' coffee").
    /// The server's stand-in name for a place it couldn't name is no name.
    static func nameKey(_ name: String?) -> String? {
        guard let key = fold(name), key != "unknownplace" else { return nil }
        return key
    }

    private static func fold(_ text: String?) -> String? {
        guard let text else { return nil }
        let folded = text.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil).lowercased()
        let key = String(String.UnicodeScalarView(folded.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }))
        return key.isEmpty ? nil : key
    }

    /// The same place? A shared id, or the same name at the same spot.
    static func samePlace(_ a: Venue, _ b: Venue) -> Bool {
        if !a.ids.isDisjoint(with: b.ids) { return true }
        guard let name = a.nameKey, name == b.nameKey else { return false }
        if let aLat = a.latitude, let aLng = a.longitude, let bLat = b.latitude, let bLng = b.longitude {
            return metres(aLat, aLng, bLat, bLng) <= sameSpot
        }
        if let address = a.addressKey, address == b.addressKey { return true }
        return false
    }

    /// Distance between two pins (equirectangular: plenty at this scale)
    static func metres(_ lat1: Double, _ lng1: Double, _ lat2: Double, _ lng2: Double) -> Double {
        let radius = 6_371_000.0
        let x = (lng2 - lng1) * .pi / 180 * cos((lat1 + lat2) / 2 * .pi / 180)
        let y = (lat2 - lat1) * .pi / 180
        return (x * x + y * y).squareRoot() * radius
    }

    // MARK: Grouping

    /// The groups in `rows` (any order in, the feed's order is the tie-break):
    /// each is its rows' ids newest first, two or more rows at one place.
    /// Groups come out newest first.
    static func groups(_ rows: [Row]) -> [[String]] {
        struct Open {
            var members: [Row]
            var newest: Date
            var oldest: Date
        }
        // Newest first; rows of the same moment keep the feed's order
        let ordered = rows.enumerated().sorted {
            $0.element.time != $1.element.time ? $0.element.time > $1.element.time : $0.offset < $1.offset
        }.map(\.element)
        var open: [Open] = []
        for row in ordered {
            // The newest group at this place that the row is close enough to
            if let index = open.firstIndex(where: { group in
                group.oldest.timeIntervalSince(row.time) <= window
                    && group.newest.timeIntervalSince(row.time) <= maxSpan
                    && group.members.contains { samePlace($0.venue, row.venue) }
            }) {
                open[index].members.append(row)
                open[index].oldest = row.time
            } else {
                open.append(Open(members: [row], newest: row.time, oldest: row.time))
            }
        }
        return open
            // Two or more rows at one place, whoever they are by: one person's
            // check-in and the photo they posted there are one card too (Wes,
            // 2026-12-16: "still seeing a separate … uploaded a photo … card
            // immediately below the checked in to same place")
            .filter { $0.members.count >= 2 }
            .map { $0.members.map(\.id) }
    }

    /// The feed's place groups, keyed by the id of the row that comes first
    /// in the feed (where the card sits); each group newest first.
    static func placeGroups(in activities: [Activity]) -> [String: [Activity]] {
        var byId: [String: Activity] = [:]
        var position: [String: Int] = [:]
        var rows: [Row] = []
        for (index, activity) in activities.enumerated() {
            guard byId[activity.id] == nil, let venue = venue(of: activity) else { continue }
            byId[activity.id] = activity
            position[activity.id] = index
            rows.append(Row(id: activity.id, actorId: activity.actorId, time: activity.timestamp, venue: venue))
        }
        var result: [String: [Activity]] = [:]
        for ids in groups(rows) {
            guard let anchor = ids.min(by: { (position[$0] ?? 0) < (position[$1] ?? 0) }) else { continue }
            result[anchor] = ids.compactMap { byId[$0] }
        }
        return result
    }

    /// A card of different people (a place group)? A same-person burst has
    /// one actor by construction, so this tells the two kinds of group apart.
    static func isShared(_ group: [Activity]) -> Bool {
        guard let first = group.first else { return false }
        return group.contains { $0.actorId != first.actorId }
    }
}

/// The words on a place group (Wes, 2026-12-16): who was there and where.
/// "Brittany and Wes at Finders' Coffee" / "Brittany, Wes and 2 others at
/// Finders' Coffee" on the big-group summary; "2 friends here" on the card
/// you swipe. People are counted once each, however many rows they have. Pure.
enum ActivityPlaceGroupCopy {
    struct Person: Equatable {
        let id: String
        /// nil when the row arrived without its actor
        let name: String?
    }

    /// The different people in a group, in the group's order (newest first)
    static func people(in group: [Activity]) -> [Person] {
        var seen = Set<String>()
        return group.compactMap { activity in
            seen.insert(activity.actorId).inserted
                ? Person(id: activity.actorId, name: activity.actor?.displayName)
                : nil
        }
    }

    /// The place's name as the rows have it: the first row with a real one
    static func placeName(in group: [Activity]) -> String? {
        group.first { ActivityPlaceGrouping.nameKey($0.targetName) != nil }?
            .targetName.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "Brittany and Wes" / "Brittany, Wes and Sal" / "Brittany, Wes and 2
    /// others". The viewer is "You" and leads. First names, to keep it short.
    static func names(_ people: [Person], viewerId: String?) -> String {
        var ordered = people
        if let viewerId, let mine = ordered.firstIndex(where: { $0.id == viewerId }) {
            ordered.insert(ordered.remove(at: mine), at: 0)
        }
        let shown = ordered.map { person -> String in
            if person.id == viewerId { return "You" }
            let first = person.name?.split(separator: " ").first.map(String.init)
            return first ?? "Someone"
        }
        switch shown.count {
        case 0: return "Someone"
        case 1: return shown[0]
        case 2: return "\(shown[0]) and \(shown[1])"
        case 3: return "\(shown[0]), \(shown[1]) and \(shown[2])"
        default: return "\(shown[0]), \(shown[1]) and \(shown.count - 2) others"
        }
    }

    struct Summary: Equatable {
        /// "Brittany and Wes"
        let people: String
        /// "at Finders' Coffee" ("at the same place" when no row names it)
        let place: String
        var line: String { "\(people) \(place)" }
    }

    /// The summary of a place group; nil for a same-person burst
    static func summary(of group: [Activity], viewerId: String?) -> Summary? {
        guard ActivityPlaceGrouping.isShared(group) else { return nil }
        let place = placeName(in: group).map { "at \($0)" } ?? "at the same place"
        return Summary(people: names(people(in: group), viewerId: viewerId), place: place)
    }

    /// The pill on the card you swipe: "2 friends here" / "You and a friend
    /// here" / "You and 2 friends here"; nil for a same-person burst
    static func badge(for group: [Activity], viewerId: String?) -> String? {
        guard ActivityPlaceGrouping.isShared(group) else { return nil }
        let everyone = people(in: group)
        let friends = everyone.filter { $0.id != viewerId }.count
        guard friends < everyone.count else { return "\(friends) friends here" }
        return friends == 1 ? "You and a friend here" : "You and \(friends) friends here"
    }
}
