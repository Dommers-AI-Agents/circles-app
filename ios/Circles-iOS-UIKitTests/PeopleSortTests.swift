import Foundation
import Testing
@testable import Circles_iOS

struct PeopleSortTests {
    private func user(_ name: String, active: TimeInterval? = nil, connected: TimeInterval? = nil,
                      rank: Int? = nil, created: TimeInterval? = nil) -> User {
        var u = User(id: name, displayName: name, profilePicture: nil, bio: nil, location: nil,
                     friends: nil, friendRequests: nil, createdAt: created.map { Date(timeIntervalSince1970: $0) })
        u.lastActive = active.map { Date(timeIntervalSince1970: $0) }
        u.connectedAt = connected.map { Date(timeIntervalSince1970: $0) }
        u.followRank = rank
        return u
    }

    @Test func alphabetical() {
        let out = PeopleSort.sorted([user("corinne"), user("Heather"), user("adam")], by: .alphabetical)
        #expect(out.map(\.displayName) == ["adam", "corinne", "Heather"])
    }

    @Test func recentlyActiveFirstNoDateLast() {
        let out = PeopleSort.sorted([user("A", active: 100), user("B"), user("C", active: 300)], by: .recentActivity)
        #expect(out.map(\.displayName) == ["C", "A", "B"])
    }

    @Test func newestConnectionFirst() {
        let out = PeopleSort.sorted([user("A", connected: 10), user("B", connected: 50), user("C")], by: .newest)
        #expect(out.map(\.displayName) == ["B", "A", "C"])
    }

    @Test func newestFollowUsesFollowOrderEvenForConnections() {
        let out = PeopleSort.sorted([user("A", connected: 999, rank: 0), user("B", rank: 2), user("C", rank: 1)],
                                    by: .newest, newestBy: .followed)
        #expect(out.map(\.displayName) == ["B", "C", "A"])
    }

    @Test func newestFallsBackToAccountAge() {
        let out = PeopleSort.sorted([user("A", created: 1), user("B", created: 5)], by: .newest)
        #expect(out.map(\.displayName) == ["B", "A"])
    }

    @Test func copyKeepsTheSortDates() {
        let u = user("A", active: 7, connected: 8, rank: 3)
        let c = u.copy(isFollowing: true)
        #expect(c.lastActive == u.lastActive)
        #expect(c.connectedAt == u.connectedAt)
        #expect(c.followRank == 3)
    }
}
