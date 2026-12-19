import Foundation
import CoreLocation

/// The order of the PLACES rows in a search (Wes, 2026-12-19): places named
/// for the query first; within that, your own saves, then your network's;
/// then the places that only matched by what they are or their notes, in the
/// same order; nearest first inside each. Pure.
enum SearchResultRanker {
    struct Ranked {
        let place: Place
        let distance: CLLocationDistance?
    }

    static func rank(_ places: [Place], query: String, currentUserId: String, from reference: CLLocation?) -> [Ranked] {
        let entries = DistancePlaceSorter.sorted(places, from: reference)
        func bucket(_ place: Place) -> Int {
            let named = Place.name(place.name, matches: query) ? 0 : 2
            let mine = IDNormalizer.isSameUser(place.addedBy, currentUserId) ? 0 : 1
            return named + mine
        }
        return entries.enumerated()
            .sorted { a, b in
                let ba = bucket(a.element.place), bb = bucket(b.element.place)
                return ba != bb ? ba < bb : a.offset < b.offset
            }
            .map { Ranked(place: $0.element.place, distance: $0.element.distance) }
    }
}
