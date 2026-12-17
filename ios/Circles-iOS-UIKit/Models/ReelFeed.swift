import Foundation

/// One page of Reels for You (GET /api/reels/feed, 2026-12-15).
struct ReelFeedPage: Decodable {
    let items: [ReelItem]
    let cursor: String?
    let hasMore: Bool
    let sound: Bool?
}

/// A YouTube Short, or a friend's Moment, in the stream.
struct ReelItem: Decodable, Equatable {
    enum Kind: String, Decodable { case youtube, moment }

    struct Place: Decodable, Equatable {
        let globalPlaceId: String
        let name: String
    }

    let key: String
    let kind: Kind
    let interests: [String]
    let distanceKm: Double?
    // YouTube
    let videoId: String?
    let title: String?
    let channel: String?
    let durationSec: Int?
    let place: Place?
    // A friend's Moment
    let moment: PlaceVideo?
    /// This person hearted the clip (it comes back hearted)
    let liked: Bool?

    /// The channel (or friend) the ranker spaces apart and the learning tracks
    var channelKey: String? {
        switch kind {
        case .youtube: return channel
        case .moment: return moment.map { "user:\($0.userId)" }
        }
    }

    static func == (lhs: ReelItem, rhs: ReelItem) -> Bool { lhs.key == rhs.key }
}

/// The person's hearted clips, newest first (GET /api/reels/likes).
struct ReelLikedPage: Decodable {
    let items: [ReelItem]
    /// Pass back for the next page; nil = no more
    let before: String?
}

/// A clip someone shared (GET /api/reels/clip/:videoId) and who shared it.
struct ReelSharedClip: Decodable {
    struct Sharer: Decodable, Equatable {
        let id: String
        let name: String
    }
    let item: ReelItem
    let sharedBy: Sharer?
}

/// The Modify sheet (GET/PUT /api/reels/interests).
struct ReelInterests: Codable, Equatable {
    struct Option: Codable, Equatable {
        let id: String
        let title: String
    }
    /// false = never saved; `interests` is then a suggestion from their saves
    var chosen: Bool
    var interests: [String]
    var nearMe: Bool
    var familyOnly: Bool
    var sound: Bool
    /// Home opens on the reels instead of Activity (2026-12-17); nil from an older server
    var homeFirst: Bool? = nil
    var options: [Option]

    /// Titles of the picked interests, in list order (the bar's subtitle)
    var pickedTitles: [String] {
        options.filter { interests.contains($0.id) }.map(\.title)
    }
}
