import CoreGraphics
import Foundation

/// Photos and videos in chat (Wes, 2026-12-08): free accounts send 15 photos
/// a month and no videos; Premium more of both, videos up to 15 seconds.
/// The server owns the numbers (`ChatMediaAllowance`); this is the pure part
/// the chat screen asks: what the + menu offers, what it says, how big a
/// photo is sent. No UIKit.
struct ChatMediaAllowance: Codable, Equatable {
    struct Box: Codable, Equatable {
        let used: Int
        let limit: Int
        let left: Int
    }
    struct Premium: Codable, Equatable {
        let photos: Int
        let videos: Int
    }
    let isPremium: Bool
    let photos: Box
    let videos: Box
    let videoMaxSeconds: Double
    let premium: Premium?
    /// The server's kill switch
    let enabled: Bool?
}

enum ChatMediaPlan {

    /// Longest side of a sent photo, and of its bubble thumbnail
    static let photoMaxSide: CGFloat = 1600
    static let thumbMaxSide: CGFloat = 480
    static let photoQuality: CGFloat = 0.75
    static let thumbQuality: CGFloat = 0.6

    /// What the + menu does for each kind
    enum Gate: Equatable {
        case allowed
        /// Free accounts: videos are Premium
        case premiumRequired
        /// Used up this month
        case usedUp
        /// Paused server-side, or the allowance couldn't be read
        case unavailable
    }

    static func photoGate(_ allowance: ChatMediaAllowance?) -> Gate {
        guard let allowance, allowance.enabled != false else { return .unavailable }
        if allowance.photos.left > 0 { return .allowed }
        return allowance.isPremium ? .usedUp : .premiumRequired
    }

    static func videoGate(_ allowance: ChatMediaAllowance?) -> Gate {
        guard let allowance, allowance.enabled != false else { return .unavailable }
        if allowance.videos.limit <= 0 { return .premiumRequired }
        return allowance.videos.left > 0 ? .allowed : .usedUp
    }

    /// The line over the + menu, e.g. "12 of 15 photos left this month"
    static func allowanceLine(_ allowance: ChatMediaAllowance?) -> String? {
        guard let allowance, allowance.enabled != false else { return nil }
        let photos = "\(allowance.photos.left) of \(allowance.photos.limit) photos"
        guard allowance.videos.limit > 0 else { return "\(photos) left this month" }
        return "\(photos), \(allowance.videos.left) of \(allowance.videos.limit) videos left this month"
    }

    /// The size a photo is sent at: fits `maxSide`, never enlarged
    static func fittedSize(_ size: CGSize, maxSide: CGFloat) -> CGSize {
        guard size.width > 0, size.height > 0 else { return .zero }
        let scale = min(1, maxSide / max(size.width, size.height))
        return CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
    }

    /// "0:14" for a video bubble
    static func durationText(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded()))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}
