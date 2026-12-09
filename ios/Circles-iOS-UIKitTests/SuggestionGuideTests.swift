import Testing
import Foundation
@testable import Circles_iOS

/// Suggestions lead (Wes, 2026-12-09): your best places first, one-tap
/// starter lines that name the place, a button that says who gets it
struct SuggestionGuideTests {
    private func place(_ id: String, _ name: String, rating: Int? = nil, photo: Bool = false, day: Int = 0) -> SuggestionGuide.Candidate {
        SuggestionGuide.Candidate(id: id, name: name, userRating: rating, hasPhoto: photo,
                                  savedAt: Date(timeIntervalSince1970: TimeInterval(day * 86_400)))
    }

    @Test func highestScoreFirstThenPhotosThenNewest() {
        let picks = SuggestionGuide.quickPicks([
            place("a", "Old unrated", day: 1),
            place("b", "Nine", rating: 9),
            place("c", "Ten", rating: 10),
            place("d", "New unrated with photo", photo: true, day: 2),
            place("e", "New unrated", day: 5)
        ])
        #expect(picks.map(\.id) == ["c", "b", "d", "e", "a"])
    }

    @Test func lowScoresRepeatsAndBlankNamesAreLeftOut() {
        let picks = SuggestionGuide.quickPicks([
            place("a", "Meh", rating: 4),
            place("b", "Haberdish", rating: 8),
            place("c", "haberdish ", rating: 7),
            place("b", "Haberdish again", rating: 8),
            place("d", "  ")
        ])
        #expect(picks.map(\.id) == ["b"])
    }

    @Test func picksStopAtTheLimit() {
        let many = (0..<20).map { place("\($0)", "Place \($0)") }
        #expect(SuggestionGuide.quickPicks(many, limit: 4).count == 4)
    }

    @Test func startersNameThePlaceAndTheFriend() {
        let lines = SuggestionGuide.starters(placeName: "Haberdish", recipientName: "Maya Lee")
        #expect(lines.first == "Maya, you'd love Haberdish.")
        #expect(lines.dropFirst().allSatisfy { $0.contains("Haberdish") })
        #expect(!SuggestionGuide.starters(placeName: nil, recipientName: nil).isEmpty)
    }

    @Test func theButtonSaysWhoGetsIt() {
        #expect(SuggestionGuide.sendTitle(recipientName: nil) == "Share with my network")
        #expect(SuggestionGuide.sendTitle(recipientName: "Maya Lee") == "Send to Maya")
    }

    @Test func emptyScreensSayWhatItsFor() {
        #expect(SuggestionGuide.intro(for: .network).title == "Tell your people where to go")
        #expect(SuggestionGuide.intro(for: .forYou).body.contains("friend"))
    }
}
