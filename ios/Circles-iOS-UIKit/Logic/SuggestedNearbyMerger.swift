import Foundation
import CoreLocation

/// One row of the search overlay's nearby section: a venue from the shared
/// catalog (someone on FavCircles saved it) or one Apple Maps knows.
enum SuggestedRow {
    case global(GlobalPlace)
    case apple(Place)

    /// The row as a Place, whichever side it came from.
    var place: Place {
        switch self {
        case .global(let global): return global.toLegacyPlace()
        case .apple(let place): return place
        }
    }

    var id: String {
        switch self {
        case .global(let global): return global.id
        case .apple(let place): return place.id
        }
    }
}

/// Merges the two nearby channels into the rows under MORE NEARBY / SUGGESTED.
///
/// Anything that is really one of the person's saved places is not a
/// suggestion — it is already in PLACES. When the catalog and Apple both know
/// a venue, the catalog copy wins: it carries a real id and the social data.
/// Nearest first, a short list.
enum SuggestedNearbyMerger {
    static let cap = 8

    static func merge(global: [GlobalPlace], apple: [Place], saved: [Place],
                      from origin: CLLocation?) -> [(row: SuggestedRow, distance: CLLocationDistance?)] {
        merge(global: global, apple: apple, savedIndex: SavedPlaceIndex(saved), from: origin)
    }

    /// Same, against a saved set keyed once per change (SavedPlaceIndex).
    static func merge(global: [GlobalPlace], apple: [Place], savedIndex: SavedPlaceIndex,
                      from origin: CLLocation?) -> [(row: SuggestedRow, distance: CLLocationDistance?)] {
        let isSaved: (Place) -> Bool = { savedIndex.contains($0) }
        var rows: [SuggestedRow] = []
        var places: [Place] = []
        var keptKeys: [POIDuplicateMatcher.KeyedPlace] = []
        for g in global {
            let place = g.toLegacyPlace()
            guard !isSaved(place) else { continue }
            rows.append(.global(g)); places.append(place); keptKeys.append(.init(place))
        }
        for a in apple {
            guard !isSaved(a) else { continue }
            // Already offered by the catalog? Keep the catalog copy.
            if let coordinate = a.location?.clLocation?.coordinate {
                let key = POIDuplicateMatcher.NameKey(a.name)
                if keptKeys.contains(where: { POIDuplicateMatcher.isSearchHit(key: key, coordinate: coordinate, saved: $0) }) { continue }
            }
            rows.append(.apple(a)); places.append(a); keptKeys.append(.init(a))
        }
        // Ranked, not only near (Wes, 2026-12-19): the catalog's own groups
        // first (named for it, then a nickname, then what it is, then a close
        // spelling), each nearest first; Apple's places after ours.
        let byId = Dictionary(uniqueKeysWithValues: zip(places.map(\.id), rows))
        let sorted = DistancePlaceSorter.sorted(places, from: origin)
        let ranked = sorted.enumerated().sorted { a, b in
            let ga = group(of: byId[a.element.place.id]), gb = group(of: byId[b.element.place.id])
            return ga != gb ? ga < gb : a.offset < b.offset
        }.map(\.element)
        return ranked.prefix(cap).compactMap { entry in
            byId[entry.place.id].map { (row: $0, distance: entry.distance) }
        }
    }

    /// The order a suggestion's kind of match goes in: lower first
    static func group(of row: SuggestedRow?) -> Int {
        guard let row else { return 9 }
        switch row {
        case .global(let g):
            switch g.matchKind {
            case "name", "alias", nil: return 0
            case "kind": return 1
            case "typo": return 2
            default: return 1
            }
        case .apple: return 3
        }
    }
}
