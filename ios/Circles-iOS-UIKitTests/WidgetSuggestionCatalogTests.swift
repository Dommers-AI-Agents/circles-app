import Foundation
import Testing
import FavWidgets
@testable import Circles_iOS

/// "Suggest a widget" on the Manage sheet: the examples never ask for a
/// widget that exists, a tapped chip fills the box without losing what was
/// typed, and the text rules.
struct WidgetSuggestionCatalogTests {
    private let grocery = WidgetSuggestionCatalog.examples[0]
    private let plants = WidgetSuggestionCatalog.examples[1]

    @Test @MainActor func examplesAreNotWidgetsThatAlreadyExist() {
        let shippedIds = Set(FavWidgetRegistry.descriptors.map(\.id))
        let shippedTitles = Set(FavWidgetRegistry.descriptors.map { $0.title.lowercased() })
        #expect(!WidgetSuggestionCatalog.examples.isEmpty)
        for example in WidgetSuggestionCatalog.examples {
            #expect(!shippedIds.contains(example.id), "\(example.id) is a widget already")
            #expect(!shippedTitles.contains(example.title.lowercased()), "\(example.title) is a widget already")
        }
        #expect(Set(WidgetSuggestionCatalog.examples.map(\.id)).count == WidgetSuggestionCatalog.examples.count)
        // Nothing shipped covers them today, so the registry hides none
        #expect(WidgetSuggestionCatalog.examples(excludingWidgetIds: shippedIds).count == WidgetSuggestionCatalog.examples.count)
    }

    @Test func anExampleDisappearsOnceAWidgetCoversIt() {
        let all = [
            WidgetSuggestionExample(id: "a", title: "A", detail: "a", symbolName: "a", coveredBy: ["water"]),
            WidgetSuggestionExample(id: "b", title: "B", detail: "b", symbolName: "b", coveredBy: ["garden", "plants"]),
            WidgetSuggestionExample(id: "c", title: "C", detail: "c", symbolName: "c")
        ]
        #expect(WidgetSuggestionCatalog.examples(excludingWidgetIds: ["water"], from: all).map(\.id) == ["b", "c"])
        #expect(WidgetSuggestionCatalog.examples(excludingWidgetIds: ["plants"], from: all).map(\.id) == ["a", "c"])
        #expect(WidgetSuggestionCatalog.examples(excludingWidgetIds: [], from: all).map(\.id) == ["a", "b", "c"])
    }

    @Test func tappingAChipFillsAnEmptyBoxAndKeepsTypedWords() {
        #expect(WidgetSuggestionCatalog.text(afterTapping: grocery, current: "") == grocery.prompt)
        #expect(WidgetSuggestionCatalog.text(afterTapping: grocery, current: "  \n") == grocery.prompt)
        // A second chip replaces the first chip's words, nothing was typed
        #expect(WidgetSuggestionCatalog.text(afterTapping: plants, current: grocery.prompt) == plants.prompt)
        // Typed words stay, the prompt goes under them
        #expect(WidgetSuggestionCatalog.text(afterTapping: grocery, current: "For my dad") == "For my dad\n" + grocery.prompt)
        // The same chip twice adds nothing
        let once = WidgetSuggestionCatalog.text(afterTapping: grocery, current: "For my dad")
        #expect(WidgetSuggestionCatalog.text(afterTapping: grocery, current: once) == once)
    }

    @Test func textRules() {
        #expect(WidgetSuggestionCatalog.validate("   ") == .empty)
        #expect(WidgetSuggestionCatalog.validate("Plants") == .tooShort)
        #expect(WidgetSuggestionCatalog.validate(String(repeating: "x", count: 501)) == .tooLong)
        #expect(WidgetSuggestionCatalog.validate("  Water my plants on Sundays \n") == .ok("Water my plants on Sundays"))
        #expect(WidgetSuggestionCatalog.message(for: .ok("x")) == nil)
        #expect(WidgetSuggestionCatalog.message(for: .tooShort) != nil)
        #expect(WidgetSuggestionCatalog.examples.allSatisfy { WidgetSuggestionCatalog.validate($0.prompt) == .ok($0.prompt) })
    }
}
