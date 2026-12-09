import Testing
@testable import Circles_iOS

struct KnownByCopyTests {
    @Test func oneTwoThreeNames() {
        #expect(KnownByCopy.line(names: ["Ann Lee"], total: 1)?.text == "Followed by Ann Lee")
        #expect(KnownByCopy.line(names: ["Ann Lee", "Bob Ray"], total: 2)?.text == "Followed by Ann Lee and Bob Ray")
        #expect(KnownByCopy.line(names: ["Ann", "Bob", "Cara"], total: 3)?.text == "Followed by Ann, Bob and Cara")
    }

    @Test func moreThanShownNamesTwoAndCounts() {
        let line = KnownByCopy.line(names: ["Ann", "Bob", "Cara"], total: 7)
        #expect(line?.text == "Followed by Ann, Bob + 5 more you know")
        #expect(line?.names == ["Ann", "Bob"])
        #expect(KnownByCopy.line(names: ["Ann"], total: 4)?.text == "Followed by Ann + 3 more you know")
    }

    @Test func nobodyToNameIsNil() {
        #expect(KnownByCopy.line(names: [], total: 3) == nil)
        #expect(KnownByCopy.line(names: ["  "], total: nil) == nil)
        #expect(KnownByCopy.line(names: ["Ann"], total: nil)?.text == "Followed by Ann")
    }

    @Test func serverReasonThatRepeatsIt() {
        #expect(KnownByCopy.repeats(reason: "Followed by Ann + 2 others"))
        #expect(!KnownByCopy.repeats(reason: "🆕 New here — no places yet"))
        #expect(!KnownByCopy.repeats(reason: nil))
    }

    @Test func firstNames() {
        #expect(KnownByCopy.firstName("Salvatore A Sgroi") == "Salvatore")
        #expect(KnownByCopy.firstName("  Matti ") == "Matti")
    }
}
