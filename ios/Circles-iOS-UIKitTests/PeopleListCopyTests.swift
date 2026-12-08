import Foundation
import Testing
@testable import Circles_iOS

struct PeopleListCopyTests {
    @Test func metaLineJoinsCityAndPlaces() {
        #expect(PeopleListCopy.metaLine(city: "Charlotte, NC", placesCount: 1420) == "Charlotte, NC · 1,420 places")
        #expect(PeopleListCopy.metaLine(city: " ", placesCount: 1) == "1 place")
        #expect(PeopleListCopy.metaLine(city: "Boone, NC", placesCount: 0) == "Boone, NC")
        #expect(PeopleListCopy.metaLine(city: nil, placesCount: nil) == nil)
    }

    @Test func likedSummaryCountsNetworkButNotYou() {
        #expect(PeopleListCopy.likedSummary(total: 3, inNetwork: 2, includesYou: true) == "Liked by 3 people · 2 in your network")
        #expect(PeopleListCopy.likedSummary(total: 1, inNetwork: 0, includesYou: true) == "Liked by you")
        #expect(PeopleListCopy.likedSummary(total: 1, inNetwork: 0, includesYou: false) == "Liked by 1 person")
        #expect(PeopleListCopy.likedSummary(total: 0, inNetwork: 0, includesYou: false) == nil)
    }

    @Test func askedLineSaysWhen() {
        let now = ISO8601DateFormatter().date(from: "2026-12-08T12:00:00Z")!
        #expect(PeopleListCopy.askedLine("2026-12-06T12:00:00.000Z", now: now) == "Asked 2 days ago")
        #expect(PeopleListCopy.askedLine("2026-12-08T11:59:50Z", now: now) == "Asked just now")
        #expect(PeopleListCopy.askedLine(nil, now: now) == nil)
        #expect(PeopleListCopy.askedLine("yesterday", now: now) == nil)
    }

    @Test func lastMessageLineSaysWhen() {
        let now = ISO8601DateFormatter().date(from: "2026-12-08T12:00:00Z")!
        #expect(PeopleListCopy.lastMessageLine(now.addingTimeInterval(-3 * 3600), now: now) == "Last message 3 hours ago")
        #expect(PeopleListCopy.lastMessageLine(nil, now: now) == nil)
    }

    @Test func memberChipsUseFirstNamesAndCountTheRest() {
        #expect(PeopleListCopy.memberChips(["Sam Lee", "Alex", "Jo Ann Smith", "Pat", "Kim"]) == ["Sam", "Alex", "Jo", "+2"])
        #expect(PeopleListCopy.memberChips(["Sam Lee"]) == ["Sam"])
        #expect(PeopleListCopy.memberChips([]) == [])
    }

    @Test func listsSummary() {
        #expect(PeopleListCopy.listsSummary(lists: 3, people: 12) == "3 lists · 12 people")
        #expect(PeopleListCopy.listsSummary(lists: 1, people: 0) == "1 list")
        #expect(PeopleListCopy.listsSummary(lists: 0, people: 0) == nil)
    }

    @Test func groupSelectionSaysWhatsNeeded() {
        #expect(PeopleListCopy.groupSelection(0) == "Pick 2 or more")
        #expect(PeopleListCopy.groupSelection(1) == "1 selected · pick 1 more")
        #expect(PeopleListCopy.groupSelection(4) == "4 selected")
    }

    @Test func followListActionKeepsTheOldRules() {
        #expect(FollowListAction.resolve(listType: .following, isFollowing: true, isMe: false) == .following)
        #expect(FollowListAction.resolve(listType: .following, isFollowing: false, isMe: false) == .follow)
        #expect(FollowListAction.resolve(listType: .followers, isFollowing: true, isMe: false) == .view)
        #expect(FollowListAction.resolve(listType: .followers, isFollowing: false, isMe: false) == .follow)
        #expect(FollowListAction.resolve(listType: .connections, isFollowing: false, isMe: false) == .view)
        #expect(FollowListAction.resolve(listType: .followers, isFollowing: false, isMe: true) == .none)
    }
}
