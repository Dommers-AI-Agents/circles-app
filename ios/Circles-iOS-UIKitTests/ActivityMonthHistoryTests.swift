import Testing
import Foundation
@testable import Circles_iOS

/// Past months in Profile › Activity (2026-12-18).
struct ActivityMonthHistoryTests {
    private func month(_ key: String, checkins: Int, places: Int = 0, streak: Int = 0, top: String? = nil) -> OwnActivityMonth {
        let json = """
        {"month":"\(key)","counts":{"checkins":\(checkins),"places":\(places),"moments":0,"sent":0,"social":0,"postcards":0},
         "streakWeeks":\(streak),"mostVisited":\(top.map { "{\"name\":\"\($0)\",\"count\":3}" } ?? "null"),"privateCheckIns":0}
        """
        return try! JSONDecoder().decode(OwnActivityMonth.self, from: Data(json.utf8))
    }

    @Test func barsRunOldestToNewestScaledToTheBusiestMonth() {
        let months = [month("2026-12", checkins: 22), month("2026-11", checkins: 27), month("2026-10", checkins: 31)]
        let bars = ActivityMonthHistory.bars(months, metric: .checkins)
        #expect(bars.map(\.month) == ["2026-10", "2026-11", "2026-12"])
        #expect(bars.first?.fraction == 1)
        #expect(bars.last?.value == 22)
        #expect(bars.map(\.label) == ["O", "N", "D"])
    }

    @Test func aMetricWithNothingStillDrawsFlatBars() {
        let bars = ActivityMonthHistory.bars([month("2026-12", checkins: 0)], metric: .moments)
        #expect(bars.first?.fraction == 0)
        #expect(ActivityMonthHistory.busiest([month("2026-12", checkins: 0)], metric: .moments) == nil)
    }

    @Test func busiestNamesTheMonth() {
        let text = ActivityMonthHistory.busiest([month("2026-11", checkins: 27), month("2026-10", checkins: 31)], metric: .checkins)
        #expect(text?.hasPrefix("Busiest: October") == true)
        #expect(text?.hasSuffix("31 check-ins") == true)
    }

    @Test func eachMonthsLine() {
        #expect(ActivityMonthHistory.line(month("2026-10", checkins: 31, streak: 5, top: "YMCA")) == "5-week check-in streak · most visited: YMCA")
        #expect(ActivityMonthHistory.line(month("2026-03", checkins: 0, places: 8)) == "")
        #expect(ActivityMonthHistory.line(month("2026-02", checkins: 0)) == "A quiet month")
        #expect(ActivityMonthHistory.line(month("2026-01", checkins: 1, top: "Deal Lake")) == "Most visited: Deal Lake")
    }

    @Test func aPageWithACardThisBuildCannotReadStillLoads() throws {
        let json = """
        {"success":true,"filter":"all","hasMore":false,"nextCursor":null,
         "items":[{"id":"a","type":"check_in","timestamp":"2026-12-18T12:00:00.000Z"}],
         "cards":[{"id":"a","type":"from_the_future"}]}
        """
        let decoder = APIService.makeResponseDecoder()   // the app's own date rules
        let page = try decoder.decode(OwnActivityPage.self, from: Data(json.utf8))
        #expect(page.items.count == 1)
        #expect(page.cards.isEmpty)
    }
}
