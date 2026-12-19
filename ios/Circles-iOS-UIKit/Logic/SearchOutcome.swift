import Foundation

/// How a home search ended, for the admin dashboard's Search tab (Wes,
/// 2026-12-19: learn from searches that find nothing or that nobody taps).
/// What was typed, how many results each source had, and what kind of result
/// (if any) was tapped. No ids. Sent once per search. Pure.
struct SearchOutcome: Equatable {
    enum Tapped: String { case own, network, catalog, apple, person, none }

    var query: String
    var own = 0
    var network = 0
    var catalog = 0
    var apple = 0
    var people = 0
    var tapped: Tapped = .none
    /// The tapped place's name (never a person's)
    var tappedName: String?

    /// Worth sending: 2+ characters typed
    var isReportable: Bool { query.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2 }

    /// The counts as the search showed them
    static func counting(query: String, places: [Place], suggested: [SuggestedRow], people: Int, currentUserId: String) -> SearchOutcome {
        var outcome = SearchOutcome(query: query)
        for place in places {
            if IDNormalizer.isSameUser(place.addedBy, currentUserId) { outcome.own += 1 } else { outcome.network += 1 }
        }
        for row in suggested {
            if case .apple = row { outcome.apple += 1 } else { outcome.catalog += 1 }
        }
        outcome.people = people
        return outcome
    }

    var body: [String: Any] {
        var body: [String: Any] = [
            "query": query.trimmingCharacters(in: .whitespacesAndNewlines),
            "counts": ["own": own, "network": network, "catalog": catalog, "apple": apple, "people": people],
            "tapped": tapped.rawValue
        ]
        if let tappedName, tapped != .person { body["tappedName"] = tappedName }
        return body
    }
}
