import Foundation

// MARK: - Activity Type
enum ActivityType: String, Codable, CaseIterable {
    case placeAdded = "place_added"
    case placeLiked = "place_liked"
    case placeCommented = "place_commented"
    case circleCreated = "circle_created"
    case commentLiked = "comment_liked"
    case checkIn = "check_in"
    case videoUploaded = "video_uploaded"
    case photoUploaded = "photo_uploaded"
    case placeDiscovered = "place_discovered"
    case globalPlaceLiked = "global_place_liked"
    case videoLiked = "video_liked"
    case commentAdded = "comment_added"
    case circleLiked = "circle_liked"
    case circleCommented = "circle_commented"
    case suggestionSent = "suggestion_sent"
    case suggestionAccepted = "suggestion_accepted"
    case profileUpdated = "profile_updated"
    case userActivity = "user_activity"
    case reactionAdded = "reaction_added"
    // Venue (store-owner) updates surfaced to place followers
    case venueAnnouncement = "venue_announcement"
    case venueOffer = "venue_offer"
    /// A finished workout shared from the Workouts widget; opens the workout
    case workoutShared = "workout_shared"
    /// A run posted from FavRun; opens the run (map, splits)
    case runShared = "run_shared"
    // The owner's own "sent" history (metadata.ownerOnly — only they see
    // these). Unknown to the feed until 2026-10-05, so they read "shared an
    // update" and did nothing when tapped.
    /// A postcard sent in Messages; opens the Postcard widget
    case postcardSent = "postcard_sent"
    /// A printed postcard ordered to be mailed; opens that order
    case postcardMailed = "postcard_mailed"
    /// A child's drawing mailed with Fridge Mail; opens Fridge Mail
    case fridgemailSent = "fridgemail_sent"
    /// Fallback for activity types this build doesn't know. The backend adds
    /// types over time; an unknown one must not fail the decode of an entire
    /// home screen response and blank the feed.
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = ActivityType(rawValue: raw) ?? .unknown
    }
}

// MARK: - Activity Model
struct Activity: Codable {
    let id: String
    let type: ActivityType
    let actorId: String
    let actor: User?
    let targetType: String
    let targetId: String
    let targetName: String
    let circleId: String?
    let circleName: String?
    let metadata: ActivityMetadata?
    let timestamp: Date
    let isRead: Bool?
    let reactionCount: Int?
    let commentCount: Int?
    let userReaction: String? // Current user's reaction emoji
    let reactionSummary: [ReactionSummary]? // Top reactions with counts
    /// When the row counts as having happened for the feed's order: its time
    /// nudged a few hours for a new place, a first visit, a photo (servers
    /// from 2026-12-18 with `order=smart`; nil = `timestamp`)
    var rankAt: Date? = nil

    /// The time the feed is ordered by
    var feedTime: Date { rankAt ?? timestamp }
    
    enum CodingKeys: String, CodingKey {
        case id = "_id"
        case type
        case actorId
        case actor
        case targetType
        case targetId
        case targetName
        case circleId
        case circleName
        case metadata
        case timestamp
        case isRead
        case reactionCount
        case commentCount
        case userReaction
        case reactionSummary
        case rankAt
    }
    
    // Check if user has reacted
    var hasUserReacted: Bool {
        return userReaction != nil
    }
    
    // Get user's reaction style
    var userReactionStyle: ReactionStyle? {
        guard let emoji = userReaction else { return nil }
        return ReactionStyle(emoji: emoji)
    }

    /// Copy with a locally-applied reaction toggle. Activity is immutable, so
    /// feed rows are rebuilt in place after a like instead of refetching the
    /// whole feed (which would reset pagination and scroll position).
    func withReaction(userReaction newReaction: String?, reactionCount newCount: Int, reactionSummary newSummary: [ReactionSummary]?) -> Activity {
        return Activity(
            id: id, type: type, actorId: actorId, actor: actor,
            targetType: targetType, targetId: targetId, targetName: targetName,
            circleId: circleId, circleName: circleName, metadata: metadata,
            timestamp: timestamp, isRead: isRead,
            reactionCount: newCount, commentCount: commentCount,
            userReaction: newReaction, reactionSummary: newSummary,
            rankAt: rankAt
        )
    }

    /// Copy with a locally-resolved actor. Rows can arrive actorless (stale
    /// cache, partial server hydration); the feed patches them from users it
    /// already knows rather than rendering an anonymous row.
    func withActor(_ newActor: User) -> Activity {
        return Activity(
            id: id, type: type, actorId: actorId, actor: newActor,
            targetType: targetType, targetId: targetId, targetName: targetName,
            circleId: circleId, circleName: circleName, metadata: metadata,
            timestamp: timestamp, isRead: isRead,
            reactionCount: reactionCount, commentCount: commentCount,
            userReaction: userReaction, reactionSummary: reactionSummary,
            rankAt: rankAt
        )
    }

    /// Copy with an updated comment count (same in-place row update pattern)
    func withCommentCount(_ newCount: Int) -> Activity {
        return Activity(
            id: id, type: type, actorId: actorId, actor: actor,
            targetType: targetType, targetId: targetId, targetName: targetName,
            circleId: circleId, circleName: circleName, metadata: metadata,
            timestamp: timestamp, isRead: isRead,
            reactionCount: reactionCount, commentCount: newCount,
            userReaction: userReaction, reactionSummary: reactionSummary,
            rankAt: rankAt
        )
    }
}

// MARK: - Activity Metadata
struct ActivityMetadata: Codable {
    let comment: String?
    let placePhoto: String?
    let placeAddress: String?
    let placeId: String?
    let globalPlaceId: String?  // Canonical venue id (photo-like activities target a photo, not a place)
    let message: String?  // For check-in messages
    let endTime: String?  // For check-in end time
    let latitude: Double?  // For check-in place location
    let longitude: Double?  // For check-in place location
    let placeCategory: String?  // For check-in place category
    let circleId: String?  // For check-in circle reference
    let circleName: String?  // For check-in circle name
    let videoTitle: String?  // For video uploads
    let videoThumbnail: String?  // For video uploads
    let videoDuration: Double?  // For video uploads
    /// The moment's playable clip, so the feed can loop it inline (rows written from 2026-11-16; older rows have none)
    var videoUrl: String? = nil
    let contentType: String?  // Moment content: "photo" | "video" (photo moments ride the video pipeline)
    let workoutPostId: String?  // Shared workout the row opens
    let workoutDetail: String?  // "6 exercises · 42 min · 2 PRs"
    /// The gym the author checked into for this workout; its photo rides in placePhoto (rows from 2026-11-19)
    var workoutPlaceName: String? = nil
    let runId: String?  // Posted run the row opens
    let runDetail: String?  // "3.10 mi · 26:40 · 8:36/mi"
    let imageUrl: String?  // Postcard / Fridge Mail picture
    let recipientName: String?  // Who a postcard / Fridge Mail went to
    /// A person's visits to one place drawn as one card (servers from
    /// 2026-12-18): this row is the newest visit
    var visitChain: VisitChain? = nil
}

/// A person's visits to one place, shown as one card that moves up with each
/// visit (Wes, 2026-12-18). Each visit is at most two weeks after the last.
struct VisitChain: Codable, Equatable {
    /// Visits in the chain, this one included
    var visits: Int
    /// The read stopped at its limit: there may be more
    var capped: Bool? = nil
    /// The chain's first visit (ISO)
    var since: String? = nil
    /// Visits in the two weeks up to this one
    var recentVisits: Int? = nil
    /// Three or more visits in two weeks
    var routine: Bool? = nil
    /// The person's first visit here the viewer can see
    var firstVisit: Bool? = nil
    /// Every visit folded into this card (newest first), so an older card
    /// on screen can be dropped when this one arrives
    var activityIds: [String]? = nil
}

// MARK: - Activity Helper Methods
extension Activity {
    var formattedDescription: String {
        switch type {
        case .placeAdded:
            return "added \(targetName) to \(circleName ?? "a circle")"
        case .placeLiked:
            return "liked \(targetName)"
        case .placeCommented:
            return "commented on \(targetName)"
        case .circleCreated:
            return "created a new circle \(targetName)"
        case .commentLiked:
            // Older activities stamped targetName as "Comment on <place>" —
            // combined with this template that read "liked a comment on
            // Comment on <place>". Strip the redundant prefix.
            let placeName = targetName.hasPrefix("Comment on ")
                ? String(targetName.dropFirst("Comment on ".count))
                : targetName
            return "liked a comment on \(placeName)"
        case .checkIn:
            return "checked in at \(targetName)"
        case .videoUploaded:
            // Photo moments ride the video pipeline (type video_uploaded);
            // metadata.contentType tells them apart for the row wording
            return metadata?.contentType == "photo"
                ? "shared a photo at \(targetName)"
                : "uploaded a video at \(targetName)"
        case .photoUploaded:
            return "uploaded a photo at \(targetName)"
        case .placeDiscovered:
            return "discovered \(targetName)"
        case .globalPlaceLiked:
            // These are photo likes — targetId is the photo id, the venue
            // lives in metadata.globalPlaceId
            return "liked a photo at \(targetName)"
        case .videoLiked:
            return "liked \(targetName)"
        case .commentAdded:
            return "commented on \(targetName)"
        case .circleLiked:
            return "liked the circle \(targetName)"
        case .circleCommented:
            return "commented on the circle \(targetName)"
        case .suggestionSent:
            return "suggested \(targetName)"
        case .suggestionAccepted:
            return "accepted a suggestion for \(targetName)"
        case .profileUpdated:
            return "updated their profile"
        case .userActivity:
            return "was active"
        case .reactionAdded:
            return "reacted to \(targetName)"
        case .venueAnnouncement:
            if let title = metadata?.message, !title.isEmpty {
                return "posted an announcement: \(title)"
            }
            return "posted an announcement"
        case .venueOffer:
            if let title = metadata?.message, !title.isEmpty {
                return "added a new offer: \(title)"
            }
            return "added a new offer"
        case .workoutShared:
            return "finished a workout: \(targetName)"
        case .runShared:
            return "went for a run 🏃 \(metadata?.runDetail ?? "")"
        case .postcardSent:
            return "sent a postcard to \(targetName)"
        case .postcardMailed:
            return "mailed a printed postcard to \(targetName)"
        case .fridgemailSent:
            return "mailed Fridge Mail to \(targetName)"
        case .unknown:
            return "shared an update"
        }
    }
    
    var timeAgo: String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter.localizedString(for: timestamp, relativeTo: Date())
    }
}

// MARK: - Grouped Activity Summary
extension Array where Element == Activity {
    /// One-line summary for a burst of activities by the same actor, e.g.
    /// "liked 5 places, uploaded 2 photos, and created a circle".
    /// Single-occurrence types fall back to their normal phrasing.
    var groupSummary: String {
        var parts: [String] = []
        var countedTypes: Set<ActivityType> = []

        for activity in self {
            guard !countedTypes.contains(activity.type) else { continue }
            countedTypes.insert(activity.type)
            let count = filter { $0.type == activity.type }.count

            if count == 1 {
                parts.append(activity.formattedDescription)
                continue
            }

            switch activity.type {
            case .placeAdded:
                parts.append("added \(count) places")
            case .placeLiked, .globalPlaceLiked:
                parts.append("liked \(count) places")
            case .placeCommented, .commentAdded:
                parts.append("commented on \(count) places")
            case .commentLiked:
                parts.append("liked \(count) comments")
            case .photoUploaded:
                parts.append("uploaded \(count) photos")
            case .videoUploaded:
                parts.append("shared \(count) moments")
            case .videoLiked:
                parts.append("liked \(count) moments")
            case .circleCreated:
                parts.append("created \(count) circles")
            case .circleLiked:
                parts.append("liked \(count) circles")
            case .circleCommented:
                parts.append("commented on \(count) circles")
            case .suggestionSent:
                parts.append("sent \(count) suggestions")
            case .suggestionAccepted:
                parts.append("accepted \(count) suggestions")
            case .reactionAdded:
                parts.append("reacted to \(count) posts")
            default:
                parts.append("shared \(count) updates")
            }
        }

        switch parts.count {
        case 0: return "shared an update"
        case 1: return parts[0]
        case 2: return "\(parts[0]) and \(parts[1])"
        default: return parts.dropLast().joined(separator: ", ") + ", and \(parts.last!)"
        }
    }
}