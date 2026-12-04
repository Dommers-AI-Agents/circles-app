import Testing
@testable import Circles_iOS

@Suite(.serialized) struct QuoteLaunchPreviewTests {
    @Test func theTappedQuoteIsHandedOverOnce() {
        QuoteLaunchPreview.remember(id: "q1", text: "Keep going.", author: "Someone")
        #expect(QuoteLaunchPreview.take(id: "q1") == .init(text: "Keep going.", author: "Someone"))
        #expect(QuoteLaunchPreview.take(id: "q1") == nil)
    }

    @Test func anotherQuoteGetsNothing() {
        QuoteLaunchPreview.remember(id: "q1", text: "Keep going.", author: nil)
        #expect(QuoteLaunchPreview.take(id: "q2") == nil)
        #expect(QuoteLaunchPreview.take(id: "q1") != nil)
    }
}
