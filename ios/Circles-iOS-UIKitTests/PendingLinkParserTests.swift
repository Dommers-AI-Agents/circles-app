import Testing
@testable import Circles_iOS

/// Stored "pendingDeepLink" strings → navigation, as SceneDelegate parses them.
struct PendingLinkParserTests {
    @Test func singleTokenLinks() {
        #expect(PendingLinkParser.parse("network") == .network)
        #expect(PendingLinkParser.parse("daily-summary") == .dailySummary)
        #expect(PendingLinkParser.parse("all-places-map") == .allPlacesMap)
        #expect(PendingLinkParser.parse("create-wallet") == .createWallet)
        #expect(PendingLinkParser.parse("add-place") == .openPath("add-place"))
        #expect(PendingLinkParser.parse("widget:postcard") == .widget(id: "postcard"))
        #expect(PendingLinkParser.parse("postcard-order:o1") == .postcardOrder(id: "o1"))
        #expect(PendingLinkParser.parse("motivation-send:0a1b2c3d") == .motivationSend(lineId: "0a1b2c3d"))
        #expect(PendingLinkParser.parse("postcard-share:abcdefghijklmnopqrst") == .postcardShare(token: "abcdefghijklmnopqrst"))
        #expect(PendingLinkParser.parse("event:abcdefghijklmnopqrst") == .eventInvite(token: "abcdefghijklmnopqrst"))
        #expect(PendingLinkParser.parse("event-id:e1") == .eventOpen(id: "e1"))
        #expect(PendingLinkParser.parse("run-id:r1") == .runOpen(id: "r1"))
        #expect(PendingLinkParser.parse("run-token:t1") == .runJoin(token: "t1"))
        #expect(PendingLinkParser.parse("care-ask:a1") == .careAnswer(askId: "a1"))
        #expect(PendingLinkParser.parse("fridgemail-card:fm_abc") == .fridgeMailCard(id: "fm_abc"))
        #expect(PendingLinkParser.parse("club-token:t1") == .clubJoin(token: "t1"))
        #expect(PendingLinkParser.parse("club-id:c1") == .clubOpen(id: "c1", postId: nil))
        #expect(PendingLinkParser.parse("club-id:c1/p1") == .clubOpen(id: "c1", postId: "p1"))
        #expect(PendingLinkParser.parse("dog-post:p1") == .dogPost(id: "p1"))
        #expect(PendingLinkParser.parse("brews-rating:u_e1") == .brewsRating(id: "u_e1"))
        #expect(PendingLinkParser.parse("brews-rating:u_e1")?.opensInTabBar == true)
        #expect(PendingLinkParser.parse("care-health:o_p") == .careHealth(planId: "o_p"))
        #expect(PendingLinkParser.parse("daily-dog:d1") == .dailyDog(id: "d1"))
        #expect(PendingLinkParser.parse("motivation-video:gym") == .motivationVideo(id: "gym"))
        #expect(PendingLinkParser.parse("tab:widgets") == .homeTab(.widgets))
        #expect(PendingLinkParser.parse("me") == .openPath("me"))
        #expect(PendingLinkParser.parse("check-in") == .quickCheckIn)
    }

    @Test func typedLinks() {
        #expect(PendingLinkParser.parse("circle:c1") == .circle(id: "c1"))
        #expect(PendingLinkParser.parse("place:p1") == .place(id: "p1"))
        #expect(PendingLinkParser.parse("rewards:gp1") == .storeRewards(placeId: "gp1"))
        #expect(PendingLinkParser.parse("user:u1") == .user(id: "u1"))
        #expect(PendingLinkParser.parse("share:s1") == .share(id: "s1"))
        #expect(PendingLinkParser.parse("connect:u2") == .connect(fromUserId: "u2"))
        #expect(PendingLinkParser.parse("video:v1") == .video(id: "v1"))
        #expect(PendingLinkParser.parse("shareToken:c1:tok") == .shareToken(circleId: "c1", shareToken: "tok"))
        #expect(PendingLinkParser.parse("settings:notifications") == .notificationSettings)
        #expect(PendingLinkParser.parse("settings:follow-requests") == .followRequests)
        #expect(PendingLinkParser.parse("check-in:abc123") == .checkIn(placeId: "abc123"))
        #expect(PendingLinkParser.parse("daily-summary:anything") == .dailySummary)
        #expect(PendingLinkParser.parse("conversation:conv1") == .conversation(id: "conv1"))
        #expect(PendingLinkParser.parse("messages") == .messages)
    }

    @Test func malformedLinksNavigateNowhere() {
        #expect(PendingLinkParser.parse("") == nil)
        #expect(PendingLinkParser.parse("circle") == nil)
        #expect(PendingLinkParser.parse("circle:") == nil)          // empty segment dropped → one part
        #expect(PendingLinkParser.parse("shareToken:c1") == nil)    // needs the token
        #expect(PendingLinkParser.parse("settings:privacy") == nil)
        #expect(PendingLinkParser.parse("unknown:x") == nil)
        #expect(PendingLinkParser.parse("bogus") == nil)
    }

    @Test func extraSegmentsAreIgnoredAfterTheOnesUsed() {
        #expect(PendingLinkParser.parse("circle:c1:extra") == .circle(id: "c1"))
        #expect(PendingLinkParser.parse("shareToken:c1:tok:more") == .shareToken(circleId: "c1", shareToken: "tok"))
    }

    /// A cold-launch push into a widget opens as soon as the tab bar is up,
    /// with no fixed 1 s settle (Wes, 2026-12-04: quote and How Are You pushes)
    @Test func everyWidgetItemLinkOpensInTheTabBar() {
        let widgetLinks = ["widget:quotes", "quote:q1", "workout:t1", "postcard-order:o1", "motivation-send:0a1b2c3d",
                           "postcard-share:abcdefghijklmnopqrst", "event:abcdefghijklmnopqrst", "event-id:e1",
                           "run-id:r1", "run-token:t1", "care-ask:a1"]
        for raw in widgetLinks {
            let link = PendingLinkParser.parse(raw)
            #expect(link != nil, "\(raw) should parse")
            #expect(link?.opensInTabBar == true, "\(raw)")
        }
        #expect(PendingLinkParser.parse("circle:c1")?.opensInTabBar == false)
        #expect(PendingLinkParser.parse("network")?.opensInTabBar == false)
    }
}
