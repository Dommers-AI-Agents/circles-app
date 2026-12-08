import Testing
@testable import Circles_iOS

struct BrowseCopyTests {
    private func city(_ name: String, _ count: Int) -> BrowseCityNode {
        BrowseCityNode(city: name, cityKey: name.lowercased(), count: count)
    }

    @Test func citiesLineListsBiggestFirstAndCountsTheRest() {
        let cities = [city("Asheville", 3), city("Charlotte", 40), city("Boone", 1), city("Raleigh", 7), city("Davidson", 2)]
        #expect(BrowseCopy.citiesLine(cities) == "Charlotte, Raleigh, Asheville +2 more")
    }

    @Test func citiesLineShowsAllWhenFew() {
        #expect(BrowseCopy.citiesLine([city("Charlotte", 4)]) == "Charlotte")
        #expect(BrowseCopy.citiesLine([]) == nil)
    }

    @Test func summarySaysPlacesAndRegions() {
        #expect(BrowseCopy.summary(places: 142, regions: 6) == "142 places across 6 regions")
        #expect(BrowseCopy.summary(places: 1, regions: 1) == "1 place across 1 region")
        #expect(BrowseCopy.summary(places: 0, regions: 0) == nil)
    }
}
