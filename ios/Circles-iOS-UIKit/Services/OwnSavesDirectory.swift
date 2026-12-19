import Foundation
import CoreLocation

/// Every place you've saved, in every circle, for "is this tapped place
/// already one of mine?" (Wes, 2026-12-19). The map used to check only the
/// pins it was showing, so while a search ("Usps") or a hidden circle
/// (Google Imports) narrowed them, a saved post office looked unsaved and
/// Add Place ended in a dead-end "Oops". The home screen keeps this current
/// (HomeState); every map reads it. Main thread.
final class OwnSavesDirectory {
    static let shared = OwnSavesDirectory()
    init() {}

    private(set) var places: [Place] = []
    private var circleNames: [String: String] = [:]

    func update(places: [Place]) { self.places = places }

    func update(circles: [Circle]) {
        circleNames = Dictionary(circles.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
    }

    /// The save of yours at this point of interest, if any
    func existingSave(named name: String, at coordinate: CLLocationCoordinate2D) -> Place? {
        POIDuplicateMatcher.existingPlace(named: name, at: coordinate, in: places)
    }

    /// "Google Imports" for a save in that circle
    func circleName(for place: Place) -> String? {
        place.circleId.flatMap { circleNames[$0] } ?? place.circleName
    }
}
