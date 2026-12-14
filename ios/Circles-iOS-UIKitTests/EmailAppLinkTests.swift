import Foundation
import Testing
@testable import Circles_iOS

struct EmailAppLinkTests {
    private func b64url(_ s: String) -> String {
        Data(s.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    @Test func unwrapsTheTargetAndBuildsThePing() throws {
        let target = "https://api.favcircles.com/user/heather1?walk=accepted"
        let url = try #require(URL(string: "https://api.favcircles.com/e/a?i=x1&t=YUBiLmNv&k=connection_accepted&u=\(b64url(target))&s=sig"))
        let link = try #require(EmailAppLink.unwrap(url))
        #expect(link.target.absoluteString == target)
        let ping = try #require(URLComponents(url: link.ping, resolvingAgainstBaseURL: false))
        #expect(ping.path == "/e/a")
        #expect(ping.queryItems?.first(where: { $0.name == "app" })?.value == "1")
        #expect(ping.queryItems?.first(where: { $0.name == "s" })?.value == "sig")
    }

    @Test func onlyOurAppClickPath() throws {
        let u = b64url("https://api.favcircles.com/user/a")
        #expect(EmailAppLink.unwrap(try #require(URL(string: "https://api.favcircles.com/e/c?u=\(u)"))) == nil)
        #expect(EmailAppLink.unwrap(try #require(URL(string: "https://evil.example/e/a?u=\(u)"))) == nil)
        #expect(EmailAppLink.unwrap(try #require(URL(string: "https://api.favcircles.com/e/a?u=\(b64url("javascript:alert(1)"))"))) == nil)
        #expect(EmailAppLink.unwrap(try #require(URL(string: "https://api.favcircles.com/e/a"))) == nil)
    }

    @Test func acceptedEmailOpensTheWalk() throws {
        let router = DeepLinkRouter()
        let walk = router.destination(for: try #require(URL(string: "https://api.favcircles.com/user/heather1?walk=accepted")))
        #expect({ if case .newConnection(let id) = walk { return id == "heather1" }; return false }())
        let plain = router.destination(for: try #require(URL(string: "https://api.favcircles.com/user/heather1")))
        #expect({ if case .userProfile(let id) = plain { return id == "heather1" }; return false }())
    }
}
