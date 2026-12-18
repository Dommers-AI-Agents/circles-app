import Testing
import Foundation
@testable import Circles_iOS

/// The "•••" on an Activity card, the visit-count words and the live refresh
/// with folded visits (Wes, 2026-12-18, after Brittany's feedback).
struct ActivityCardMenuTests {
    typealias M = ActivityCardMenu

    private func activity(_ id: String = "a1", type: ActivityType = .checkIn, actor: String = "wes", name: String? = "Wes Sgroi",
                          place: String = "YMCA", global: String? = "ymca", placeId: String? = "save-ymca",
                          chain: [String: Any]? = nil) -> Activity {
        var json: [String: Any] = [
            "_id": id, "type": type.rawValue, "actorId": actor, "targetType": type == .checkIn ? "check_in" : "place",
            "targetId": "t-\(id)", "targetName": place, "timestamp": "2026-12-18T15:00:00Z"
        ]
        if let name { json["actor"] = ["_id": actor, "displayName": name] }
        var meta: [String: Any] = [:]
        if let global { meta["globalPlaceId"] = global }
        if let placeId { meta["placeId"] = placeId }
        if let chain { meta["visitChain"] = chain }
        json["metadata"] = meta
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try! decoder.decode(Activity.self, from: try! JSONSerialization.data(withJSONObject: json))
    }

    @Test func someoneElsesCheckInOffersTheFullMenu() {
        let actions = M.actions(for: activity(), viewerId: "brittany")
        #expect(actions == [
            .savePlace, .sharePlace,
            .fewerVisits(person: "Wes", place: "YMCA"), .fewerCheckIns(person: "Wes"),
            .mutePerson(person: "Wes"), .hide, .report
        ])
        #expect(M.title(.fewerVisits(person: "Wes", place: "YMCA")) == "Show fewer of Wes's check-ins at YMCA")
        #expect(M.title(.mutePerson(person: "Wes")) == "Mute Wes's activity")
    }

    @Test func aNewPlaceHasNoCheckInChoices() {
        let actions = M.actions(for: activity(type: .placeAdded), viewerId: "brittany")
        #expect(actions == [.savePlace, .sharePlace, .mutePerson(person: "Wes"), .hide, .report])
    }

    @Test func yourOwnCardIsShareAndDelete() {
        #expect(M.actions(for: activity(), viewerId: "wes") == [.sharePlace, .delete])
    }

    @Test func aStoresPostCanOnlyBeHidden() {
        let post = activity(type: .venueAnnouncement, actor: "place_g1", name: "Rhino Market", global: nil, placeId: nil)
        #expect(M.actions(for: post, viewerId: "brittany") == [.hide])
    }

    @Test func eachChoiceMutesWhatItSays() {
        let card = activity()
        let visits = M.muteRequest(.fewerVisits(person: "Wes", place: "YMCA"), activity: card)
        #expect(visits == FeedMuteRequest(kind: .visits, actorId: "wes", placeKey: "ymca", placeName: "YMCA"))
        #expect(M.muteRequest(.hide, activity: card) == FeedMuteRequest(kind: .activity, actorId: "wes", activityId: "a1"))
        #expect(M.muteRequest(.savePlace, activity: card) == nil)

        // Which rows leave the feed
        let rhino = activity("a2", place: "Rhino", global: "rhino", placeId: "save-rhino")
        let save = activity("a3", type: .placeAdded)
        let sal = activity("a4", actor: "sal")
        #expect(M.isMuted(card, by: visits!))
        #expect(!M.isMuted(rhino, by: visits!))
        #expect(!M.isMuted(save, by: visits!))
        #expect(!M.isMuted(sal, by: visits!))
        let checkIns = FeedMuteRequest(kind: .checkIns, actorId: "wes")
        #expect(M.isMuted(rhino, by: checkIns) && !M.isMuted(save, by: checkIns))
        let person = FeedMuteRequest(kind: .person, actorId: "wes")
        #expect(M.isMuted(save, by: person) && !M.isMuted(sal, by: person))
    }

    @Test func visitWords() {
        let calendar = Calendar(identifier: .gregorian)
        let now = ISO8601DateFormatter().date(from: "2026-12-18T15:00:00Z")!
        #expect(VisitChainCopy.chip(nil) == nil)
        #expect(VisitChainCopy.chip(VisitChain(visits: 1, firstVisit: true)) == "First visit")
        #expect(VisitChainCopy.chip(VisitChain(visits: 1, firstVisit: false)) == nil)
        var utc = calendar
        utc.timeZone = TimeZone(identifier: "UTC")!
        #expect(VisitChainCopy.chip(VisitChain(visits: 5, since: "2026-12-04T13:00:00.000Z"), now: now, calendar: utc) == "5 visits since Dec 4")
        #expect(VisitChainCopy.chip(VisitChain(visits: 60, capped: true, since: "2026-10-01T13:00:00Z"), now: now, calendar: utc) == "60+ visits")
    }

    @Test func theChainRidesOnTheCard() {
        let card = activity(chain: ["visits": 3, "since": "2026-12-16T15:00:00Z", "recentVisits": 3, "routine": true,
                                    "firstVisit": false, "activityIds": ["a1", "old1", "old2"]])
        #expect(card.metadata?.visitChain?.visits == 3)
        #expect(card.metadata?.visitChain?.activityIds == ["a1", "old1", "old2"])
        #expect(card.feedTime == card.timestamp)
    }
}

struct ActivityRefreshPlanFoldTests {
    private func row(_ id: String, _ minutesAgo: Double) -> (id: String, timestamp: Date) {
        (id, Date(timeIntervalSince1970: 1_000_000 - minutesAgo * 60))
    }

    @Test func aNewVisitReplacesThatPlacesOlderCard() {
        // Yesterday's Rhino card is on screen; today's visit arrives standing for it
        let current = [row("sal", 30), row("rhinoYesterday", 1440)]
        let fresh = [row("rhinoToday", 1), row("sal", 30)]
        let plan = ActivityRefreshPlan.plan(current: current, fresh: fresh, atTop: true,
                                            coversSince: Date(timeIntervalSince1970: 1_000_000 - 30 * 60),
                                            folded: ["rhinoYesterday"])
        #expect(plan == .changed(added: ["rhinoToday"], removed: ["rhinoYesterday"], atTop: true))
    }

    @Test func aNudgedPageDoesNotDropRowsItCovers() {
        // Ranked page: the routine card sits last although it's newer than "p"
        let current = [row("p", 120), row("routine", 10)]
        let fresh = [row("p", 120), row("routine", 10)]
        let plan = ActivityRefreshPlan.plan(current: current, fresh: fresh, atTop: true,
                                            coversSince: Date(timeIntervalSince1970: 1_000_000 - 120 * 60))
        #expect(plan == .unchanged)
    }

    @Test func aRowInsideTheCoveredSpanThatIsGoneIsRemoved() {
        let current = [row("muted", 20), row("old", 600)]
        let fresh = [row("a", 1), row("b", 60)]
        let plan = ActivityRefreshPlan.plan(current: current, fresh: fresh, atTop: false,
                                            coversSince: Date(timeIntervalSince1970: 1_000_000 - 60 * 60))
        #expect(plan == .changed(added: ["a", "b"], removed: ["muted"], atTop: false))
    }

    @Test func aRowSharingTheBoundarysSecondIsLeftForTheNextPage() {
        let boundary = Date(timeIntervalSince1970: 1_000_000 - 60 * 60)
        let current = [row("tie", 60)]
        let plan = ActivityRefreshPlan.plan(current: current, fresh: [row("a", 1)], atTop: true, coversSince: boundary)
        #expect(plan == .changed(added: ["a"], removed: [], atTop: true))
    }
}
