import Foundation

/// How often the app re-asks the server for things it asks on its own (on
/// launch, on return to the app, when Home appears), as opposed to because
/// the person did something (capacity audit, 2026-12-16). Each of these was
/// asked every time, several times a launch or on every app switch.
///
/// A forced ask (the person's own action, pull to refresh, an event that
/// says the answer changed) is never held back.
///
/// Pure: no UIKit, no services.
enum RefreshPacing {

    /// Launch callers that ask one after another (preload, Home, the people
    /// row, the home-screen widget) share one answer for this long
    static let launchReuse: TimeInterval = 30

    /// The store someone runs (`rewards/my-venues`) between Home appearances
    static let ownedStore: TimeInterval = 600

    /// Putting widget reminders back on return to the app. They are set days
    /// ahead and only another phone can change them behind this one's back.
    static let widgetReminders: TimeInterval = 1800

    /// The app icon's count on return to the app (quick app switches)
    static let iconBadge: TimeInterval = 30

    /// The home-screen widget's snapshot when nothing it shows has changed
    static let widgetSnapshot: TimeInterval = 900

    /// Whether to ask now. `last`: when the last ask succeeded, nil = never.
    static func due(last: Date?, every interval: TimeInterval, forced: Bool = false, now: Date = Date()) -> Bool {
        guard !forced, let last else { return true }
        let age = now.timeIntervalSince(last)
        // A clock set back must not hold the next ask off for long
        return age < 0 || age >= interval
    }

    /// The home-screen widget's snapshot (friends' recent saves and
    /// check-ins, the coin balance) when the app goes to the background:
    /// written again when something it shows changed, else only when the
    /// last one is old. It used to be two requests on every backgrounding.
    static func widgetSnapshotDue(last: Date?, changed: Bool, now: Date = Date()) -> Bool {
        due(last: last, every: widgetSnapshot, forced: changed, now: now)
    }

    /// A live-stream event that changes what the home-screen widget shows
    /// (it lists friends' saves and check-ins)
    static func widgetSnapshotChanged(byStreamEvent type: String) -> Bool {
        switch type {
        case "new_activity", "place_added", "connection_activity", "check_in": return true
        default: return false
        }
    }

    /// A push that says the stores this person runs, or what the Home card
    /// shows of them (orders waiting), changed: a claim approved or filed,
    /// a new order, feedback.
    static func pushChangesOwnedStore(type: String?) -> Bool {
        switch type {
        case "store_claim_approved", "store_claim", "order_new", "store_feedback": return true
        default: return false
        }
    }

    /// Whether the server's last "does this person still need the tour?"
    /// answer stands in for asking again. "Done" does not change back, so
    /// it is kept until sign-out or a reset; "still needed" only long
    /// enough to cover launch's callers (it was asked twice per launch).
    static func tutorialStatusReusable(needsTutorial: Bool, answeredAt: Date, now: Date = Date()) -> Bool {
        if !needsTutorial { return true }
        return !due(last: answeredAt, every: launchReuse, now: now)
    }

    /// What a caller of a shared load does
    enum Load: Equatable {
        /// Take the answer that just came back
        case reuse
        /// One is on its way: take its answer
        case wait
        /// Ask the server
        case send
    }

    /// A load several callers make in a row. A caller who can live with an
    /// answer from moments ago (`mayReuse`: the launch callers) takes it, or
    /// waits for the one on its way; everyone else asks.
    static func load(mayReuse: Bool, answeredAt: Date?, inFlight: Bool,
                     window: TimeInterval = launchReuse, now: Date = Date()) -> Load {
        guard mayReuse else { return .send }
        if inFlight { return .wait }
        if let answeredAt, !due(last: answeredAt, every: window, now: now) { return .reuse }
        return .send
    }
}
