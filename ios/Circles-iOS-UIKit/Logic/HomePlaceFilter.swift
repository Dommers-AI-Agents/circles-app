import Foundation

/// The home map's place scoping: which of the loaded places show for the
/// current people selection and category chip.
///
/// Extracted from `CirclesHomeViewController.applyFiltersToPlaces` so the
/// rules are unit tested. The controller builds a `Context` from its state
/// and the shared services; nothing in here touches a service or a view.
///
/// People selection (`selectedConnectionId`):
/// - `nil` = "Everyone": your own places, your accepted connections' and
///   everyone you follow (`everyoneAuthorIds`).
/// - `my_places_only`: places in your own circles, or in circles you own
///   that arrived via the network list.
/// - `my_connections_only`: accepted connections only.
/// - anything else: that one person.
///
/// A place is attributed to its circle's owner when the circle is known,
/// else to whoever added it (viewport-fetched places may arrive before
/// their circle metadata). Circles the owner toggled off the home map are
/// dropped first; the category chip is applied last.
struct HomePlaceFilter {
    static let myPlacesOnlyId = "my_places_only"
    static let myConnectionsOnlyId = "my_connections_only"

    struct Context: Equatable {
        var selectedConnectionId: String? = nil
        var selectedCategory: UnifiedCategory? = nil
        var currentUserId: String = ""
        /// Ids of the user's own circles.
        var ownCircleIds: Set<String> = []
        /// circleId → owner user id, for every network circle loaded.
        var networkCircleOwners: [String: String] = [:]
        /// Circles hidden from the home map (`showOnMap == false`), own or network.
        var hiddenCircleIds: Set<String> = []
        /// Origins of the user's own places they switched off the map
        /// ("photos", "google_maps", "in_app"); see MapOriginVisibility.
        var hiddenOrigins: Set<String> = []
        var acceptedConnectionUserIds: [String] = []
        var everyoneAuthorIds: Set<String> = []
    }

    private static func normalizedSet<S: Sequence>(_ ids: S) -> Set<String> where S.Element == String {
        Set(ids.compactMap { IDNormalizer.normalize($0) })
    }

    /// Circles whose owner toggled them off the home map.
    static func hiddenCircleIds(in circles: [Circle]) -> Set<String> {
        Set(circles.filter { $0.showOnMap == false }.map { $0.id })
    }

    static func excludingHiddenCircles(_ places: [Place], hiddenIds: Set<String>) -> [Place] {
        guard !hiddenIds.isEmpty else { return places }
        return places.filter { place in
            guard let circleId = place.circleId else { return true }
            return !hiddenIds.contains(circleId)
        }
    }

    /// The user's own places from origins they turned off ("From your
    /// photos" off: those pins go; others' places are never touched).
    static func excludingHiddenOrigins(_ places: [Place], hidden: Set<String>, currentUserId: String) -> [Place] {
        guard !hidden.isEmpty else { return places }
        return places.filter { place in
            guard IDNormalizer.isSameUser(place.addedBy, currentUserId) else { return true }
            return !hidden.contains(MapOriginVisibility.origin(of: place))
        }
    }

    /// Whose place a pin is on the home map: the owner of its circle when
    /// known, else who added it. The people dropdown counts by the same rule.
    static func author(of place: Place, networkCircleOwners: [String: String]) -> String? {
        if let circleId = place.circleId, let owner = networkCircleOwners[circleId] {
            return owner
        }
        return place.addedBy
    }

    /// A typed search sees your own circles even when they're hidden from
    /// the map (Wes, 2026-12-19: "search anything in the box"; the post
    /// office saved in his hidden Google Imports circle never came up).
    /// Other people's hidden circles and turned-off origins stay out.
    static func searchContext(_ context: Context) -> Context {
        var searching = context
        searching.hiddenCircleIds.subtract(context.ownCircleIds)
        return searching
    }

    static func apply(_ input: [Place], context: Context) -> [Place] {
        let places = excludingHiddenOrigins(
            excludingHiddenCircles(input, hiddenIds: context.hiddenCircleIds),
            hidden: context.hiddenOrigins, currentUserId: context.currentUserId)

        func author(of place: Place) -> String? {
            Self.author(of: place, networkCircleOwners: context.networkCircleOwners)
        }

        var scoped: [Place]
        if let connectionId = context.selectedConnectionId {
            if connectionId == myPlacesOnlyId {
                if context.ownCircleIds.isEmpty && context.networkCircleOwners.isEmpty {
                    scoped = []
                } else {
                    scoped = places.filter { place in
                        if let circleId = place.circleId, context.ownCircleIds.contains(circleId) {
                            return true
                        }
                        if let circleId = place.circleId, let owner = context.networkCircleOwners[circleId] {
                            return IDNormalizer.isSameUser(owner, context.currentUserId)
                        }
                        return false
                    }
                }
            } else if connectionId == myConnectionsOnlyId {
                // Normalise the people once, then one lookup per place. The
                // pairwise isSameUser scan was places × people normalisations
                // on every viewport fetch — 150 ms on the main thread with a
                // thousand places, the stall felt as map lag (2026-09-24).
                let connected = normalizedSet(context.acceptedConnectionUserIds)
                scoped = places.filter { place in
                    guard let who = IDNormalizer.normalize(author(of: place)) else { return false }
                    return connected.contains(who)
                }
            } else {
                let person = IDNormalizer.normalize(connectionId)
                scoped = places.filter { IDNormalizer.normalize(author(of: $0)) == person }
            }
        } else {
            let authors = normalizedSet(context.everyoneAuthorIds)
            scoped = places.filter { place in
                guard let who = IDNormalizer.normalize(author(of: place)) else { return false }
                return authors.contains(who)
            }
        }

        if let category = context.selectedCategory {
            scoped = scoped.filter { category.matches(place: $0) }
        }
        return scoped
    }
}
