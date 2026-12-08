import Testing
import Foundation
@testable import Circles_iOS

/// The store team's rich list screens: header summaries and card pieces
struct VenueListCopyTests {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York")!
        return calendar
    }()
    private let now = ISO8601DateFormatter().date(from: "2026-12-08T20:00:00Z")!

    private func iso(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }

    @Test func ordersSummarySaysWhatIsOpen() {
        #expect(VenueListCopy.ordersSummary(new: 2, accepted: 0, ready: 1) == "2 new · 1 ready")
        #expect(VenueListCopy.ordersSummary(new: 0, accepted: 3, ready: 0) == "3 in the works")
        #expect(VenueListCopy.ordersSummary(new: 0, accepted: 0, ready: 0) == "No open orders")
        #expect(VenueListCopy.orderPill("placed")?.tone == .new)
        #expect(VenueListCopy.orderPill("ready")?.text == "READY")
        #expect(VenueListCopy.orderPill("picked_up") == nil)
    }

    @Test func orderItemsAndAmount() {
        let order = StoreOrder(orderId: "o1", test: nil, venueId: "v1", venueName: "Port Coffee", globalPlaceId: nil,
                               customerId: "u1", customerName: "Ann", channel: nil, customer: nil,
                               lines: [.init(itemId: "a", name: "Latte", section: nil, price: nil, qty: 2, note: "oat"),
                                       .init(itemId: "b", name: "Muffin", section: nil, price: nil, qty: 1, note: nil)],
                               note: nil, pickup: .init(asap: true, at: nil), card: nil, payment: nil,
                               estimate: 12.4, estimateIsPartial: true, status: "placed", statusLabel: "New",
                               readyAt: nil, declineReason: nil, createdAt: "", updatedAt: nil)
        #expect(VenueListCopy.orderItems(order) == "2× Latte (oat) · 1× Muffin")
        #expect(VenueListCopy.orderAmount(order) == "$12.40+")
    }

    @Test func waitlistSummary() {
        #expect(VenueListCopy.waitlistSummary(enabled: true, waiting: 3, quoteMinutes: 15) == "3 parties waiting · 15 min per party")
        #expect(VenueListCopy.waitlistSummary(enabled: false, waiting: 0, quoteMinutes: 15) == "Off")
    }

    @Test func teamSummary() {
        #expect(VenueListCopy.teamSummary(hasOwner: true, managers: 2, max: 10) == "Owner · 2 managers")
        #expect(VenueListCopy.teamSummary(hasOwner: true, managers: 0, max: 10) == "Owner · no managers yet")
        #expect(VenueListCopy.teamSummary(hasOwner: false, managers: 1, max: 1) == "1 manager (the most a store can have)")
    }

    @Test func customersSummaryCountsThisWeek() {
        func customer(_ last: Date?) -> VenueCustomer {
            VenueCustomer(user: .init(id: UUID().uuidString, displayName: "A", username: nil, profilePicture: nil),
                          email: nil, sharedWithStore: false, points: 0, purchases: 1, rewardsClaimed: 0,
                          lastScanAt: last.map(iso), removed: false)
        }
        let list = [customer(now.addingTimeInterval(-3600)), customer(now.addingTimeInterval(-10 * 86400)), customer(nil)]
        #expect(VenueListCopy.customersSummary(list, now: now) == "3 customers · 1 this week")
        #expect(VenueListCopy.customersSummary([customer(nil)], now: now) == "1 customer")
        #expect(VenueListCopy.customersSummary([], now: now) == nil)
    }

    @Test func codesStatusAndSummary() {
        let open = RedemptionCodeSummary(code: "AB12", points: 50, label: nil, active: true, redeemedAt: nil, expiresAt: iso(now.addingTimeInterval(86400)))
        let gone = RedemptionCodeSummary(code: "CD34", points: 50, label: nil, active: true, redeemedAt: nil, expiresAt: iso(now.addingTimeInterval(-86400)))
        let used = RedemptionCodeSummary(code: "EF56", points: 50, label: nil, active: false, redeemedAt: iso(now), expiresAt: nil)
        #expect(VenueListCopy.codeStatus(open, now: now).text == "OPEN")
        #expect(VenueListCopy.codeStatus(gone, now: now).tone == .off)
        #expect(VenueListCopy.codeStatus(used, now: now).text == "REDEEMED")
        #expect(VenueListCopy.codeFootnote(used, calendar: calendar, now: now)?.hasPrefix("Redeemed today") == true)
        #expect(VenueListCopy.codesSummary(total: 50, redeemed: 12) == "12 of 50 redeemed · 38 open")
        #expect(VenueListCopy.codesSummary(total: 0, redeemed: 0) == nil)
    }

    @Test func ticketsSummaryAndFootnote() {
        func ticket(_ status: String) -> VenueRewardTicket {
            VenueRewardTicket(voucherId: "t", offerTitle: "Free latte", pointsCost: 100, voucherCode: "X9",
                              createdAt: iso(now), status: status, givenAt: nil, customerName: "Ann")
        }
        #expect(VenueListCopy.ticketsSummary([ticket("given"), ticket("issued")]) == "2 rewards used · 1 open now")
        #expect(VenueListCopy.ticketPill("expired").tone == .off)
        #expect(VenueListCopy.ticketFootnote(ticket("given"), calendar: calendar, now: now).hasSuffix("code X9"))
        #expect(VenueListCopy.ticketFootnote(ticket("expired"), calendar: calendar, now: now).hasPrefix("Not given, points went back"))
    }

    @Test func feedbackStarsAndSummary() {
        #expect(VenueListCopy.stars(4) == "★★★★☆")
        #expect(VenueListCopy.stars(9) == "★★★★★")
        let entries = [StoreFeedbackEntry(rating: 5, note: nil, createdAt: nil, user: nil),
                       StoreFeedbackEntry(rating: 4, note: nil, createdAt: nil, user: nil)]
        #expect(VenueListCopy.feedbackSummary(entries) == "2 notes · 4.5 stars on average")
    }

    @Test func activityAndVenuesSummaries() {
        let dates = [now.addingTimeInterval(-60), now.addingTimeInterval(-3 * 86400), now.addingTimeInterval(-30 * 86400)]
        #expect(VenueListCopy.activitySummary(dates, calendar: calendar, now: now) == "1 today · 2 this week")
        #expect(VenueListCopy.activitySummary([], calendar: calendar, now: now) == nil)
        #expect(VenueListCopy.venuesSummary(stores: 3, business: 2) == "3 stores · 2 on Business")
        #expect(VenueListCopy.venuesSummary(stores: 1, business: 0) == "1 store")
    }

    @Test func receiptProblemsAndLine() {
        let receipt = VenueReceipt(claimId: "c", status: "pending", createdAt: nil,
                                   checks: .init(storeName: false, date: true, orderNumber: false),
                                   receipt: .init(storeLine: nil, orderDate: "Nov 5", orderNumber: "A1B2", deliveryApp: "DoorDash", total: "$27.85"),
                                   user: nil, imageUrl: nil)
        #expect(VenueListCopy.receiptProblems(receipt) == ["Store name not found", "No order number"])
        #expect(VenueListCopy.receiptLine(receipt) == "DoorDash · Order #A1B2 · Ordered Nov 5")
    }
}
