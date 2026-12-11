import Testing
@testable import Circles_iOS

struct FirstFavoriteCopyTests {
    @Test func saversLine() {
        #expect(FirstFavoriteCopy.saversLine(count: 0, placeName: "P&P") == nil)
        #expect(FirstFavoriteCopy.saversLine(count: 1, placeName: "P&P") == "1 person also loves P&P")
        #expect(FirstFavoriteCopy.saversLine(count: 3, placeName: "P&P") == "3 people also love P&P")
    }

    @Test func rewardsLineOnlyWhenLiveAndNotOwner() {
        #expect(FirstFavoriteCopy.rewardsLine(placeName: "Bakery", rewardsLive: false, isOwner: false) == nil)
        #expect(FirstFavoriteCopy.rewardsLine(placeName: "Bakery", rewardsLive: true, isOwner: true) == nil)
        #expect(FirstFavoriteCopy.rewardsLine(placeName: "Bakery", rewardsLive: true, isOwner: false)?.hasPrefix("Bakery has FavCircles Rewards") == true)
    }

    @Test func chipsSearchPlainWords() {
        #expect(FirstFavoriteCopy.chips.count == 7)
        #expect(FirstFavoriteCopy.chips.allSatisfy { !$0.query.contains(" ") && $0.title.hasSuffix($0.query) })
    }

    @Test func homeCard() {
        #expect(FirstFavoriteCopy.homeCard(firstPlaceName: nil, ownPlaceCount: 1, goal: 3) == nil)
        #expect(FirstFavoriteCopy.homeCard(firstPlaceName: "P&P", ownPlaceCount: 0, goal: 3) == nil)
        #expect(FirstFavoriteCopy.homeCard(firstPlaceName: "P&P", ownPlaceCount: 3, goal: 3) == nil)
        #expect(FirstFavoriteCopy.homeCard(firstPlaceName: "P&P", ownPlaceCount: 1, goal: 3)?.body == "You saved P&P. Add two more places you love.")
        #expect(FirstFavoriteCopy.homeCard(firstPlaceName: "P&P", ownPlaceCount: 2, goal: 3)?.body == "You saved P&P. Add one more place you love.")
    }

    @Test func photoMapCopy() {
        #expect(FirstFavoriteCopy.photoMapHeadline(placeName: nil) == "Fill your map from your photos")
        #expect(FirstFavoriteCopy.photoMapHeadline(placeName: "P&P") == "Add more places like P&P")
    }

    @Test func fallbackHeader() {
        #expect(FirstFavoriteCopy.fallbackPeopleHeader(cityName: "Charlotte") == "People mapping Charlotte")
        #expect(FirstFavoriteCopy.fallbackPeopleHeader(cityName: " ") == "Maps worth exploring")
    }

    @Test func morePlacesTitleAndSimilarKinds() {
        #expect(FirstFavoriteCopy.morePlacesTitle(placeName: "Sal's Bakery") == "More places like Sal's Bakery")
        #expect(FirstFavoriteCopy.morePlacesTitle(placeName: nil) == "Add a few places you love")
        #expect(FirstFavoriteCopy.similarCategories(to: .cafe).first == "cafe")
        #expect(FirstFavoriteCopy.similarCategories(to: .fitness) == ["fitness", "restaurant", "cafe"])
        #expect(FirstFavoriteCopy.similarCategories(to: nil).count == 3)
    }

    @Test func nearbyStatusNamesWhereAndTheEmptySearch() {
        #expect(FirstFavoriteCopy.nearbyStatus(knowsLocation: true) == "Places near you. Tap one you love, or search for it.")
        #expect(FirstFavoriteCopy.nearbyStatus(knowsLocation: false) == "Places around Charlotte. Search for the one you love.")
        #expect(FirstFavoriteCopy.nearbyStatus(knowsLocation: true, emptyQuery: "Zzyzx") == "No places found for \u{201C}Zzyzx\u{201D}. Places near you:")
        #expect(FirstFavoriteCopy.nearbyStatus(knowsLocation: false, emptyQuery: "  ") == "Places around Charlotte. Search for the one you love.")
    }
}

/// The one-tap strip and the quiet skip (2026-12-11)
struct FirstFavoriteLovedNearbyCopyTests {
    @Test func stripCaptionAndSavedBy() {
        #expect(FirstFavoriteCopy.popularCaption(knowsLocation: true) == "LOVED NEAR YOU · TAP ONE TO SAVE IT")
        #expect(FirstFavoriteCopy.popularCaption(knowsLocation: false) == "LOVED AROUND CHARLOTTE · TAP ONE TO SAVE IT")
        #expect(FirstFavoriteCopy.savedByLine(count: 1) == "Saved by 1 person")
        #expect(FirstFavoriteCopy.savedByLine(count: 4) == "Saved by 4 people")
        #expect(FirstFavoriteCopy.skipTitle == "Not now, I'll add places later")
    }
}

/// A known venue's category relabels Add Place's made-up first line (2026-12-11)
struct KnownVenueDescriptionTests {
    @Test func firstLineFollowsOurCategory() {
        let apple = "A bar or nightlife venue in Charlotte\nPhone: +1 (980) 819-7875\nWebsite: https://woodenrobotbrewery.com"
        #expect(KnownVenueDescription.relabeled(apple, category: .cafe)
                == "A \(PlaceCategory.cafe.displayName.lowercased()) in Charlotte\nPhone: +1 (980) 819-7875\nWebsite: https://woodenrobotbrewery.com")
        // Nothing made up to relabel
        #expect(KnownVenueDescription.relabeled("Phone: 1", category: .cafe) == "Phone: 1")
        #expect(KnownVenueDescription.relabeled("Located in Charlotte", category: .cafe) == "Located in Charlotte")
    }
}
