import Testing
@testable import Circles_iOS

/// The login screen offers the most recent account, never an older one's saved login (2026-12-17)
struct LoginEmailPrefillTests {
    @Test func theMostRecentAccountWins() {
        #expect(LoginEmailPrefill.choose(recentEmail: "sgroiwes@gmail.com", savedEmail: "phototest@favcircles.com") == .email("sgroiwes@gmail.com"))
        #expect(LoginEmailPrefill.choose(recentEmail: "Wes@x.com", savedEmail: "wes@x.com") == .savedLogin)
        #expect(LoginEmailPrefill.choose(recentEmail: nil, savedEmail: "wes@x.com") == .savedLogin)
        #expect(LoginEmailPrefill.choose(recentEmail: "wes@x.com", savedEmail: nil) == .email("wes@x.com"))
        #expect(LoginEmailPrefill.choose(recentEmail: nil, savedEmail: nil) == .none)
    }
}
