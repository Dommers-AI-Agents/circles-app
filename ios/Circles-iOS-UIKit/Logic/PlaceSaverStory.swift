import Foundation

/// What one person's saves of a place say on the Saved by screen (Wes,
/// 2026-12-08: "make it pretty? Richer?"): the circles they put it in, when
/// they saved it, their rating, a photo they took, their city and how many
/// places they keep. The server builds it only from saves the viewer may
/// already see. Every field is optional, so an older server decodes as empty.
struct PlaceSaverStory: Decodable, Equatable {
    struct CircleRef: Decodable, Equatable {
        let id: String
        let name: String
    }

    let circles: [CircleRef]
    let savedAt: String?
    let rating: Int?
    let photoUrl: String?
    let city: String?
    let placesCount: Int?

    init(circles: [CircleRef] = [], savedAt: String? = nil, rating: Int? = nil,
         photoUrl: String? = nil, city: String? = nil, placesCount: Int? = nil) {
        self.circles = circles
        self.savedAt = savedAt
        self.rating = rating
        self.photoUrl = photoUrl
        self.city = city
        self.placesCount = placesCount
    }

    private enum CodingKeys: String, CodingKey { case circles, savedAt, rating, photoUrl, city, placesCount }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        circles = (try? c.decodeIfPresent([CircleRef].self, forKey: .circles)) ?? []
        savedAt = try? c.decodeIfPresent(String.self, forKey: .savedAt)
        rating = try? c.decodeIfPresent(Int.self, forKey: .rating)
        photoUrl = try? c.decodeIfPresent(String.self, forKey: .photoUrl)
        city = try? c.decodeIfPresent(String.self, forKey: .city)
        placesCount = try? c.decodeIfPresent(Int.self, forKey: .placesCount)
    }
}

/// The place at the top of the Saved by screen
struct PlaceSaversHeader: Decodable, Equatable {
    let name: String?
    let photoUrl: String?
}

/// The words on the Saved by screen, kept out of the view so they're tested
enum PlaceSaverCopy {
    /// "Charlotte, NC · 142 places", either half alone, or nil
    static func metaLine(_ story: PlaceSaverStory) -> String? {
        var parts: [String] = []
        if let city = story.city?.trimmingCharacters(in: .whitespaces), !city.isEmpty { parts.append(city) }
        if let count = story.placesCount, count > 0 {
            parts.append(count == 1 ? "1 place" : "\(count.formatted()) places")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// The circle chips to show, with "+N" for the rest
    static func circleChips(_ story: PlaceSaverStory, limit: Int = 2) -> [String] {
        let names = story.circles.map(\.name).filter { !$0.isEmpty }
        guard names.count > limit else { return names }
        return Array(names.prefix(limit)) + ["+\(names.count - limit)"]
    }

    /// "Saved 3 days ago", "Saved September 3"
    static func savedLine(_ story: PlaceSaverStory, now: Date = Date()) -> String? {
        guard let iso = story.savedAt, let date = parse(iso) else { return nil }
        return "Saved \(MomentTimestampFormatter.string(for: date, now: now).lowercasedIfRelative)"
    }

    /// "9/10", or nil when they haven't rated it
    static func ratingText(_ story: PlaceSaverStory) -> String? {
        guard let rating = story.rating, (0...10).contains(rating) else { return nil }
        return "\(rating)/10"
    }

    /// "Saved by 3 people · 2 in your network"; you count as a saver but
    /// not as your own network
    static func summary(total: Int, inNetwork: Int, includesYou: Bool) -> String {
        let people = total == 1 ? "1 person" : "\(total) people"
        let lead = includesYou && total == 1 ? "Saved by you" : "Saved by \(people)"
        guard inNetwork > 0 else { return lead }
        return "\(lead) · \(inNetwork) in your network"
    }

    private static func parse(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}

private extension String {
    /// "Just now" / "3 days ago" read mid-sentence; dates keep their capital
    var lowercasedIfRelative: String {
        if self == "Just now" { return "just now" }
        return self
    }
}
