import Foundation

/// The home people row's loading rules (capacity audit, 2026-12-16).
///
/// - A failed load is not retried here. `APIService` already sends each call
///   twice (`RequestRetryPolicy`); the row's own retry on top made it four.
/// - A young account's empty row IS asked for again. That is not a failure:
///   the server answered "nobody yet" because the people a new account
///   follows from the start are still being written (launch night,
///   2026-08-15). The network layer cannot know that answer is early.
/// - A launch step nudging the row does not load it a second time.
///
/// Pure: no UIKit, no services.
enum PeopleRowLoad {

    /// Re-asks for a young account's empty row
    static let emptyRowReasks = 3
    /// How long an account counts as young
    static let youngAccount: TimeInterval = 48 * 3600

    enum Outcome: Equatable {
        /// Leave the people already on screen
        case keepShown
        /// Nothing to show and the load failed: say so, offer "Try again"
        case showError
        /// The server answered: show what it said (possibly nobody)
        case showAnswer
    }

    /// The first page came back with nobody to show. `failed`: the
    /// active-relationships call failed (the connections list is only its
    /// fallback, so an empty answer from the first is an answer).
    static func emptyFirstPage(failed: Bool, showingPeople: Bool) -> Outcome {
        // A refresh that comes back with nothing is a hiccup, not news that
        // the person lost every connection
        if showingPeople { return .keepShown }
        return failed ? .showError : .showAnswer
    }

    /// The server said the row is empty: ask again after a moment?
    /// `asksSoFar`: re-asks already made. `accountAge`: nil when unknown.
    static func reasksEmptyRow(asksSoFar: Int, accountAge: TimeInterval?) -> Bool {
        guard let accountAge, accountAge < youngAccount else { return false }
        return asksSoFar < emptyRowReasks
    }

    /// A launch step (Home appearing, its first load finishing) asked the
    /// row to load. The row loads itself when created, so only when that
    /// load is neither on its way nor just back.
    static func launchNudgeLoads(loading: Bool, loadedAt: Date?, now: Date = Date()) -> Bool {
        if loading { return false }
        return RefreshPacing.due(last: loadedAt, every: RefreshPacing.launchReuse, now: now)
    }
}
