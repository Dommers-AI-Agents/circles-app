import Testing
import Foundation
@testable import Circles_iOS

/// Wes, 2026-12-19: "Usps" never found the post office saved as "United
/// States Postal Service", and saving it again ended in a dead-end "Oops".
struct SearchInitialsAndDuplicateTests {
    private func place(_ name: String, circleId: String? = nil, category: PlaceCategory = .service) -> Place {
        Place(id: name, name: name, description: nil, address: "201 N McDowell St", location: nil, website: nil, phone: nil,
              googlePlaceId: nil, photos: nil, videos: nil, category: category, customCategoryId: nil,
              subcategory: nil, rating: nil, userRatingsTotal: nil, notes: nil, privateNotes: nil,
              publicNotes: nil, tags: nil, reviews: nil, openingHours: nil, priceLevel: nil, likes: nil,
              likesCount: nil, commentsCount: nil, circleId: circleId, addedBy: "me", addedByUser: nil,
              privacy: .public, createdAt: Date(), updatedAt: Date())
    }

    @Test func initialsFollowTheServersRule() {
        #expect(NameInitials.initials(of: "United States Postal Service") == ["usps"])
        #expect(NameInitials.initials(of: "The Home Depot") == ["thd", "hd"].filter { $0.count >= 3 })
        #expect(NameInitials.initials(of: "Bank of America") == ["boa"])
        #expect(NameInitials.initials(of: "Starbucks").isEmpty)
    }

    @Test func usps_findsTheUnitedStatesPostalService() {
        let usps = place("United States Postal Service")
        #expect(usps.matches(searchQuery: "Usps"))
        #expect(usps.matches(searchQuery: "U.S.P.S."))
        #expect(Place.name("United States Postal Service", matches: "usps"))
        // Part of the initials doesn't: "tea" must not find every T-E-A place
        #expect(!usps.matches(searchQuery: "usp"))
        #expect(!place("Tavern East Atrium Grill").matches(searchQuery: "tea")) // initials teag: only the whole of them counts
        #expect(!place("Tavern East Atrium").matches(searchQuery: "pizza"))
        let hits = SavedPlaceMatcher.matches("usps", in: [usps, place("Starbucks")],
                                             name: \.name, address: \.address, key: \.id)
        #expect(hits.map(\.name) == ["United States Postal Service"])
    }

    @Test func aSearchSeesYourOwnHiddenCircles() {
        var c = HomePlaceFilter.Context()
        c.currentUserId = "me"
        c.selectedConnectionId = HomePlaceFilter.myPlacesOnlyId
        c.ownCircleIds = ["imports", "charlotte"]
        c.hiddenCircleIds = ["imports", "someoneElses"]
        let searching = HomePlaceFilter.searchContext(c)
        #expect(searching.hiddenCircleIds == ["someoneElses"])
        let found = HomePlaceFilter.apply([place("United States Postal Service", circleId: "imports")], context: searching)
        #expect(found.count == 1)
        #expect(HomePlaceFilter.apply([place("United States Postal Service", circleId: "imports")], context: c).isEmpty)
    }

    @Test func alreadySavedOffersMoveAlsoAddOrOpen() {
        let dup = PlaceDuplicate(placeId: "p1", placeName: "United States Postal Service", circleId: "imports", circleName: "Google Imports")
        let choices = dup.choices(targetCircleId: "charlotte", targetCircleName: "Charlotte NC")
        #expect(choices == [.move(toCircle: "Charlotte NC"), .alsoAdd(toCircle: "Charlotte NC"), .open])
        #expect(PlaceDuplicate.title(choices[0]) == "Move to Charlotte NC")
        #expect(dup.summary == "You already have \"United States Postal Service\" in Google Imports.")
        // Saving it to the circle it's already in: only open it
        #expect(dup.choices(targetCircleId: "imports", targetCircleName: "Google Imports") == [.open])
        // No circle known: nothing to move from
        let loose = PlaceDuplicate(placeId: "p1", placeName: nil, circleId: nil, circleName: nil)
        #expect(loose.choices(targetCircleId: "charlotte", targetCircleName: nil) == [.alsoAdd(toCircle: "this circle"), .open])
    }

    @Test func theServersDuplicateAnswerSurvivesTheErrorMapping() throws {
        let body = #"{"success":false,"code":"DUPLICATE_PLACE","existingPlaceId":"p1","existingPlaceName":"United States Postal Service","existingCircleId":"imports","existingCircleName":"Google Imports","message":"You already have United States Postal Service in Google Imports"}"#
        let mapped = PlaceError.duplicate(try #require(PlaceDuplicate.from(json: Data(body.utf8))))
        #expect(PlaceDuplicate.from(mapped)?.circleName == "Google Imports")
        #expect(mapped.errorDescription == "You already have \"United States Postal Service\" in Google Imports.")
    }

    @Test func aSaveTheServerCallsADuplicateComesBackAsOne() {
        let api = FakeAPIClient()
        let body = #"{"success":false,"code":"DUPLICATE_PLACE","existingPlaceId":"p1","existingPlaceName":"United States Postal Service","existingCircleId":"imports","existingCircleName":"Google Imports","message":"You already have United States Postal Service in Google Imports"}"#
        api.error = .httpError(400, Data(body.utf8))
        var received: Error?
        PlaceService(api: api).movePlaceToCircle(placeId: "p2", targetCircleId: "charlotte") { result in
            if case .failure(let error) = result { received = error }
        }
        #expect(received.flatMap(PlaceDuplicate.from)?.circleName == "Google Imports")
    }
}

