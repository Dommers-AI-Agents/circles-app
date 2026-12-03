import Testing
import Foundation
@testable import Circles_iOS

/// A friend's card brought them in through the App Clip (2026-12-03): the
/// app reads the clip's hand-off, skips the replayed invite link once, and
/// tours the friend's profile before its own first run.
@Suite(.serialized)
struct FriendWelcomeTests {
    private let clipJSON = #"{"userId":"wes1","displayName":"Wes Sgroi","inviteToken":"abcdefghijklmnopqrstuvwxyzABCDEF","connected":true}"#

    @Test func decodesTheClipsHandOff() throws {
        let friend = try JSONDecoder().decode(ClipFriendWelcome.self, from: Data(clipJSON.utf8))
        #expect(friend.userId == "wes1")
        #expect(friend.connected)
        #expect(friend.shortName == "Wes")
    }

    @Test func stashIsTakenOnce() {
        let friend = ClipFriendWelcome(userId: "wes1", displayName: "Wes", inviteToken: nil, connected: false)
        ClipFriendWelcome.stash(friend)
        #expect(ClipFriendWelcome.hasStashed)
        #expect(ClipFriendWelcome.takeStashed() == friend)
        #expect(ClipFriendWelcome.takeStashed() == nil)
        _ = ClipFriendWelcome.consumeHandledConnect(userId: "wes1")
    }

    @Test func theReplayedInviteLinkIsSkippedOnceForThatFriendOnly() {
        ClipFriendWelcome.stash(ClipFriendWelcome(userId: "wes1", displayName: "Wes", inviteToken: nil, connected: true))
        _ = ClipFriendWelcome.takeStashed()
        #expect(!ClipFriendWelcome.consumeHandledConnect(userId: "someoneElse"))
        #expect(ClipFriendWelcome.consumeHandledConnect(userId: "wes1"))
        #expect(!ClipFriendWelcome.consumeHandledConnect(userId: "wes1"))
    }

    @Test func guideNamesTheFriendAndSaysWhetherTheyreConnected() {
        let connected = FriendWelcomeGuideCopy.stops(friendName: "Wes", connected: true)
        #expect(connected.count == 3)
        #expect(connected[0].title == "You\u{2019}re connected with Wes")
        #expect(connected[1].title == "Wes\u{2019}s circles")
        #expect(connected[2].message.contains("map"))
        let pending = FriendWelcomeGuideCopy.stops(friendName: "Wes", connected: false)
        #expect(pending[0].title == "Request sent to Wes")
        #expect(pending[0].message.contains("accepts"))
    }

    @Test func aNewAccountGoesOnToTheTourAReturningOneIsDone() {
        let first = FriendWelcomeGuideCopy.finish(friendName: "Wes", isFirstRun: true)
        #expect(first.title == "Now, your own map")
        #expect(first.back == "Start the tour")
        let returning = FriendWelcomeGuideCopy.finish(friendName: "Wes", isFirstRun: false)
        #expect(returning.title == nil)
        #expect(returning.back == "Done")
    }
}
