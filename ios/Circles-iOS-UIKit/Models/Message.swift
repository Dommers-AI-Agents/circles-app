import Foundation

// MARK: - Helper for decoding metadata
private struct DynamicCodingKeys: CodingKey {
    var stringValue: String
    var intValue: Int?
    
    init?(stringValue: String) {
        self.stringValue = stringValue
    }
    
    init?(intValue: Int) {
        return nil
    }
}

// MARK: - Message Model
struct Message: Codable, Identifiable {
    let id: String
    let conversationId: String
    let senderId: String
    let type: MessageType
    var content: String?
    let mediaUrl: String?
    let metadata: [String: Any]?
    let readBy: [String]?
    let deliveredTo: [String]?
    var editedAt: String?
    var deletedAt: String?
    let createdAt: String
    
    // Populated sender details (not from database)
    var senderDetails: User?
    
    private enum CodingKeys: String, CodingKey {
        case id = "_id"
        case conversationId
        case senderId
        case type
        case content
        case mediaUrl
        case metadata
        case readBy
        case deliveredTo
        case editedAt
        case deletedAt
        case createdAt
        case senderDetails
    }
    
    // Custom encoding/decoding to handle metadata as [String: Any]
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        
        id = try container.decode(String.self, forKey: .id)
        conversationId = try container.decode(String.self, forKey: .conversationId)
        senderId = try container.decode(String.self, forKey: .senderId)
        type = try container.decode(MessageType.self, forKey: .type)
        content = try container.decodeIfPresent(String.self, forKey: .content)
        mediaUrl = try container.decodeIfPresent(String.self, forKey: .mediaUrl)
        readBy = try container.decodeIfPresent([String].self, forKey: .readBy)
        deliveredTo = try container.decodeIfPresent([String].self, forKey: .deliveredTo)
        editedAt = try container.decodeIfPresent(String.self, forKey: .editedAt)
        deletedAt = try container.decodeIfPresent(String.self, forKey: .deletedAt)
        createdAt = try container.decode(String.self, forKey: .createdAt)
        senderDetails = try container.decodeIfPresent(User.self, forKey: .senderDetails)
        
        // Decode metadata - handle both direct JSON object and Data formats
        if container.contains(.metadata) {
            // Try to decode as a nested container (direct JSON object from backend)
            if let metadataContainer = try? container.nestedContainer(keyedBy: DynamicCodingKeys.self, forKey: .metadata) {
                var dict = [String: Any]()
                for key in metadataContainer.allKeys {
                    if let value = try? metadataContainer.decode(String.self, forKey: key) {
                        dict[key.stringValue] = value
                    } else if let value = try? metadataContainer.decode(Int.self, forKey: key) {
                        dict[key.stringValue] = value
                    } else if let value = try? metadataContainer.decode(Double.self, forKey: key) {
                        dict[key.stringValue] = value
                    } else if let value = try? metadataContainer.decode(Bool.self, forKey: key) {
                        dict[key.stringValue] = value
                    }
                }
                metadata = dict.isEmpty ? nil : dict
            }
            // Fallback to decoding as Data (for backward compatibility)
            else if let metadataData = try? container.decode(Data.self, forKey: .metadata),
                    let metadataDict = try? JSONSerialization.jsonObject(with: metadataData) as? [String: Any] {
                metadata = metadataDict
            } else {
                metadata = nil
            }
        } else {
            metadata = nil
        }
    }
    
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        
        try container.encode(id, forKey: .id)
        try container.encode(conversationId, forKey: .conversationId)
        try container.encode(senderId, forKey: .senderId)
        try container.encode(type, forKey: .type)
        try container.encodeIfPresent(content, forKey: .content)
        try container.encodeIfPresent(mediaUrl, forKey: .mediaUrl)
        try container.encodeIfPresent(readBy, forKey: .readBy)
        try container.encodeIfPresent(deliveredTo, forKey: .deliveredTo)
        try container.encodeIfPresent(editedAt, forKey: .editedAt)
        try container.encodeIfPresent(deletedAt, forKey: .deletedAt)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encodeIfPresent(senderDetails, forKey: .senderDetails)
        
        // Encode metadata as data
        if let metadata = metadata,
           let metadataData = try? JSONSerialization.data(withJSONObject: metadata) {
            try container.encode(metadataData, forKey: .metadata)
        }
    }
    
    // Computed properties
    var isCurrentUserMessage: Bool {
        return senderId == AuthService.shared.getUserId()
    }
    
    var isRead: Bool {
        guard let currentUserId = AuthService.shared.getUserId() else { return false }
        return (readBy ?? []).contains(currentUserId) || isCurrentUserMessage
    }
    
    var isEdited: Bool {
        return editedAt != nil
    }
    
    var isDeleted: Bool {
        return deletedAt != nil
    }

    // MARK: Postcards (Widgets tab)
    // A postcard rides the existing `image` type so older builds still show
    // it as a photo; `metadata.kind` marks it for the richer bubble.
    var isPostcard: Bool {
        type == .image && (metadata?["kind"] as? String) == "postcard"
    }

    var postcardPlaceName: String? {
        metadata?["placeName"] as? String
    }

    // MARK: Drinks (Make Me a Drink widget)
    // Same trick as the postcard: an image message (the recipe card), marked
    // by `metadata.kind`. Private between two people; never a feed post.
    var isDrink: Bool {
        type == .image && (metadata?["kind"] as? String) == "drink"
    }
    var drinkId: String? { isDrink ? metadata?["drinkId"] as? String : nil }
    var drinkName: String? { metadata?["drinkName"] as? String }
    /// FavCircles' bonus to the recipient ("1"), when one was paid.
    var drinkFavCoins: String? { metadata?["favCoins"] as? String }

    // MARK: Coach Mane (Motivation widget)
    // A friend sent one of the coach's lines: an image message (the card),
    // `content` = "📣 Coach Mane says: …". Tapping opens your own Motivation
    // widget on that line.
    var isMotivation: Bool {
        type == .image && (metadata?["kind"] as? String) == "motivation"
    }
    var motivationLineId: String? { isMotivation ? metadata?["lineId"] as? String : nil }

    // MARK: Photos and videos sent from the phone (2026-12-08)
    // An image message with `metadata.kind` "photo" or "video". `mediaUrl`
    // is the full photo (a video's poster); the bubble loads `thumbUrl`, the
    // full file only on tap.
    var isChatVideo: Bool { type == .image && (metadata?["kind"] as? String) == "video" }
    var isChatPhoto: Bool { type == .image && (metadata?["kind"] as? String) == "photo" }
    var chatVideoURL: String? { isChatVideo && !isDeleted ? metadata?["videoUrl"] as? String : nil }
    var chatVideoSeconds: Double? {
        guard isChatVideo else { return nil }
        if let n = metadata?["durationSec"] as? Double { return n }
        if let n = metadata?["durationSec"] as? Int { return Double(n) }
        return nil
    }

    /// The photo/postcard to show in the bubble, when the message has one.
    /// A deleted photo shows nothing.
    var displayImageURL: String? {
        guard type == .image, !isDeleted, let mediaUrl, !mediaUrl.isEmpty else { return nil }
        return mediaUrl
    }

    /// What the bubble loads: the small thumbnail when there is one
    var bubbleImageURL: String? {
        guard let full = displayImageURL else { return nil }
        if let thumb = metadata?["thumbUrl"] as? String, !thumb.isEmpty { return thumb }
        return full
    }
    
    var displayContent: String {
        if isDeleted {
            return "[Message deleted]"
        }
        
        switch type {
        case .text:
            return content ?? ""
        case .image:
            if isPostcard {
                if let place = postcardPlaceName, !place.isEmpty { return "📮 Postcard from \(place)" }
                return "📮 Postcard"
            }
            return "📷 Photo"
        case .location:
            return "📌 Location"
        case .circleShare:
            return content.flatMap { $0.isEmpty ? nil : $0 } ?? "⭕️ Shared a circle"
        case .placeShare:
            return content.flatMap { $0.isEmpty ? nil : $0 } ?? "📍 Shared a place"
        case .connectionRequest:
            return "🤝 Connection request"
        case .checkIn:
            return content ?? "📍 Checked in"
        }
    }
    
    /// When it was sent (the server's ISO string, with or without fractions)
    var createdDate: Date? {
        Message.isoFractional.date(from: createdAt) ?? Message.isoPlain.date(from: createdAt)
    }
    private static let isoFractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let isoPlain = ISO8601DateFormatter()

    var formattedTime: String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        
        if let date = formatter.date(from: createdAt) {
            return DateFormatter.messageTime(from: date)
        }
        
        return ""
    }
}

// MARK: - Message Type
enum MessageType: String, Codable {
    case text = "text"
    case image = "image"
    case location = "location"
    case circleShare = "circle_share"
    case placeShare = "place_share"
    case connectionRequest = "connection_request"
    case checkIn = "check_in"
}

// MARK: - Date Formatter Extension
extension DateFormatter {
    static func messageTime(from date: Date) -> String {
        let calendar = Calendar.current
        let now = Date()
        
        if calendar.isDateInToday(date) {
            let formatter = DateFormatter()
            formatter.dateFormat = "h:mm a"
            return formatter.string(from: date)
        } else if calendar.isDateInYesterday(date) {
            let formatter = DateFormatter()
            formatter.dateFormat = "Yesterday h:mm a"
            return formatter.string(from: date)
        } else if calendar.isDate(date, equalTo: now, toGranularity: .year) {
            let formatter = DateFormatter()
            formatter.dateFormat = "MMM d, h:mm a"
            return formatter.string(from: date)
        } else {
            let formatter = DateFormatter()
            formatter.dateFormat = "MMM d, yyyy h:mm a"
            return formatter.string(from: date)
        }
    }
}

// MARK: - Message Request Models
struct SendMessageRequest: Encodable {
    let type: MessageType
    let content: String?
    let mediaUrl: String?
    let metadata: [String: Any]?
    
    enum CodingKeys: String, CodingKey {
        case type
        case content
        case mediaUrl
        case metadata
    }
    
    init(type: MessageType, content: String? = nil, mediaUrl: String? = nil, metadata: [String: Any]? = nil) {
        self.type = type
        self.content = content
        self.mediaUrl = mediaUrl
        self.metadata = metadata
    }
    
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        
        try container.encode(type, forKey: .type)
        try container.encodeIfPresent(content, forKey: .content)
        try container.encodeIfPresent(mediaUrl, forKey: .mediaUrl)
        
        if let metadata = metadata {
            let metadataData = try JSONSerialization.data(withJSONObject: metadata)
            try container.encode(metadataData, forKey: .metadata)
        }
    }
}