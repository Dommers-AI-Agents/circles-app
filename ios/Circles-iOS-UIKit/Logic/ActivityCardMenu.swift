import Foundation

/// The "•••" on an Activity card (Wes, 2026-12-18, after Brittany's
/// feedback: "I don't need to see every time Wes checks in to ymca"). The
/// viewer decides what they see less of; muting is not unfollowing — the
/// person stays connected and their places stay on the map. Pure.
enum ActivityCardMenu {
    enum Action: Equatable {
        /// Save the card's place to one of your circles
        case savePlace
        /// Share the card's place
        case sharePlace
        /// Fewer of this person's check-ins at this place
        case fewerVisits(person: String, place: String)
        /// Fewer of this person's check-ins anywhere (their new places still show)
        case fewerCheckIns(person: String)
        /// None of this person's activity in your feed
        case mutePerson(person: String)
        /// This card only
        case hide
        /// Report it (App Review 1.2)
        case report
        /// Your own card
        case delete
    }

    /// The menu for one card, top to bottom: things to do with the place,
    /// then "see less", then report. Your own card: share and delete.
    static func actions(for activity: Activity, viewerId: String?) -> [Action] {
        let isMine = viewerId.map { !$0.isEmpty && $0 == activity.actorId } ?? false
        let place = placeKey(of: activity) != nil
        var out: [Action] = []
        if isMine {
            if place { out.append(.sharePlace) }
            out.append(.delete)
            return out
        }
        if place {
            out.append(.savePlace)
            out.append(.sharePlace)
        }
        // A store's own post: hide it; there's no person to mute or report
        if isVenue(activity) {
            out.append(.hide)
            return out
        }
        let person = firstName(activity.actor?.displayName)
        if activity.type == .checkIn {
            if place, let name = placeName(of: activity) {
                out.append(.fewerVisits(person: person, place: name))
            }
            out.append(.fewerCheckIns(person: person))
        }
        out.append(.mutePerson(person: person))
        out.append(.hide)
        out.append(.report)
        return out
    }

    static func title(_ action: Action) -> String {
        switch action {
        case .savePlace: return "Save place"
        case .sharePlace: return "Share place"
        case .fewerVisits(let person, let place): return "Show fewer of \(possessive(person)) check-ins at \(place)"
        case .fewerCheckIns(let person): return "Show fewer of \(possessive(person)) check-ins"
        case .mutePerson(let person): return "Mute \(possessive(person)) activity"
        case .hide: return "Hide this"
        case .report: return "Report"
        case .delete: return "Delete this activity"
        }
    }

    /// A line under the title, where one helps
    static func subtitle(_ action: Action) -> String? {
        switch action {
        case .fewerCheckIns: return "Their new places still show"
        case .mutePerson: return "You stay connected; they won't know"
        default: return nil
        }
    }

    static func symbol(_ action: Action) -> String {
        switch action {
        case .savePlace: return "bookmark"
        case .sharePlace: return "square.and.arrow.up"
        case .fewerVisits: return "mappin.slash"
        case .fewerCheckIns: return "figure.walk.departure"
        case .mutePerson: return "speaker.slash"
        case .hide: return "eye.slash"
        case .report: return "flag"
        case .delete: return "trash"
        }
    }

    static func isDestructive(_ action: Action) -> Bool {
        action == .report || action == .delete
    }

    /// What the server stores for a "see less" choice; nil for the others
    static func muteRequest(_ action: Action, activity: Activity) -> FeedMuteRequest? {
        switch action {
        case .fewerVisits(_, let place):
            guard let key = placeKey(of: activity) else { return nil }
            return FeedMuteRequest(kind: .visits, actorId: activity.actorId, placeKey: key, placeName: place)
        case .fewerCheckIns:
            return FeedMuteRequest(kind: .checkIns, actorId: activity.actorId)
        case .mutePerson:
            return FeedMuteRequest(kind: .person, actorId: activity.actorId)
        case .hide:
            return FeedMuteRequest(kind: .activity, actorId: activity.actorId, activityId: activity.id)
        default:
            return nil
        }
    }

    /// The line shown after a "see less" choice, next to Undo
    static func confirmation(_ action: Action) -> String {
        switch action {
        case .fewerVisits(let person, let place): return "You'll see fewer of \(possessive(person)) check-ins at \(place)"
        case .fewerCheckIns(let person): return "You'll see fewer of \(possessive(person)) check-ins"
        case .mutePerson(let person): return "\(possessive(person)) activity is muted"
        default: return "Hidden"
        }
    }

    /// Does this card's row leave the feed after `request`?
    static func isMuted(_ activity: Activity, by request: FeedMuteRequest) -> Bool {
        guard activity.actorId == request.actorId || request.kind == .activity else { return false }
        switch request.kind {
        case .person: return true
        case .checkIns: return activity.type == .checkIn
        case .visits:
            guard activity.type == .checkIn, let key = request.placeKey else { return false }
            return [activity.metadata?.globalPlaceId, activity.metadata?.placeId].contains(key)
        case .activity: return activity.id == request.activityId
        }
    }

    // MARK: Pieces

    /// The place a card is about: its venue id, else its save id
    static func placeKey(of activity: Activity) -> String? {
        guard ActivityPlaceGrouping.isAboutPlace(activity) else { return nil }
        let meta = activity.metadata
        for id in [meta?.globalPlaceId, meta?.placeId, activity.targetType == "place" ? activity.targetId : nil] {
            if let id, !id.isEmpty { return id }
        }
        return nil
    }

    static func placeName(of activity: Activity) -> String? {
        let name = activity.targetName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty || name == "Unknown Place" ? nil : name
    }

    static func isVenue(_ activity: Activity) -> Bool { activity.actorId.hasPrefix("place_") }

    /// "Wes" from "Wes Sgroi"; "Someone" when there's no name
    static func firstName(_ displayName: String?) -> String {
        let trimmed = (displayName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.split(separator: " ").first.map(String.init) ?? "Someone"
    }

    /// "Wes's", "James's"
    static func possessive(_ name: String) -> String { "\(name)'s" }
}

/// One "see less" choice, as the server stores it
/// (POST network/feed-preferences/mute and …/unmute)
struct FeedMuteRequest: Codable, Equatable {
    enum Kind: String, Codable { case person, checkIns, visits, activity }
    var kind: Kind
    var actorId: String
    var placeKey: String? = nil
    var placeName: String? = nil
    var activityId: String? = nil
}

/// The words on a card for a person's visits to one place (Wes, 2026-12-18:
/// "one card that keeps increasing in relevance"). Pure.
enum VisitChainCopy {
    /// The card's chip: "First visit", "5 visits since Dec 4", or nil for
    /// one visit (the card says "Checked in" then)
    static func chip(_ chain: VisitChain?, now: Date = Date(), calendar: Calendar = .current) -> String? {
        guard let chain else { return nil }
        if chain.visits <= 1 {
            return chain.firstVisit == true ? "First visit" : nil
        }
        let count = chain.capped == true ? "\(chain.visits)+" : "\(chain.visits)"
        guard chain.capped != true, let since = chain.since.flatMap(parse) else { return "\(count) visits" }
        return "\(count) visits since \(shortDate(since, now: now, calendar: calendar))"
    }

    /// "Dec 4", or "Dec 4, 2025" in another year
    static func shortDate(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        f.dateFormat = sameYear ? "MMM d" : "MMM d, yyyy"
        return f.string(from: date)
    }

    private static func parse(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}
