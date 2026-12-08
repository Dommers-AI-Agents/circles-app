import Foundation

/// The words on the people lists (Liked by, Followers / Following, Follow
/// Requests, Inner Circle lists, the message and tag pickers), kept out of
/// the views so they're tested (Wes, 2026-12-08: "all screen views are pretty
/// and rich"). A value the server didn't send folds away; never filler.
enum PeopleListCopy {
    /// "Charlotte, NC · 142 places", either half alone, or nil
    static func metaLine(city: String?, placesCount: Int?) -> String? {
        var parts: [String] = []
        if let city = city?.trimmingCharacters(in: .whitespacesAndNewlines), !city.isEmpty { parts.append(city) }
        if let count = placesCount, count > 0 {
            parts.append(count == 1 ? "1 place" : "\(count.formatted()) places")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Liked by 3 people · 2 in your network"; you count as a liker but not
    /// as your own network
    static func likedSummary(total: Int, inNetwork: Int, includesYou: Bool) -> String? {
        guard total > 0 else { return nil }
        let people = total == 1 ? "1 person" : "\(total) people"
        let lead = includesYou && total == 1 ? "Liked by you" : "Liked by \(people)"
        guard inNetwork > 0 else { return lead }
        return "\(lead) · \(inNetwork) in your network"
    }

    /// "Asked 2 days ago", "Asked September 3"
    static func askedLine(_ iso: String?, now: Date = Date()) -> String? {
        guard let iso, let date = parse(iso) else { return nil }
        let when = MomentTimestampFormatter.string(for: date, now: now)
        return "Asked \(when == "Just now" ? "just now" : when)"
    }

    /// "Last message 3 hours ago", or nil before you've talked
    static func lastMessageLine(_ date: Date?, now: Date = Date()) -> String? {
        guard let date else { return nil }
        let when = MomentTimestampFormatter.string(for: date, now: now)
        return "Last message \(when == "Just now" ? "just now" : when)"
    }

    /// The first few members' first names, then "+N" for the rest
    static func memberChips(_ names: [String], limit: Int = 3) -> [String] {
        let first = names
            .map { $0.split(separator: " ").first.map(String.init) ?? $0 }
            .filter { !$0.isEmpty }
        guard first.count > limit else { return first }
        return Array(first.prefix(limit)) + ["+\(first.count - limit)"]
    }

    /// "3 lists · 12 people" for the Inner Circles screen
    static func listsSummary(lists: Int, people: Int) -> String? {
        guard lists > 0 else { return nil }
        let listWord = lists == 1 ? "1 list" : "\(lists) lists"
        guard people > 0 else { return listWord }
        return "\(listWord) · \(people == 1 ? "1 person" : "\(people) people")"
    }

    /// The group picker's bottom line: how many are picked, and what's
    /// still needed for a group
    static func groupSelection(_ count: Int, minimum: Int = 2) -> String {
        switch count {
        case 0: return "Pick \(minimum) or more"
        case let n where n < minimum: return "\(n) selected · pick \(minimum - n) more"
        default: return "\(count) selected"
        }
    }

    private static func parse(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}

/// The button on a Followers / Following / Connections card. Same rules the
/// old row had: on your Following list (or anyone's) a followed person reads
/// "Following" and tapping it unfollows; on a Followers list someone you
/// already follow gets "View"; Connections always "View"; nothing on yourself.
enum FollowListAction: Equatable {
    case follow, following, view, none

    static func resolve(listType: FollowListType, isFollowing: Bool, isMe: Bool) -> FollowListAction {
        if isMe { return .none }
        switch listType {
        case .connections: return .view
        case .following: return isFollowing ? .following : .follow
        case .followers: return isFollowing ? .view : .follow
        }
    }
}
