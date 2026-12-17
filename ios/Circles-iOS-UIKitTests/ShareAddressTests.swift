import Foundation
import Testing
@testable import Circles_iOS

/// Wes, 2026-12-17: a shared link's address says what was shared.
struct ShareAddressTests {
    private func branded(_ text: String) -> String { ShareAddress.branded(URL(string: text)!).absoluteString }

    @Test func eachKindOfShareGetsItsOwnAddress() {
        #expect(branded("https://api.favcircles.com/place/abc?ref=u1") == "https://places.favcircles.com/place/abc?ref=u1")
        #expect(branded("https://api.favcircles.com/circle/c1?share=tok") == "https://circles.favcircles.com/circle/c1?share=tok")
        #expect(branded("https://api.favcircles.com/app/map?focus=coffee") == "https://circles.favcircles.com/app/map?focus=coffee")
        #expect(branded("https://api.favcircles.com/user/u1") == "https://friends.favcircles.com/user/u1")
        #expect(branded("https://api.favcircles.com/video/v1") == "https://moments.favcircles.com/video/v1")
        #expect(branded("https://api.favcircles.com/share/video/v1") == "https://moments.favcircles.com/share/video/v1")
        #expect(branded("https://api.favcircles.com/app/reel/abcdefghijk") == "https://reels.favcircles.com/app/reel/abcdefghijk")
        for path in ["app/widget/water", "app/quote/q1", "app/event/t", "app/club/t", "app/run/t", "app/workout/t", "app/tab/locals"] {
            #expect(branded("https://api.favcircles.com/\(path)") == "https://widgets.favcircles.com/\(path)")
        }
    }

    @Test func linksTiedToAnAppClipOrPrintedInStoresKeepTheirAddress() {
        for link in ["https://api.favcircles.com/connect/u1", "https://api.favcircles.com/s/ABC123", "https://api.favcircles.com/q/xyz",
                     "https://api.favcircles.com/app/open?path=orders", "https://order.favcircles.com/sals-bakery",
                     "https://www.youtube.com/watch?v=abcdefghijk", "circles://place/abc", "https://api.favcircles.com/"] {
            #expect(branded(link) == link)
        }
    }

    @Test func theAppOpensALinkOnAnyOfItsAddressesTheSameWay() {
        let router = DeepLinkRouter()
        for host in ShareAddress.hosts { #expect(DeepLinkRouter.universalLinkHosts.contains(host)) }
        let pairs = ["place/abc", "circle/c1", "user/u1", "app/widget/water", "app/reel/abcdefghijk"]
        for path in pairs {
            let api = URL(string: "https://api.favcircles.com/\(path)")!
            #expect(router.destination(for: ShareAddress.branded(api)) == router.destination(for: api))
            #expect(router.destination(for: api) != nil)
        }
    }

    @Test func theShareBuildersHandOutTheirOwnAddresses() {
        #expect(ShareLinks.place(id: "abc", refUserId: nil).host == "places.favcircles.com")
        #expect(ShareLinks.circle(id: "c1").host == "circles.favcircles.com")
        #expect(ShareLinks.user(id: "u1").host == "friends.favcircles.com")
        #expect(ShareLinks.connect(userId: "u1").host == "api.favcircles.com")
        #expect(ReelShareLink.url(videoId: "abcdefghijk", fromUserId: nil)?.host == "reels.favcircles.com")
    }
}
