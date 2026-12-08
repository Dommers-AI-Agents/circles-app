import Testing
@testable import Circles_iOS

struct CityPlacesCopyTests {
    @Test func densestNeighborhoodNeedsTwoAndBreaksTiesByOrder() {
        #expect(CityPlacesCopy.densestNeighborhood(["NoDa", "South End", "NoDa", nil, ""]) == "NoDa")
        #expect(CityPlacesCopy.densestNeighborhood(["NoDa", "South End"]) == nil)
        #expect(CityPlacesCopy.densestNeighborhood(["Plaza", "NoDa", "NoDa", "Plaza"]) == "Plaza")
    }

    @Test func statCountsPinsOrTheFilteredCategory() {
        #expect(CityPlacesCopy.stat(count: 12, groupTitle: nil, neighborhood: "South End") == "12 pins · Most in South End")
        #expect(CityPlacesCopy.stat(count: 1, groupTitle: nil, neighborhood: nil) == "1 pin")
        #expect(CityPlacesCopy.stat(count: 3, groupTitle: "Cafés", neighborhood: nil) == "3 cafés")
    }

    @Test func summarySaysPlacesPeopleAndWhere() {
        #expect(CityPlacesCopy.summary(count: 12, groupTitle: nil, people: 4, neighborhood: "NoDa")
                == "12 places · 4 people saved here · Most in NoDa")
        #expect(CityPlacesCopy.summary(count: 1, groupTitle: nil, people: 1, neighborhood: nil) == "1 place · 1 person saved here")
        #expect(CityPlacesCopy.summary(count: 0, groupTitle: nil, people: 0, neighborhood: nil) == "0 places")
    }

    @Test func circleChipsCapWithACount() {
        #expect(CityPlacesCopy.circleChips(["Coffee", "Date night", "Brunch", " "]) == ["Coffee", "Date night", "+1"])
        #expect(CityPlacesCopy.circleChips(["Coffee"]) == ["Coffee"])
        #expect(CityPlacesCopy.circleChips([]) == [])
    }
}

struct OrderListCopyTests {
    @Test func summaryCountsOpenAndEarlierOrHidden() {
        #expect(OrderListCopy.summary(open: 2, earlier: 5, hidden: false) == "2 open · 5 earlier")
        #expect(OrderListCopy.summary(open: 0, earlier: 1, hidden: false) == "1 earlier")
        #expect(OrderListCopy.summary(open: 0, earlier: 0, hidden: false) == nil)
        #expect(OrderListCopy.summary(open: 0, earlier: 3, hidden: true) == "3 hidden orders")
        #expect(OrderListCopy.summary(open: 0, earlier: 1, hidden: true) == "1 hidden order")
    }

    @Test func amountPrefersThePaidTotal() {
        #expect(OrderListCopy.amount(paidCents: 1240, estimate: 9) == "$12.40")
        #expect(OrderListCopy.amount(paidCents: nil, estimate: 9.5) == "~$9.50")
        #expect(OrderListCopy.amount(paidCents: 0, estimate: 0) == nil)
    }

    @Test func footnoteSaysReadyTimeOnlyWhileAccepted() {
        #expect(OrderListCopy.footnote(status: "accepted", readyTime: "12:40 PM", placedTime: "12:10 PM")
                == "Ready by 12:40 PM · Placed 12:10 PM")
        #expect(OrderListCopy.footnote(status: "ready", readyTime: "12:40 PM", placedTime: "12:10 PM") == "Placed 12:10 PM")
        #expect(OrderListCopy.footnote(status: "placed", readyTime: nil, placedTime: nil) == nil)
    }

    @Test func reviewSummaryNamesTheStoreThenTheOrder() {
        #expect(OrderListCopy.reviewSummary(placeName: "Port Coffee", items: 3, estimate: "About $14.50")
                == "Port Coffee · 3 items · About $14.50")
        #expect(OrderListCopy.reviewSummary(placeName: "Port Coffee", items: 1, estimate: nil) == "Port Coffee · 1 item")
        #expect(OrderListCopy.reviewSummary(placeName: "Port Coffee", items: 0, estimate: "About $3.00") == "Port Coffee")
    }
}

struct ImportCopyTests {
    @Test func orListJoinsWithOr() {
        #expect(ImportCopy.orList(["Mapstr", "Google Maps", "Swarm"]) == "Mapstr, Google Maps or Swarm")
        #expect(ImportCopy.orList(["Mapstr", "Swarm"]) == "Mapstr or Swarm")
        #expect(ImportCopy.orList(["Mapstr"]) == "Mapstr")
        #expect(ImportCopy.orList([]) == "")
    }

    @Test func reviewSummaryFoldsAwayZeroes() {
        #expect(ImportCopy.reviewSummary(total: 42, duplicates: 3, unmapped: 5, circleName: "Google Imports")
                == "42 places for \u{201C}Google Imports\u{201D} · 3 already saved · 5 to locate")
        #expect(ImportCopy.reviewSummary(total: 1, duplicates: 0, unmapped: 0, circleName: "Swarm")
                == "1 place for \u{201C}Swarm\u{201D}")
        #expect(ImportCopy.reviewSummary(total: 0, duplicates: 0, unmapped: 0, circleName: "Swarm") == nil)
    }

    @Test func sectionTitleCountsTheTicked() {
        #expect(ImportCopy.sectionTitle(name: "Want to go", selected: 12, total: 14) == "Want to go · 12 of 14")
    }
}

struct OrganizeCirclesCopyTests {
    @Test func summaryCountsCirclesAndMerges() {
        #expect(OrganizeCirclesCopy.summary(circles: 14, merges: 2) == "14 circles · 2 suggested merges")
        #expect(OrganizeCirclesCopy.summary(circles: 1, merges: 1) == "1 circle · 1 suggested merge")
        #expect(OrganizeCirclesCopy.summary(circles: 3, merges: 0) == "3 circles")
        #expect(OrganizeCirclesCopy.summary(circles: 0, merges: 0) == nil)
    }

    @Test func everySchemeHasASymbol() {
        #expect(OrganizeCirclesCopy.symbol(forScheme: "trip") == "airplane")
        #expect(OrganizeCirclesCopy.symbol(forScheme: "whatever") == "questionmark.circle.fill")
    }
}

struct HelpCopyTests {
    @Test func countsTopicsAndGuides() {
        #expect(HelpCopy.topics(1) == "1 topic")
        #expect(HelpCopy.topics(12) == "12 topics")
        #expect(HelpCopy.guidesLine(0) == nil)
        #expect(HelpCopy.guidesLine(1) == "1 guide to walk a friend through, in their own FavCircles")
        #expect(HelpCopy.guidesLine(6) == "6 guides to walk a friend through, in their own FavCircles")
    }
}
