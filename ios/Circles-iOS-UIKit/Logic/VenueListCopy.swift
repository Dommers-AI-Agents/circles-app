import Foundation

/// The words on the store team's list screens (orders, waitlist, customers,
/// codes, rewards used, feedback, ...) once they went rich (Wes, 2026-12-08:
/// "all screen views are pretty and rich"): the header's summary line and
/// the pieces of each card. Pure, so they're tested.
enum VenueListCopy {

    /// What a row's status pill means; the screen picks the color
    enum Tone: Equatable { case new, active, ready, done, problem, off }

    // MARK: Shared

    /// "1 customer" / "18 customers"
    static func count(_ n: Int, _ noun: String, plural: String? = nil) -> String {
        "\(n.formatted()) \(n == 1 ? noun : (plural ?? noun + "s"))"
    }

    /// "today 3:10 PM" / "yesterday 9:10 AM" / "Oct 28" for an ISO date
    static func when(_ iso: String?, calendar: Calendar = .current, now: Date = Date()) -> String? {
        RewardTicketCopy.date(iso).map { RewardTicketCopy.dayAndTime($0, calendar: calendar, now: now) }
    }

    /// "$12.40" from cents
    static func dollars(cents: Int) -> String { String(format: "$%.2f", Double(cents) / 100) }

    // MARK: Orders

    /// "2 new · 1 ready" / "No open orders"
    static func ordersSummary(new: Int, accepted: Int, ready: Int) -> String {
        var parts: [String] = []
        if new > 0 { parts.append("\(new) new") }
        if accepted > 0 { parts.append("\(accepted) in the works") }
        if ready > 0 { parts.append("\(ready) ready") }
        return parts.isEmpty ? "No open orders" : parts.joined(separator: " \u{00B7} ")
    }

    /// The order's status pill
    static func orderPill(_ status: String) -> (text: String, tone: Tone)? {
        switch status {
        case "placed": return ("NEW", .new)
        case "accepted": return ("ACCEPTED", .active)
        case "ready": return ("READY", .ready)
        default: return nil
        }
    }

    /// One item a line, with its note: "2× Latte (oat milk)\n1× Muffin"
    static func orderItems(_ order: StoreOrder) -> String {
        order.lines.map { line in
            "\(line.qty)\u{00D7} \(line.name)\(line.note.map { " (\($0))" } ?? "")"
        }.joined(separator: "\n")
    }

    /// The order's money on the right: the online total, or the estimate
    /// ("$12.40", "$12.40+" when some items are priced at the counter)
    static func orderAmount(_ order: StoreOrder) -> String? {
        if let payment = order.payment, payment.total > 0 { return dollars(cents: payment.total) }
        guard let estimate = order.estimate, estimate > 0 else { return nil }
        return String(format: "$%.2f", estimate) + (order.estimateIsPartial ? "+" : "")
    }

    // MARK: Waitlist

    /// "3 parties waiting · 15 min per party" / "Off"
    static func waitlistSummary(enabled: Bool, waiting: Int, quoteMinutes: Int) -> String {
        guard enabled else { return waiting > 0 ? "Off \u{00B7} \(WaitlistCopy.lineHeader(count: waiting))" : "Off" }
        return "\(WaitlistCopy.lineHeader(count: waiting)) \u{00B7} \(quoteMinutes) min per party"
    }

    /// Minutes since they joined (or were called): "12 min", "now"
    static func waited(_ entry: WaitlistEntry, now: Date = Date()) -> String? {
        let since = entry.isCalled ? entry.notifiedAt : entry.joinedAt
        guard let date = RewardTicketCopy.date(since) else { return nil }
        let minutes = max(0, Int(now.timeIntervalSince(date) / 60))
        return minutes == 0 ? "now" : "\(minutes) min"
    }

    /// "Joined today 6:40 PM" / "Called today 6:52 PM"
    static func waitlistFootnote(_ entry: WaitlistEntry, calendar: Calendar = .current, now: Date = Date()) -> String? {
        if entry.isCalled, let called = when(entry.notifiedAt, calendar: calendar, now: now) { return "Called \(called)" }
        return when(entry.joinedAt, calendar: calendar, now: now).map { "Joined \($0)" }
    }

    // MARK: Delivery receipts

    /// "2 receipts waiting" / "Nothing waiting"
    static func receiptsSummary(waiting: Int, mode: String) -> String {
        let line = waiting == 0 ? "Nothing waiting" : "\(count(waiting, "receipt")) waiting"
        return "\(line) \u{00B7} \(mode)"
    }

    /// What the phone couldn't read, for red chips
    static func receiptProblems(_ receipt: VenueReceipt) -> [String] {
        var problems: [String] = []
        if receipt.checks?.storeName == false { problems.append("Store name not found") }
        if receipt.checks?.date == false { problems.append("No order date") }
        if receipt.checks?.orderNumber == false { problems.append("No order number") }
        return problems
    }

    /// "DoorDash · Order #A1B2 · Ordered Nov 5"
    static func receiptLine(_ receipt: VenueReceipt) -> String? {
        var parts: [String] = []
        if let app = receipt.receipt?.deliveryApp, !app.isEmpty { parts.append(app) }
        if let number = receipt.receipt?.orderNumber { parts.append("Order #\(number)") }
        if let date = receipt.receipt?.orderDate { parts.append("Ordered \(date)") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    // MARK: Managers

    /// "You + 2 managers" style: "Owner · 2 managers"
    static func teamSummary(hasOwner: Bool, managers: Int, max: Int) -> String {
        let crew = managers == 0 ? "no managers yet" : count(managers, "manager")
        let line = hasOwner ? "Owner \u{00B7} \(crew)" : crew.prefix(1).uppercased() + crew.dropFirst()
        return managers >= max ? "\(line) (the most a store can have)" : line
    }

    // MARK: Customers

    /// "18 customers · 6 this week"
    static func customersSummary(_ customers: [VenueCustomer], now: Date = Date()) -> String? {
        guard !customers.isEmpty else { return nil }
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600)
        let recent = customers.filter { (RewardTicketCopy.date($0.lastScanAt) ?? .distantPast) >= weekAgo }.count
        let total = count(customers.count, "customer")
        return recent > 0 ? "\(total) \u{00B7} \(recent) this week" : total
    }

    /// "Last visit today 3:10 PM"
    static func lastVisit(_ customer: VenueCustomer, calendar: Calendar = .current, now: Date = Date()) -> String? {
        when(customer.lastScanAt, calendar: calendar, now: now).map { "Last visit \($0)" }
    }

    // MARK: Loyalty codes

    static func codeStatus(_ code: RedemptionCodeSummary, now: Date = Date()) -> (text: String, tone: Tone) {
        if !code.active { return ("REDEEMED", .done) }
        if let expires = RewardTicketCopy.date(code.expiresAt), expires < now { return ("EXPIRED", .off) }
        return ("OPEN", .active)
    }

    /// "12 of 50 redeemed · 38 open"
    static func codesSummary(total: Int, redeemed: Int) -> String? {
        guard total > 0 else { return nil }
        let open = total - redeemed
        return "\(redeemed) of \(total) redeemed" + (open > 0 ? " \u{00B7} \(open) open" : "")
    }

    /// "Redeemed today 3:10 PM" / "Expires Dec 5"
    static func codeFootnote(_ code: RedemptionCodeSummary, calendar: Calendar = .current, now: Date = Date()) -> String? {
        if !code.active { return when(code.redeemedAt, calendar: calendar, now: now).map { "Redeemed \($0)" } }
        guard let expires = RewardTicketCopy.date(code.expiresAt) else { return nil }
        let day = RewardTicketCopy.dayAndTime(expires, calendar: calendar, now: now)
        return expires < now ? "Expired \(day)" : "Expires \(day)"
    }

    // MARK: Rewards used

    static func ticketPill(_ status: String) -> (text: String, tone: Tone) {
        switch status {
        case "given": return ("GIVEN", .done)
        case "expired": return ("EXPIRED", .off)
        default: return ("OPEN", .new)
        }
    }

    /// "24 rewards used · 3 open now"
    static func ticketsSummary(_ tickets: [VenueRewardTicket]) -> String? {
        guard !tickets.isEmpty else { return nil }
        let open = tickets.filter { $0.status != "given" && $0.status != "expired" }.count
        let total = count(tickets.count, "reward") + " used"
        return open > 0 ? "\(total) \u{00B7} \(open) open now" : total
    }

    /// "Given today 3:10 PM · code ABC123" / "Points went back · Oct 28"
    static func ticketFootnote(_ ticket: VenueRewardTicket, calendar: Calendar = .current, now: Date = Date()) -> String {
        let made = when(ticket.createdAt, calendar: calendar, now: now)
        switch ticket.status {
        case "given":
            let given = when(ticket.givenAt, calendar: calendar, now: now) ?? made
            return ["Given" + (given.map { " \($0)" } ?? ""), "code \(ticket.voucherCode)"].joined(separator: " \u{00B7} ")
        case "expired":
            return ["Not given, points went back", made].compactMap { $0 }.joined(separator: " \u{00B7} ")
        default:
            return ["Redeemed" + (made.map { " \($0)" } ?? ""), "code \(ticket.voucherCode)"].joined(separator: " \u{00B7} ")
        }
    }

    // MARK: Ownership claims

    /// "3 pending · 1 not enrolled"
    static func claimsSummary(_ claims: [VenueClaim]) -> String? {
        guard !claims.isEmpty else { return nil }
        let notEnrolled = claims.filter { $0.venueId == nil }.count
        let pending = "\(claims.count) pending"
        return notEnrolled > 0 ? "\(pending) \u{00B7} \(notEnrolled) not enrolled" : pending
    }

    /// "Ann Lee · ann@x.com · 704-555-0100"
    static func claimContact(_ claim: VenueClaim) -> String {
        var parts = [claim.contactName ?? claim.userDisplayName ?? claim.userEmail ?? claim.userId]
        if let email = claim.contactEmail, !email.isEmpty { parts.append(email) }
        if let phone = claim.contactPhone, !phone.isEmpty { parts.append(phone) }
        return parts.joined(separator: " \u{00B7} ")
    }

    // MARK: Private feedback

    /// "★★★★☆"
    static func stars(_ rating: Int) -> String {
        let stars = max(0, min(5, rating))
        return String(repeating: "\u{2605}", count: stars) + String(repeating: "\u{2606}", count: 5 - stars)
    }

    /// "12 notes · 4.6 stars on average"
    static func feedbackSummary(_ entries: [StoreFeedbackEntry]) -> String? {
        guard !entries.isEmpty else { return nil }
        let average = Double(entries.reduce(0) { $0 + max(0, min(5, $1.rating)) }) / Double(entries.count)
        return "\(count(entries.count, "note")) \u{00B7} \(String(format: "%.1f", average)) stars on average"
    }

    // MARK: Visits & scans

    /// "4 today · 31 this week" (scans that earned nothing aren't counted)
    static func activitySummary(_ dates: [Date], calendar: Calendar = .current, now: Date = Date()) -> String? {
        guard !dates.isEmpty else { return nil }
        let today = dates.filter { calendar.isDate($0, inSameDayAs: now) }.count
        let week = dates.filter { $0 >= now.addingTimeInterval(-7 * 24 * 3600) }.count
        return "\(today) today \u{00B7} \(week) this week"
    }

    // MARK: My venues

    /// "3 stores · 2 on Business"
    static func venuesSummary(stores: Int, business: Int) -> String? {
        guard stores > 0 else { return nil }
        let line = count(stores, "store")
        return business > 0 ? "\(line) \u{00B7} \(business) on Business" : line
    }
}
