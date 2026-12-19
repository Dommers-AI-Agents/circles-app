import Testing
import Foundation
@testable import Circles_iOS

/// Reels shared from Instagram, TikTok and YouTube (2026-12-19): which links
/// the share sheet treats as reels, how each one plays, the feed's JSON, and
/// the weekly email's link.
struct SharedReelLinkTests {
    @Test func reelLinksFromEachPlatform() {
        #expect(SharedReelLink.reelURL(in: "https://www.instagram.com/reel/DhIkb70gazc/?igsh=abc")?.platform == .instagram)
        #expect(SharedReelLink.reelURL(in: "Look https://www.instagram.com/lucien.chef/reel/DQx1y2z3abc/ 😂")?.url == "https://www.instagram.com/lucien.chef/reel/DQx1y2z3abc/")
        #expect(SharedReelLink.reelURL(in: "https://www.tiktok.com/@scout2015/video/6718335390845095173")?.platform == .tiktok)
        #expect(SharedReelLink.reelURL(in: "https://vm.tiktok.com/ZMabc123/")?.platform == .tiktok)
        #expect(SharedReelLink.reelURL(in: "https://youtube.com/shorts/dQw4w9WgXcQ?feature=share")?.platform == .youtube)
    }

    @Test func placeAndProfileLinksStayWithThePlaceCard() {
        #expect(SharedReelLink.reelURL(in: "https://maps.app.goo.gl/abc") == nil)
        #expect(SharedReelLink.reelURL(in: "https://www.instagram.com/favcircles/") == nil)
        #expect(SharedReelLink.reelURL(in: "https://www.youtube.com/watch?v=dQw4w9WgXcQ") == nil)
        #expect(SharedReelLink.reelURL(in: "https://www.tiktok.com/@scout2015") == nil)
        #expect(SharedReelLink.reelURL(in: nil) == nil)
    }

    @Test func followersIsTheDefaultAudienceAndListedFirst() {
        #expect(SharedReelLink.defaultAudience == "followers")
        #expect(SharedReelLink.audiences.first?.value == "followers")
        #expect(SharedReelLink.audienceTitle("myNetwork") == "Connections")
        #expect(SharedReelLink.audienceTitle("nonsense") == "Followers")
    }
}

struct SharedReelEmbedTests {
    @Test func instagramPlaysItsEmbedPage() {
        #expect(SharedReelEmbed.playback(platform: "instagram", mediaId: "DhIkb70gazc") == .page(URL(string: "https://www.instagram.com/reel/DhIkb70gazc/embed/")!))
    }

    @Test func youtubePlaysFromAFavCirclesPage() {
        guard case .html(let html, let base) = SharedReelEmbed.playback(platform: "youtube", mediaId: "dQw4w9WgXcQ") else {
            Issue.record("expected html"); return
        }
        #expect(html.contains("https://www.youtube.com/embed/dQw4w9WgXcQ?playsinline=1"))
        #expect(base.host == "www.favcircles.com")
    }

    @Test func tiktokAndOddIdsOpenTheApp() {
        #expect(SharedReelEmbed.playback(platform: "tiktok", mediaId: "6718335390845095173") == .opensApp)
        #expect(SharedReelEmbed.playback(platform: "instagram", mediaId: "") == .opensApp)
        // Anything but letters, digits, _ and - is dropped before it reaches a URL or HTML
        guard case .page(let url) = SharedReelEmbed.playback(platform: "instagram", mediaId: "ab\"><script>") else {
            Issue.record("expected page"); return
        }
        #expect(url.absoluteString == "https://www.instagram.com/reel/abscript/embed/")
    }

    @Test func onlyTheEmbedStaysInsideTheWebView() {
        #expect(SharedReelEmbed.staysInside(URL(string: "https://www.instagram.com/reel/X/embed/"), platform: "instagram"))
        #expect(!SharedReelEmbed.staysInside(URL(string: "https://www.instagram.com/reel/X/"), platform: "instagram"))
        #expect(SharedReelEmbed.staysInside(URL(string: "https://www.favcircles.com/"), platform: "youtube"))
        #expect(!SharedReelEmbed.staysInside(URL(string: "https://www.youtube.com/watch?v=X"), platform: "youtube"))
    }
}

struct SharedReelFeedTests {
    private func decode<T: Decodable>(_ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    @Test func aSharedReelDecodesWithWhoSharedIt() throws {
        let page: ReelFeedPage = try decode("""
        {"items":[{"key":"s:instagram_A1","kind":"shared","interests":[],"distanceKm":null,"why":"network",
          "shared":{"key":"instagram_A1","platform":"instagram","url":"https://www.instagram.com/reel/A1/","externalId":"A1",
            "title":"Best toast","author":"@chef","coverUrl":null,"playsHere":true,
            "sharers":[{"id":"u1","name":"Sal","profilePicture":null},{"id":"u2","name":"Brittany","profilePicture":null},{"id":"u3","name":"Jo","profilePicture":null}],
            "note":"So good","noteBy":"Sal","sharedAt":"2026-12-19T12:00:00Z","mine":false}}],
         "cursor":"x","hasMore":true}
        """)
        #expect(page.items.count == 1)
        let item = try #require(page.items.first)
        #expect(item.kind == .shared)
        #expect(item.shared?.sharedByText == "Sal, Brittany and 1 other")
        #expect(item.shared?.mediaId == "A1")
        #expect(item.channelKey == nil)
    }

    @Test func aKindFromALaterServerIsSkippedNotThePage() throws {
        let page: ReelFeedPage = try decode("""
        {"items":[{"key":"z:1","kind":"hologram","interests":[]},
                  {"key":"yt:AAAAAAAAAAA","kind":"youtube","interests":["coffee"],"distanceKm":1.2,"videoId":"AAAAAAAAAAA","title":"T","channel":"C"}],
         "cursor":null,"hasMore":false}
        """)
        #expect(page.items.map(\.key) == ["yt:AAAAAAAAAAA"])
    }

    @Test func aListedReelBecomesAStreamItem() {
        let reel = SharedReel(key: "tiktok_1", platform: "tiktok", url: "https://www.tiktok.com/@a/video/1", externalId: "1",
                              title: nil, author: "@a", coverUrl: nil, playsHere: false,
                              sharers: [.init(id: "u", name: "Sal", profilePicture: nil)], note: nil, noteBy: nil, sharedAt: nil, mine: false)
        let item = ReelItem.shared(reel)
        #expect(item.key == "s:tiktok_1")
        #expect(item.kind == .shared)
        #expect(ReelsService.pathKey(item.key) == "tiktok_1")
    }
}

struct SharedReelLinkRoutingTests {
    @Test func theWeeklyEmailLinkOpensSharedByYourNetwork() {
        let router = DeepLinkRouter()
        #expect(router.universalLinkDestination(URL(string: "https://api.favcircles.com/app/reels/shared?path=reels/shared")!) == .sharedReels)
        #expect(router.customSchemeDestination(URL(string: "circles://reels/shared")!) == .sharedReels)
        #expect(router.openPathDestination("reels/shared") == .sharedReels)
        #expect(PendingLinkParser.parse("shared-reels") == .sharedReels)
    }
}
