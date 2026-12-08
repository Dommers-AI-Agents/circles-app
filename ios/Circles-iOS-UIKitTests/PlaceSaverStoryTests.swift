import Foundation
import Testing
@testable import Circles_iOS

/// The richer Saved by screen (2026-12-08): what each card says
struct PlaceSaverStoryTests {
    @Test func metaLineJoinsCityAndPlaceCount() {
        #expect(PlaceSaverCopy.metaLine(PlaceSaverStory(city: "Charlotte, NC", placesCount: 142)) == "Charlotte, NC · 142 places")
        #expect(PlaceSaverCopy.metaLine(PlaceSaverStory(placesCount: 1)) == "1 place")
        #expect(PlaceSaverCopy.metaLine(PlaceSaverStory(city: "Charlotte, NC", placesCount: 0)) == "Charlotte, NC")
        #expect(PlaceSaverCopy.metaLine(PlaceSaverStory(city: "  ")) == nil)
    }

    @Test func circleChipsCapWithAMoreChip() {
        let story = PlaceSaverStory(circles: [.init(id: "a", name: "Coffee"), .init(id: "b", name: "Road trips"), .init(id: "c", name: "Dates")])
        #expect(PlaceSaverCopy.circleChips(story) == ["Coffee", "Road trips", "+1"])
        #expect(PlaceSaverCopy.circleChips(PlaceSaverStory(circles: [.init(id: "a", name: "Coffee")])) == ["Coffee"])
    }

    @Test func ratingOnlyWhenInRange() {
        #expect(PlaceSaverCopy.ratingText(PlaceSaverStory(rating: 9)) == "9/10")
        #expect(PlaceSaverCopy.ratingText(PlaceSaverStory(rating: 0)) == "0/10")
        #expect(PlaceSaverCopy.ratingText(PlaceSaverStory(rating: 11)) == nil)
        #expect(PlaceSaverCopy.ratingText(PlaceSaverStory()) == nil)
    }

    @Test func savedLineReadsMidSentence() {
        let now = ISO8601DateFormatter().date(from: "2026-12-08T12:00:00Z")!
        #expect(PlaceSaverCopy.savedLine(PlaceSaverStory(savedAt: "2026-12-06T12:00:00.000Z"), now: now) == "Saved 2 days ago")
        #expect(PlaceSaverCopy.savedLine(PlaceSaverStory(savedAt: "2026-12-08T11:59:30Z"), now: now) == "Saved just now")
        #expect(PlaceSaverCopy.savedLine(PlaceSaverStory(savedAt: "garbage"), now: now) == nil)
    }

    @Test func summaryCountsYouButNotAsNetwork() {
        #expect(PlaceSaverCopy.summary(total: 1, inNetwork: 0, includesYou: true) == "Saved by you")
        #expect(PlaceSaverCopy.summary(total: 3, inNetwork: 2, includesYou: true) == "Saved by 3 people · 2 in your network")
        #expect(PlaceSaverCopy.summary(total: 1, inNetwork: 0, includesYou: false) == "Saved by 1 person")
    }

    @Test func responseDecodesStoriesAlongsideUsers() throws {
        let json = """
        {"success":true,"count":2,"totalCount":2,
         "place":{"name":"Wooden Robot","photoUrl":"https://x/p.jpg"},
         "savers":[
          {"_id":"wes","displayName":"Wes","connectionStatus":"self","circles":[{"id":"c1","name":"Coffee"}],"rating":9,"city":"Charlotte, NC","placesCount":40},
          {"_id":"sal","displayName":"Sal","connectionStatus":"none"}]}
        """.data(using: .utf8)!
        let response = try JSONDecoder().decode(PlaceSaversResponse.self, from: json)
        #expect(response.savers.map(\.id) == ["wes", "sal"])
        #expect(response.stories.count == 2)
        #expect(response.stories[0].circles.first?.name == "Coffee")
        #expect(response.stories[0].rating == 9)
        #expect(response.stories[1] == PlaceSaverStory())
        #expect(response.place?.name == "Wooden Robot")
    }

    @Test func anOlderServerStillDecodes() throws {
        let json = #"{"success":true,"count":1,"totalCount":1,"savers":[{"_id":"sal","displayName":"Sal"}]}"#.data(using: .utf8)!
        let response = try JSONDecoder().decode(PlaceSaversResponse.self, from: json)
        #expect(response.stories == [PlaceSaverStory()])
        #expect(response.place == nil)
    }
}
