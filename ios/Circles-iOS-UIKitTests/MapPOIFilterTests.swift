import Testing
import MapKit
@testable import Circles_iOS

/// Apple's map labels follow the category chip (Wes, 2026-12-09: Coffee
/// filtered his network's pins but Apple Maps still showed everything)
struct MapPOIFilterTests {
    @Test func allShowsEverythingApple() {
        #expect(MapPOIFilter.filter(for: .all) == nil)
    }

    @Test func coffeeShowsCafesAndBakeriesOnly() {
        let coffee = Set(MapPOIFilter.categories(for: .coffee))
        #expect(coffee == [.cafe, .bakery])
    }

    @Test func foodAndDrinksPickTheirOwn() {
        #expect(MapPOIFilter.categories(for: .food).contains(.restaurant))
        #expect(!MapPOIFilter.categories(for: .food).contains(.cafe))
        let drinks = MapPOIFilter.categories(for: .drinks)
        #expect(drinks.contains(.nightlife) && drinks.contains(.brewery) && drinks.contains(.winery))
    }

    @Test func everyChipButAllNarrowsTheMap() {
        for group in PlaceCategoryGroup.allCases where group != .all {
            #expect(MapPOIFilter.filter(for: group) != nil, "\(group)")
        }
    }
}
