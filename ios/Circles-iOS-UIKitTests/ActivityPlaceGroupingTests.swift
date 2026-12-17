import Testing
import Foundation
@testable import Circles_iOS

/// Different people's activity at one place, close in time, is one card
/// (Wes, 2026-12-16): which rows are at the same place, which join a group,
/// how the groups sit in the feed with the same-person bursts, and the words.
struct ActivityPlaceGroupingTests {
    typealias G = ActivityPlaceGrouping
    typealias FeedItem = HomeActivityFeedViewController.FeedItem

    private let base = Date(timeIntervalSince1970: 1_800_000_000)
    // Finders' Coffee, and a second branch a mile away
    private let pin = (35.2271, -80.8431)
    private let farPin = (35.2400, -80.8431)

    /// Feed is newest-first: `minutesAgo` grows down the list.
    private func activity(_ id: String, actor: String, name: String? = nil, minutesAgo: Double, type: ActivityType = .placeAdded,
                          place: String = "Finders' Coffee", target: String? = nil, targetType: String = "place",
                          global: String? = nil, placeId: String? = nil, pin: (Double, Double)? = nil,
                          address: String? = nil, photo: String? = nil) -> Activity {
        let formatter = ISO8601DateFormatter()
        var json: [String: Any] = [
            "_id": id, "type": type.rawValue, "actorId": actor, "targetType": targetType,
            // Two people's saves of one venue have different save ids
            "targetId": target ?? "save-\(id)", "targetName": place,
            "timestamp": formatter.string(from: base.addingTimeInterval(-minutesAgo * 60))
        ]
        if let name { json["actor"] = ["_id": actor, "displayName": name] }
        let metadata: [String: Any?] = ["globalPlaceId": global, "placeId": placeId, "latitude": pin?.0, "longitude": pin?.1,
                                        "placeAddress": address, "placePhoto": photo]
        json["metadata"] = metadata.compactMapValues { $0 }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try! decoder.decode(Activity.self, from: try! JSONSerialization.data(withJSONObject: json))
    }

    private func describe(_ items: [FeedItem]) -> [String] {
        items.map {
            switch $0 {
            case .single(let a): return "single:\(a.id)"
            case .group(let g): return "group:" + g.map(\.id).joined(separator: "+")
            case .groupChild(let a): return "child:\(a.id)"
            }
        }
    }

    /// The feed's rows with place grouping on
    private func rows(_ feed: [Activity], expanded: Set<String> = []) -> [String] {
        describe(HomeActivityFeedViewController.group(feed, expandedKeys: expanded, pagesSmallGroups: true,
                                                      placeGroups: G.placeGroups(in: feed)))
    }

    private func groups(_ feed: [Activity]) -> [[String]] {
        G.placeGroups(in: feed).values.map { $0.map(\.id) }.sorted { $0.joined() < $1.joined() }
    }

    // MARK: The same place

    /// The screenshot: two friends saved the same coffee shop. Their rows
    /// have different save ids and no venue id; the name and the pin match.
    @Test func twoPeoplesSavesOfOneVenueAreOneCard() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, pin: pin),
                    activity("w1", actor: "wes", minutesAgo: 40, pin: pin)]
        #expect(rows(feed) == ["group:b1+w1"])
    }

    @Test func theVenueIdMatchesWhateverElseDiffers() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, place: "Finders Coffee Co.", global: "g1"),
                    activity("w1", actor: "wes", minutesAgo: 40, type: .globalPlaceLiked, place: "Finders'", target: "photo9",
                             targetType: "global_place", global: "g1")]
        #expect(rows(feed) == ["group:b1+w1"])
    }

    /// A photo's row targets the venue; a check-in or a moment may name the
    /// same id as its place id
    @Test func aSharedPlaceIdMatchesAcrossFields() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, type: .photoUploaded, target: "v1"),
                    activity("w1", actor: "wes", minutesAgo: 30, type: .videoUploaded, place: "Unknown Place", target: "video1",
                             targetType: "moment", placeId: "v1")]
        #expect(rows(feed) == ["group:b1+w1"])
    }

    @Test func aNameAloneNeverMatches() {
        // Two branches of a chain: same name, no pins
        let noPins = [activity("b1", actor: "brittany", minutesAgo: 0, place: "Starbucks"),
                      activity("w1", actor: "wes", minutesAgo: 10, place: "Starbucks")]
        #expect(groups(noPins).isEmpty)
        // Same name, a mile apart
        let apart = [activity("b1", actor: "brittany", minutesAgo: 0, place: "Starbucks", pin: pin),
                     activity("w1", actor: "wes", minutesAgo: 10, place: "Starbucks", pin: farPin)]
        #expect(groups(apart).isEmpty)
        // One pin missing
        let onePin = [activity("b1", actor: "brittany", minutesAgo: 0, place: "Starbucks", pin: pin),
                      activity("w1", actor: "wes", minutesAgo: 10, place: "Starbucks")]
        #expect(groups(onePin).isEmpty)
    }

    @Test func theSameSpotWithAnotherNameIsAnotherPlace() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, place: "Finders' Coffee", pin: pin),
                    activity("w1", actor: "wes", minutesAgo: 10, place: "The Bar Upstairs", pin: pin)]
        #expect(groups(feed).isEmpty)
    }

    @Test func namesCompareWithoutCaseAccentsOrPunctuation() {
        #expect(G.nameKey("Finders’ Coffee") == G.nameKey("finders' coffee "))
        #expect(G.nameKey("Café Moka") == G.nameKey("CAFE MOKA"))
        #expect(G.nameKey("Unknown Place") == nil)
        #expect(G.nameKey("  ") == nil)
        #expect(G.nameKey(nil) == nil)
        // Pins a few doors apart still match; the same address does without pins
        let near = [activity("b1", actor: "brittany", minutesAgo: 0, pin: pin),
                    activity("w1", actor: "wes", minutesAgo: 10, pin: (pin.0 + 0.0005, pin.1))]
        #expect(groups(near) == [["b1", "w1"]])
        let address = [activity("b1", actor: "brittany", minutesAgo: 0, address: "1 Main St, Charlotte"),
                       activity("w1", actor: "wes", minutesAgo: 10, address: "1 main st charlotte")]
        #expect(groups(address) == [["b1", "w1"]])
    }

    @Test func distanceIsInMetres() {
        #expect(G.metres(pin.0, pin.1, pin.0, pin.1) == 0)
        let block = G.metres(pin.0, pin.1, pin.0 + 0.001, pin.1) // about 111 m
        #expect(block > 105 && block < 117)
        #expect(G.metres(pin.0, pin.1, farPin.0, farPin.1) > G.sameSpot)
    }

    // MARK: Which rows take part

    @Test func onlyRowsAboutAPlaceTakePart() {
        let place: [ActivityType] = [.placeAdded, .placeLiked, .placeCommented, .placeDiscovered, .checkIn,
                                     .photoUploaded, .videoUploaded, .globalPlaceLiked, .commentAdded]
        for type in ActivityType.allCases {
            let row = activity("x", actor: "amy", minutesAgo: 0, type: type, global: "g1", pin: pin)
            #expect((G.venue(of: row) != nil) == place.contains(type), "\(type)")
        }
        // A comment on a circle or a moment is not about a place
        #expect(G.venue(of: activity("x", actor: "amy", minutesAgo: 0, type: .commentAdded, targetType: "circle", global: "g1")) == nil)
        // A store's own post at the place never joins its visitors' card
        let feed = [activity("s1", actor: "place_g1", minutesAgo: 0, type: .venueOffer, target: "g1", global: "g1"),
                    activity("b1", actor: "brittany", minutesAgo: 5, global: "g1")]
        #expect(rows(feed) == ["single:s1", "single:b1"])
    }

    @Test func checkInsPhotosAndSavesJoinOneCard() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, type: .checkIn, pin: pin),
                    activity("w1", actor: "wes", minutesAgo: 20, type: .photoUploaded, pin: pin),
                    activity("s1", actor: "sal", minutesAgo: 90, type: .placeAdded, pin: pin)]
        #expect(rows(feed) == ["group:b1+w1+s1"])
    }

    @Test func onePersonsRowsAtOnePlaceAreOneCardToo() {
        // A check-in and the photo posted there, hours apart: one card, with
        // none of the "friends here" wording (it is one person)
        let feed = [activity("a1", actor: "amy", minutesAgo: 0, type: .checkIn, global: "g1"),
                    activity("a2", actor: "amy", minutesAgo: 10, type: .photoUploaded, global: "g1"),
                    activity("a3", actor: "amy", minutesAgo: 200, type: .placeLiked, global: "g1")]
        #expect(groups(feed) == [["a1", "a2", "a3"]])
        #expect(rows(feed) == ["group:a1+a2+a3"])
        #expect(!G.isShared(feed))
        #expect(ActivityPlaceGroupCopy.badge(for: feed, viewerId: nil) == nil)
        #expect(G.isShared(feed + [activity("b1", actor: "bob", minutesAgo: 300, global: "g1")]))
        #expect(!G.isShared([]))
    }

    // MARK: The window

    @Test func neighboursUpToSixHoursApartJoin() {
        let within = [activity("b1", actor: "brittany", minutesAgo: 0, global: "g1"),
                      activity("w1", actor: "wes", minutesAgo: 360, global: "g1")]
        #expect(groups(within) == [["b1", "w1"]])
        let beyond = [activity("b1", actor: "brittany", minutesAgo: 0, global: "g1"),
                      activity("w1", actor: "wes", minutesAgo: 361, global: "g1")]
        #expect(groups(beyond).isEmpty)
    }

    @Test func theGapIsBetweenNeighboursAndTheWholeGroupCoversADayAtMost() {
        // Each five hours after the last: a chain, until a day has passed
        let feed = (0...6).map { activity("r\($0)", actor: $0.isMultiple(of: 2) ? "amy" : "bob", minutesAgo: Double($0) * 300, global: "g1") }
        // r0…r4 cover 20 hours; r5 (25 hours after r0) starts the next card with r6
        #expect(groups(feed) == [["r0", "r1", "r2", "r3", "r4"], ["r5", "r6"]])
    }

    // MARK: In the feed

    @Test func rowsNeedNotBeNeighboursAndTheCardSitsAtItsNewestRow() {
        let feed = [activity("x1", actor: "xavier", minutesAgo: 0, place: "Elsewhere", global: "g9"),
                    activity("b1", actor: "brittany", minutesAgo: 10, global: "g1"),
                    activity("y1", actor: "yara", minutesAgo: 20, type: .circleCreated, targetType: "circle"),
                    activity("z1", actor: "zed", minutesAgo: 30, place: "Third Place", global: "g8"),
                    activity("w1", actor: "wes", minutesAgo: 120, global: "g1"),
                    activity("q1", actor: "quinn", minutesAgo: 130, place: "Fourth", global: "g7")]
        #expect(rows(feed) == ["single:x1", "group:b1+w1", "single:y1", "single:z1", "single:q1"])
    }

    /// Place groups are taken out first; same-person bursts are made from
    /// what remains. Nothing is shown twice, nothing is dropped.
    @Test func composesWithSamePersonBursts() {
        // Brittany saves four places in ten minutes; Wes saved one of them earlier
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, place: "One", global: "g1"),
                    activity("b2", actor: "brittany", minutesAgo: 2, place: "Finders' Coffee", global: "gF"),
                    activity("b3", actor: "brittany", minutesAgo: 4, place: "Three", global: "g3"),
                    activity("b4", actor: "brittany", minutesAgo: 6, place: "Four", global: "g4"),
                    activity("w1", actor: "wes", minutesAgo: 90, place: "Finders' Coffee", global: "gF")]
        let out = rows(feed)
        // Her burst stays one card (a place card inside it doesn't break it),
        // then the card they share
        #expect(out == ["group:b1+b3+b4", "group:b2+w1"])
        let shown = out.flatMap { $0.split(separator: ":")[1].split(separator: "+").map(String.init) }
        #expect(shown.sorted() == feed.map(\.id).sorted())
    }

    @Test func aBurstEntirelyAtThePlaceJoinsThePlaceCard() {
        // Brittany checks in and posts two photos; Wes saved the place that morning
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, type: .photoUploaded, global: "g1"),
                    activity("b2", actor: "brittany", minutesAgo: 1, type: .photoUploaded, global: "g1"),
                    activity("b3", actor: "brittany", minutesAgo: 5, type: .checkIn, global: "g1"),
                    activity("w1", actor: "wes", minutesAgo: 200, global: "g1")]
        #expect(rows(feed) == ["group:b1+b2+b3+w1"])
    }

    @Test func twoPlacesAtOnceAreTwoCards() {
        let feed = [activity("a1", actor: "amy", minutesAgo: 0, place: "One", global: "g1"),
                    activity("b1", actor: "bob", minutesAgo: 1, place: "Two", global: "g2"),
                    activity("a2", actor: "amy", minutesAgo: 62, place: "Two", global: "g2"),
                    activity("b2", actor: "bob", minutesAgo: 63, place: "One", global: "g1")]
        #expect(rows(feed) == ["group:a1+b2", "group:b1+a2"])
    }

    @Test func withoutPlaceGroupsTheFeedIsAsBefore() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 0, type: .checkIn, global: "g1"),
                    activity("b2", actor: "brittany", minutesAgo: 5, global: "g2"),
                    activity("w1", actor: "wes", minutesAgo: 10, global: "g1"),
                    activity("b3", actor: "brittany", minutesAgo: 20, global: "g3")]
        let before = describe(HomeActivityFeedViewController.group(feed, expandedKeys: [], pagesSmallGroups: true))
        let off = describe(HomeActivityFeedViewController.group(feed, expandedKeys: [], pagesSmallGroups: true, placeGroups: [:]))
        #expect(off == before)
        #expect(before == ["single:b1", "single:b2", "single:w1", "single:b3"])
        #expect(rows(feed) == ["group:b1+w1", "group:b2+b3"])
    }

    /// A row arriving on the stream joins the card already there: the card
    /// moves to the top, keyed by its new first row
    @Test func aLiveRowJoinsTheGroupAlreadyThere() {
        let onScreen = [activity("x1", actor: "xavier", minutesAgo: 10, place: "Elsewhere", global: "g9"),
                        activity("b1", actor: "brittany", minutesAgo: 30, global: "g1"),
                        activity("w1", actor: "wes", minutesAgo: 60, global: "g1")]
        #expect(rows(onScreen) == ["single:x1", "group:b1+w1"])
        let arrived = [activity("s1", actor: "sal", minutesAgo: 0, type: .checkIn, global: "g1")] + onScreen
        #expect(rows(arrived) == ["group:s1+b1+w1", "single:x1"])
        // …and one arriving makes a card of a row that stood alone
        let alone = [activity("b1", actor: "brittany", minutesAgo: 30, global: "g1")]
        #expect(rows([activity("s1", actor: "sal", minutesAgo: 0, global: "g1")] + alone) == ["group:s1+b1"])
    }

    @Test func deletingARowLeavesTheRestOfTheCardOrASingleRow() {
        let three = [activity("s1", actor: "sal", minutesAgo: 0, global: "g1"),
                     activity("b1", actor: "brittany", minutesAgo: 30, global: "g1"),
                     activity("w1", actor: "wes", minutesAgo: 60, global: "g1")]
        #expect(rows(three.filter { $0.id != "s1" }) == ["group:b1+w1"])
        #expect(rows(three.filter { $0.id == "w1" }) == ["single:w1"])
    }

    @Test func aBigPlaceGroupOpensIntoItsRows() {
        let feed = (0..<6).map { activity("r\($0)", actor: "u\($0)", minutesAgo: Double($0) * 10, global: "g1") }
        #expect(ActivityGroupLayout.layout(count: feed.count, enabled: true) == .expandable)
        #expect(rows(feed) == ["group:r0+r1+r2+r3+r4+r5"])
        #expect(rows(feed, expanded: ["r0"]) == ["group:r0+r1+r2+r3+r4+r5"] + feed.map { "child:\($0.id)" })
        // Five or fewer is the card you swipe: never rows under it
        #expect(rows(Array(feed.prefix(5)), expanded: ["r0"]) == ["group:r0+r1+r2+r3+r4"])
    }

    @Test func sameTimeRowsKeepTheFeedsOrderAndADuplicateRowCountsOnce() {
        let feed = [activity("b1", actor: "brittany", minutesAgo: 5, global: "g1"),
                    activity("w1", actor: "wes", minutesAgo: 5, global: "g1"),
                    activity("b1", actor: "brittany", minutesAgo: 5, global: "g1")]
        #expect(groups(feed) == [["b1", "w1"]])
        #expect(G.placeGroups(in: feed).keys.sorted() == ["b1"])
    }

    // MARK: Hearts

    /// The one-heart-for-a-burst rule is for one person's burst; a place
    /// group is told apart so its summary has no heart of its own
    @Test func aPlaceGroupIsNotAGroupHeartTarget() {
        let shared = [activity("b1", actor: "brittany", minutesAgo: 0, global: "g1"),
                      activity("w1", actor: "wes", minutesAgo: 30, global: "g1")]
        #expect(G.isShared(shared))
        #expect(ActivityPlaceGroupCopy.summary(of: shared, viewerId: nil) != nil)
        let burst = [activity("b1", actor: "brittany", minutesAgo: 0, global: "g1"),
                     activity("b2", actor: "brittany", minutesAgo: 30, global: "g2")]
        #expect(!G.isShared(burst))
        #expect(ActivityPlaceGroupCopy.summary(of: burst, viewerId: nil) == nil)
        #expect(ActivityPlaceGroupCopy.badge(for: burst, viewerId: nil) == nil)
    }

    // MARK: The words

    private func crowd(_ names: [String]) -> [Activity] {
        names.enumerated().map { activity("r\($0.offset)", actor: $0.element.lowercased(), name: $0.element,
                                          minutesAgo: Double($0.offset), global: "g1") }
    }

    @Test func theSummaryNamesThePeopleAndThePlace() {
        typealias C = ActivityPlaceGroupCopy
        #expect(C.summary(of: crowd(["Brittany R", "Wes Sgroi"]), viewerId: nil)?.line == "Brittany and Wes at Finders' Coffee")
        #expect(C.summary(of: crowd(["Brittany", "Wes", "Sal"]), viewerId: nil)?.line == "Brittany, Wes and Sal at Finders' Coffee")
        #expect(C.summary(of: crowd(["Brittany", "Wes", "Sal", "Amy"]), viewerId: nil)?.line == "Brittany, Wes and 2 others at Finders' Coffee")
        // People count once however many rows they have
        let twice = crowd(["Brittany", "Wes"]) + [activity("r9", actor: "brittany", name: "Brittany", minutesAgo: 9, global: "g1")]
        #expect(C.summary(of: twice, viewerId: nil)?.people == "Brittany and Wes")
        // You lead, as "You"
        #expect(C.summary(of: crowd(["Brittany", "Wes", "Sal"]), viewerId: "wes")?.line == "You, Brittany and Sal at Finders' Coffee")
        // A row that arrived without its actor
        let nameless = [activity("b1", actor: "brittany", name: "Brittany", minutesAgo: 0, global: "g1"),
                        activity("w1", actor: "wes", minutesAgo: 1, global: "g1")]
        #expect(C.summary(of: nameless, viewerId: nil)?.people == "Brittany and Someone")
    }

    @Test func thePlaceNameComesFromARowThatHasOne() {
        typealias C = ActivityPlaceGroupCopy
        let feed = [activity("w1", actor: "wes", minutesAgo: 0, type: .videoUploaded, place: "Unknown Place", targetType: "moment", placeId: "v1"),
                    activity("b1", actor: "brittany", minutesAgo: 5, type: .photoUploaded, place: " Finders' Coffee ", target: "v1")]
        #expect(C.placeName(in: feed) == "Finders' Coffee")
        #expect(C.summary(of: feed, viewerId: nil)?.place == "at Finders' Coffee")
        let unnamed = [activity("w1", actor: "wes", minutesAgo: 0, place: "Unknown Place", global: "g1"),
                       activity("b1", actor: "brittany", minutesAgo: 5, place: "", global: "g1")]
        #expect(C.summary(of: unnamed, viewerId: nil)?.place == "at the same place")
    }

    @Test func thePillCountsFriends() {
        typealias C = ActivityPlaceGroupCopy
        #expect(C.badge(for: crowd(["Brittany", "Wes"]), viewerId: nil) == "2 friends here")
        #expect(C.badge(for: crowd(["Brittany", "Wes", "Sal"]), viewerId: "nobody") == "3 friends here")
        #expect(C.badge(for: crowd(["Brittany", "Wes"]), viewerId: "wes") == "You and a friend here")
        #expect(C.badge(for: crowd(["Brittany", "Wes", "Sal"]), viewerId: "wes") == "You and 2 friends here")
    }

    @Test func aPlaceGroupWithNoPicturesIsAPosterNamingThem() {
        let style = ActivityRowStyle.style(group: crowd(["Brittany", "Wes"]))
        #expect(style == .hero(.poster(.init(symbol: "person.2.fill", title: "Brittany and Wes at Finders' Coffee",
                                             detail: nil, chip: "2 activities", tint: .brand))))
    }

    // MARK: The card

    /// The card you swipe says its pages are different people at one place;
    /// one person's burst and a single activity carry no pill
    @MainActor @Test func thePagedCardShowsThePillOnlyForAPlaceGroup() {
        let cell = ActivityHeroCell(style: .default, reuseIdentifier: ActivityHeroCell.identifier)
        cell.frame = CGRect(x: 0, y: 0, width: 390, height: 400)
        let shared = crowd(["Brittany", "Wes"])
        cell.configure(pages: shared, index: 0)
        cell.setSharedPlace(ActivityPlaceGroupCopy.badge(for: shared, viewerId: nil))
        cell.layoutIfNeeded()
        #expect(cell.sharedPlacePill.isHidden == false)
        #expect(cell.sharedPlacePill.text == "2 friends here")
        // Under the page's own chip ("Saved"), inside the picture
        #expect(cell.sharedPlacePill.frame.minY > 30)
        #expect(cell.sharedPlacePill.frame.minX == 12)
        // Each page is its own person's activity
        #expect(cell.currentActivity?.id == "r0")
        cell.turnPage(forward: true)
        #expect(cell.currentActivity?.actorId == "wes")
        #expect(cell.sharedPlacePill.isHidden == false)

        // The same cell reused for one person's burst, then a single activity
        let burst = [activity("a1", actor: "amy", minutesAgo: 0, global: "g1"), activity("a2", actor: "amy", minutesAgo: 5, global: "g2")]
        cell.configure(pages: burst, index: 0)
        cell.setSharedPlace(ActivityPlaceGroupCopy.badge(for: burst, viewerId: nil))
        #expect(cell.sharedPlacePill.isHidden)
        cell.configure(pages: shared, index: 0)
        cell.setSharedPlace("2 friends here")
        cell.configure(activity: shared[0], hero: .poster(ActivityRowStyle.poster(for: shared[0])))
        #expect(cell.sharedPlacePill.isHidden)
        cell.prepareForReuse()
        #expect(cell.sharedPlacePill.isHidden)
    }
}
