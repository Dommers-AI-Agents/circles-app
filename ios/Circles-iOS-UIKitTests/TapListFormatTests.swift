import Testing
import Foundation
@testable import Circles_iOS

/// Brew Journal tap lists: the place page's copy, menu grouping, and the
/// checks on what a store owner types.
struct TapListFormatTests {

    private func beer(_ name: String, brewery: String? = nil, style: String? = nil, abv: Double? = nil,
                      menu: String? = nil, pours: [TapPour]? = nil) -> TapBeer {
        TapBeer(beerId: name, name: name, brewery: brewery, style: style, abv: abv, menu: menu, pours: pours)
    }

    @Test func countLineIsSingularForOne() {
        #expect(TapListFormat.countLine(1) == "1 beer on tap")
        #expect(TapListFormat.countLine(12) == "12 beers on tap")
    }

    @Test func detailJoinsStyleAndABV() {
        #expect(TapListFormat.detail(style: "Hazy IPA", abv: 6.7) == "Hazy IPA \u{00B7} 6.7% ABV")
        #expect(TapListFormat.detail(style: nil, abv: 5) == "5% ABV")
        #expect(TapListFormat.detail(style: "  ", abv: 0) == nil)
    }

    @Test func subtitleLeadsWithBreweryAndCanSkipTheMenu() {
        let b = beer("Gaelic Ale", brewery: "Highland", style: "Amber", abv: 5.5, menu: "Draft")
        #expect(TapListFormat.subtitle(b) == "Highland \u{00B7} Amber \u{00B7} 5.5% ABV \u{00B7} Draft")
        #expect(TapListFormat.subtitle(b, showMenu: false) == "Highland \u{00B7} Amber \u{00B7} 5.5% ABV")
        #expect(TapListFormat.subtitle(beer("Mystery")) == nil)
    }

    @Test func priceLineSkipsPoursWithoutAPrice() {
        let pours = [TapPour(label: "Pint", oz: 16, price: 7), TapPour(label: nil, oz: 10, price: 5.5),
                     TapPour(label: "Taster", oz: 4, price: nil)]
        #expect(TapListFormat.priceLine(pours) == "Pint $7 \u{00B7} 10 oz $5.50")
        #expect(TapListFormat.priceLine([]) == nil)
    }

    @Test func previewShowsFiveAndCountsTheRest() {
        let taps = (1...8).map { beer("B\($0)") }
        let preview = TapListFormat.preview(taps)
        #expect(preview.shown.map(\.name) == ["B1", "B2", "B3", "B4", "B5"])
        #expect(preview.more == 3)
        #expect(TapListFormat.preview(Array(taps.prefix(2))).more == 0)
    }

    @Test func sectionsGroupByMenuOnlyWhenThereAreSeveral() {
        let one = [beer("A", menu: "Draft"), beer("B", menu: "Draft")]
        #expect(TapListFormat.sections(one).map(\.title) == [nil])
        let mixed = [beer("A", menu: "Rooftop"), beer("B"), beer("C", menu: "Draft"), beer("D", menu: "Rooftop")]
        let sections = TapListFormat.sections(mixed)
        #expect(sections.map(\.title) == ["Rooftop", "Draft", "More"])
        #expect(sections[0].taps.map(\.name) == ["A", "D"])
        #expect(TapListFormat.sections([]).isEmpty)
    }

    @Test func typedBeerIsChecked() {
        #expect(TapListEntry.typed(name: "  Hazy   Little Thing ", brewery: "", style: nil, abv: "6.7%")
                == .success(.init(name: "Hazy Little Thing", brewery: nil, style: nil, abv: 6.7)))
        #expect(TapListEntry.typed(name: " ", brewery: "X", style: nil, abv: nil) == .failure(.nameMissing))
        #expect(TapListEntry.typed(name: String(repeating: "x", count: 81), brewery: nil, style: nil, abv: nil) == .failure(.tooLong("name")))
        #expect(TapListEntry.typed(name: "A", brewery: nil, style: nil, abv: "71") == .failure(.badABV))
        #expect(TapListEntry.typed(name: "A", brewery: nil, style: nil, abv: "strong") == .failure(.badABV))
    }

    @Test func editingTheFirstPourKeepsTheRest() {
        let pours = [TapPour(label: "Pint", oz: 16, price: 7), TapPour(label: "Pitcher", oz: 60, price: 22)]
        let edited = try? TapListEntry.editedPours(pours, label: "Pint", price: "$7.50").get()
        #expect(edited == [TapPour(label: "Pint", oz: 16, price: 7.5), TapPour(label: "Pitcher", oz: 60, price: 22)])
        #expect((try? TapListEntry.editedPours(pours, label: "", price: "").get()) == [TapPour(label: "Pitcher", oz: 60, price: 22)])
        #expect((try? TapListEntry.editedPours([], label: nil, price: "6").get()) == [TapPour(price: 6)])
        #expect(TapListEntry.editedPours([], label: "Pint", price: "abc") == .failure(.badPrice))
    }

    @Test func menuNameHasALimit() {
        #expect(TapListEntry.menu("  Draft ") == .success("Draft"))
        #expect(TapListEntry.menu("") == .success(nil))
        #expect(TapListEntry.menu(String(repeating: "m", count: 41)) == .failure(.tooLong("menu name")))
    }
}
