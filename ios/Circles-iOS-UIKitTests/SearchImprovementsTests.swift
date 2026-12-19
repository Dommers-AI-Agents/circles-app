import Testing
import Foundation
import CoreLocation
@testable import Circles_iOS

/// "Search anything in the box", free, our own algorithm (Wes, 2026-12-19):
/// nicknames, ranking, learning from misses, a store's other names.
struct SearchImprovementsTests {
    private func place(_ name: String, lat: Double = 35.22, lng: Double = -80.85, addedBy: String = "me") -> Place {
        Place(id: name, name: name, description: nil, address: "", location: GeoLocation(type: "Point", coordinates: [lng, lat]), website: nil, phone: nil,
              googlePlaceId: nil, photos: nil, videos: nil, category: .service, customCategoryId: nil, subcategory: nil, rating: nil, userRatingsTotal: nil,
              notes: nil, privateNotes: nil, publicNotes: nil, tags: ["mail"], reviews: nil, openingHours: nil, priceLevel: nil, likes: nil, likesCount: nil, commentsCount: nil,
              circleId: "c", addedBy: addedBy, addedByUser: nil, privacy: .public, createdAt: Date(), updatedAt: Date())
    }

    private func global(_ id: String, lat: Double, matchKind: String?) throws -> GlobalPlace {
        var json: [String: Any] = [
            "_id": id, "name": id, "address": "", "category": "service",
            "location": ["type": "Point", "coordinates": [-80.85, lat]],
            "userContributions": ["totalPhotos": 0, "totalVideos": 0, "totalReviews": 0, "contributors": []],
            "totalCircleReferences": 1, "totalUserReferences": 1, "lastActivityAt": "2026-12-01T00:00:00.000Z",
            "dataCompleteness": 1, "qualityScore": 1, "createdAt": "2026-12-01T00:00:00.000Z", "updatedAt": "2026-12-01T00:00:00.000Z"
        ]
        if let matchKind { json["matchKind"] = matchKind }
        return try APIService.makeResponseDecoder().decode(GlobalPlace.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func theNicknameListMatchesTheServers() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("backend/config/placeAliases.json")
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
        let server = try #require(json?["aliases"] as? [String: String])
        #expect(server == PlaceAliases.table, "ios Logic/PlaceAliases.swift and backend/config/placeAliases.json differ")
    }

    @Test func aNicknameFindsTheRealName() {
        #expect(PlaceAliases.expand("BofA") == "bank of america")
        #expect(PlaceAliases.expand("pizza") == nil)
        #expect(place("Bank of America").matches(searchQuery: "bofa"))
        #expect(place("Chick-fil-A").matches(searchQuery: "chikfila"))
        #expect(place("Trader Joe's").matches(searchQuery: "TJs"))
        #expect(!place("Bank Street Deli").matches(searchQuery: "bofa"))
    }

    @Test func namedForItBeforeOnlyIsOne_yoursBeforeYourNetworks_thenNearest() {
        let me = CLLocation(latitude: 35.22, longitude: -80.85)
        let places = [
            place("Corner Shop", lat: 35.2201, addedBy: "sal"),         // matches by tag only, near, a friend's
            place("Mail Room", lat: 35.30, addedBy: "sal"),             // named, far, a friend's
            place("Mail Depot", lat: 35.40, addedBy: "me"),             // named, farther, yours
            place("Mail Plus", lat: 35.21, addedBy: "me")               // named, near, yours
        ]
        let ranked = SearchResultRanker.rank(places, query: "mail", currentUserId: "me", from: me).map(\.place.name)
        #expect(ranked == ["Mail Plus", "Mail Depot", "Mail Room", "Corner Shop"])
    }

    @Test func catalogMatchesKeepTheirOrderAndAppleComesAfter() throws {
        let me = CLLocation(latitude: 35.22, longitude: -80.85)
        let typo = try global("Typo Near", lat: 35.2201, matchKind: "typo")
        let kind = try global("Kind Mid", lat: 35.221, matchKind: "kind")
        let named = try global("Named Far", lat: 35.30, matchKind: "name")
        let apple = place("Apple Nearest", lat: 35.22001)
        let rows = SuggestedNearbyMerger.merge(global: [typo, kind, named], apple: [apple], saved: [], from: me)
        #expect(rows.map { $0.row.id } == ["Named Far", "Kind Mid", "Typo Near", "Apple Nearest"])
    }

    @Test func aSearchReportCountsEachSourceAndKeepsNoPersonsName() {
        var outcome = SearchOutcome.counting(query: "usps", places: [place("A"), place("B", addedBy: "sal")],
                                             suggested: [.apple(place("US Post Office"))], people: 2, currentUserId: "me")
        let counts: [Int] = [outcome.own, outcome.network, outcome.catalog, outcome.apple, outcome.people]
        #expect(counts == [1, 1, 0, 1, 2])
        outcome.tapped = .person
        outcome.tappedName = "Brittany R"
        #expect(outcome.body["tappedName"] as? String == nil)
        #expect(outcome.body["tapped"] as? String == "person")
        #expect(!SearchOutcome(query: "u").isReportable)
    }

    @Test func aStoresOtherNamesAreCleaned() {
        #expect(StoreAliasesText.parse(" The Robot , the robot,\nWR Coffee, x") == ["The Robot", "WR Coffee"])
        #expect(StoreAliasesText.display([]).hasPrefix("Add names"))
        #expect(StoreAliasesText.display(["The Robot"]) == "The Robot")
    }

    @Test func brunchFindsPlacesThatServeIt() {
        var diner = place("Toast City Diner")
        diner.serves = PlaceServes(breakfast: true, brunch: true, lunch: nil, dinner: nil, beer: false, wine: nil, vegetarian: nil)
        #expect(diner.matches(searchQuery: "brunch"))
        #expect(!diner.matches(searchQuery: "beer"))
        #expect(!place("Bank of America").matches(searchQuery: "brunch"))
    }
}
