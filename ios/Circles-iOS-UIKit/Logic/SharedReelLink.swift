import Foundation

/// Is a shared link a reel FavCircles can put in your network's Reels?
/// (Wes, 2026-12-19: Instagram reels, TikTok videos, YouTube Shorts.) The
/// server decides for real (sharedReelService.parseReelUrl); this only picks
/// the share sheet's card. Compiled into the app AND Circles-Share — keep it
/// Foundation-only. Pure (tested).
enum SharedReelLink {
    enum Platform: String { case instagram, tiktok, youtube }

    /// The reel link inside a shared URL or text, or nil.
    static func reelURL(in text: String?) -> (url: String, platform: Platform)? {
        guard let text, let range = text.range(of: #"https?://[^\s"'<>]+"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
        let candidate = String(text[range])
        guard let url = URL(string: candidate), let platform = platform(of: url) else { return nil }
        return (candidate, platform)
    }

    static func platform(of url: URL) -> Platform? {
        guard let rawHost = url.host?.lowercased() else { return nil }
        let host = rawHost.hasPrefix("www.") ? String(rawHost.dropFirst(4)) : rawHost.hasPrefix("m.") ? String(rawHost.dropFirst(2)) : rawHost
        let path = url.path
        switch host {
        case "instagram.com":
            return path.range(of: #"^/([A-Za-z0-9._]+/)?(reels?|p|tv)/[A-Za-z0-9_-]{5,40}"#, options: .regularExpression) != nil ? .instagram : nil
        case "tiktok.com":
            return path.range(of: #"/video/\d{8,25}"#, options: .regularExpression) != nil || path.hasPrefix("/t/") ? .tiktok : nil
        case "vm.tiktok.com", "vt.tiktok.com":
            return path.count > 1 ? .tiktok : nil
        case "youtube.com":
            return path.range(of: #"^/shorts/[A-Za-z0-9_-]{11}"#, options: .regularExpression) != nil ? .youtube : nil
        default:
            return nil
        }
    }

    /// The audiences the share card offers, in its order (server values):
    /// followers first, the default (Wes, 2026-12-19: "Followers see them by
    /// default but allow user to select").
    static let audiences: [(value: String, title: String, detail: String)] = [
        ("followers", "Followers", "People who follow you"),
        ("myNetwork", "Connections", "Only your connections"),
        ("innerCircle", "Inner Circle", "Only your Inner Circle"),
        ("private", "Only me", "Just you, in your Reels")
    ]
    static let defaultAudience = "followers"

    static func audienceTitle(_ value: String) -> String {
        audiences.first { $0.value == value }?.title ?? "Followers"
    }
}
