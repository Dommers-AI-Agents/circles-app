import Foundation

/// One page of Reels for You (GET /api/reels/feed, 2026-12-15).
struct ReelFeedPage: Decodable {
    let items: [ReelItem]
    let cursor: String?
    let hasMore: Bool
    let sound: Bool?

    private enum CodingKeys: String, CodingKey { case items, cursor, hasMore, sound }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decode([LossyReelItem].self, forKey: .items).compactMap(\.item)
        cursor = try c.decodeIfPresent(String.self, forKey: .cursor)
        hasMore = try c.decode(Bool.self, forKey: .hasMore)
        sound = try c.decodeIfPresent(Bool.self, forKey: .sound)
    }
}

/// One item that may be of a kind a later server adds: it is skipped, never
/// the whole page (2026-12-19).
struct LossyReelItem: Decodable {
    let item: ReelItem?
    init(from decoder: Decoder) throws { item = try? ReelItem(from: decoder) }
}

/// A reel someone in your network shared from Instagram, TikTok or YouTube
/// (Wes, 2026-12-19). One per reel, with everyone you may see who shared it.
struct SharedReel: Decodable, Equatable {
    struct Sharer: Decodable, Equatable {
        let id: String
        let name: String
        let profilePicture: String?
    }
    /// `instagram_<id>`, `tiktok_<id>`, `youtube_<id>`
    let key: String
    let platform: String
    let url: String
    let externalId: String?
    let title: String?
    let author: String?
    let coverUrl: String?
    /// Instagram and YouTube play in the app; TikTok opens TikTok (its player
    /// always pushes its own app)
    let playsHere: Bool?
    let sharers: [Sharer]
    let note: String?
    let noteBy: String?
    let sharedAt: String?
    let mine: Bool?

    var platformName: String {
        switch platform {
        case "instagram": return "Instagram"
        case "tiktok": return "TikTok"
        case "youtube": return "YouTube"
        default: return "the web"
        }
    }

    /// "Brittany", "Sal and Brittany", "Sal, Brittany and 2 others"
    var sharedByText: String {
        let names = sharers.map(\.name)
        switch names.count {
        case 0: return "Someone in your network"
        case 1: return names[0]
        case 2: return "\(names[0]) and \(names[1])"
        default:
            let others = names.count - 2
            return "\(names[0]), \(names[1]) and \(others) other\(others == 1 ? "" : "s")"
        }
    }

    /// The video ID inside the key (`instagram_ABC` → `ABC`)
    var mediaId: String { externalId ?? String(key.split(separator: "_", maxSplits: 1).last ?? "") }
}

/// A YouTube Short, a friend's Moment, or a reel your network shared, in the stream.
struct ReelItem: Decodable, Equatable {
    enum Kind: String, Decodable { case youtube, moment, shared }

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
    // A reel your network shared
    var shared: SharedReel? = nil

    /// The channel (or friend) the ranker spaces apart and the learning tracks
    var channelKey: String? {
        switch kind {
        case .youtube: return channel
        case .moment: return moment.map { "user:\($0.userId)" }
        case .shared: return nil
        }
    }

    static func == (lhs: ReelItem, rhs: ReelItem) -> Bool { lhs.key == rhs.key }

    /// A reel from "Shared by your network", as a stream item
    static func shared(_ reel: SharedReel) -> ReelItem {
        ReelItem(key: "s:\(reel.key)", kind: .shared, interests: [], distanceKm: nil, videoId: nil, title: reel.title,
                 channel: nil, durationSec: nil, place: nil, moment: nil, liked: nil, shared: reel)
    }
}

/// The person's hearted clips, newest first (GET /api/reels/likes).
struct ReelLikedPage: Decodable {
    let items: [ReelItem]
    /// Pass back for the next page; nil = no more
    let before: String?

    private enum CodingKeys: String, CodingKey { case items, before }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decode([LossyReelItem].self, forKey: .items).compactMap(\.item)
        before = try c.decodeIfPresent(String.self, forKey: .before)
    }
}

/// This week's reels from the network (GET /api/reels/shared/network).
struct SharedReelsPage: Decodable {
    let items: [SharedReel]
    let days: Int
}

/// What the share sheet shows before sharing (GET /api/reels/shared/preview).
struct SharedReelPreview: Decodable {
    struct Reel: Decodable {
        let key: String
        let platform: String
        let url: String
        let title: String?
        let author: String?
        let coverUrl: String?
        let playsHere: Bool?
    }
    struct YourShare: Decodable {
        let visibility: String
        let note: String
    }
    let reel: Reel
    let yourShare: YourShare?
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
