import Foundation
import MapKit

/// Which of Apple's own map places (the labels under our pins) to show for
/// the map's category chip (Wes, 2026-12-09: "filtered for coffee, my
/// network places filter but Apple Maps does not"). Coffee shows Apple's
/// cafés and bakeries, Food its restaurants, and so on.
///
/// The table is `AppleMapItemFormFill.mapping(forPOICategory:)`, the same
/// one that decides a place's category when you add it from Apple Maps, so
/// a place Apple shows under Coffee becomes a Coffee place when you tap it.
enum MapPOIFilter {

    /// nil = show everything Apple has (the "All" chip).
    static func filter(for group: PlaceCategoryGroup) -> MKPointOfInterestFilter? {
        guard group != .all else { return nil }
        let included = categories(for: group)
        return included.isEmpty ? .excludingAll : MKPointOfInterestFilter(including: included)
    }

    /// Apple's categories that land in this group when added.
    static func categories(for group: PlaceCategoryGroup) -> [MKPointOfInterestCategory] {
        guard group != .all else { return [] }
        return allAppleCategories.filter { apple in
            guard let mapped = AppleMapItemFormFill.mapping(forPOICategory: apple) else { return false }
            return group.matches(mapped.category.rawValue)
        }
    }

    /// Every category Apple has on this iOS version (the type isn't CaseIterable).
    static var allAppleCategories: [MKPointOfInterestCategory] {
        var all: [MKPointOfInterestCategory] = [
            .airport, .amusementPark, .aquarium, .atm, .bakery, .bank, .beach, .brewery,
            .cafe, .campground, .carRental, .evCharger, .fireStation, .fitnessCenter,
            .foodMarket, .gasStation, .hospital, .hotel, .laundry, .library, .marina,
            .movieTheater, .museum, .nationalPark, .nightlife, .park, .parking, .pharmacy,
            .police, .postOffice, .publicTransport, .restaurant, .restroom, .school,
            .stadium, .store, .theater, .university, .winery, .zoo
        ]
        if #available(iOS 18.0, *) {
            all += [
                .animalService, .automotiveRepair, .baseball, .basketball, .beauty, .bowling,
                .castle, .conventionCenter, .distillery, .fairground, .fishing, .fortress,
                .golf, .goKart, .hiking, .kayaking, .landmark, .mailbox, .miniGolf,
                .musicVenue, .nationalMonument, .planetarium, .rockClimbing, .rvPark,
                .skatePark, .skating, .skiing, .soccer, .spa, .surfing,
                .swimming, .tennis, .volleyball
            ]
        }
        return all
    }
}
