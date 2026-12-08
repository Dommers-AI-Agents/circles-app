import Foundation
import Testing
@testable import Circles_iOS

/// Postcard Specials: running, coming up or ended, and the header line
struct PostcardSpecialsCopyTests {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func state() {
        #expect(PostcardSpecialsCopy.state(startsAt: now - 60, endsAt: now + 60, now: now) == .running)
        #expect(PostcardSpecialsCopy.state(startsAt: now + 60, endsAt: now + 120, now: now) == .upcoming)
        #expect(PostcardSpecialsCopy.state(startsAt: now - 120, endsAt: now, now: now) == .ended)
        #expect(PostcardSpecialsCopy.state(startsAt: nil, endsAt: nil, now: now) == .ended)
    }

    @Test func summary() {
        #expect(PostcardSpecialsCopy.summary(running: 1, upcoming: 2, regular: "$3.99")
                == "1 running \u{00B7} 2 coming up \u{00B7} regular $3.99")
        #expect(PostcardSpecialsCopy.summary(running: 0, upcoming: 0, regular: "$3.99")
                == "None running \u{00B7} regular $3.99")
    }
}
