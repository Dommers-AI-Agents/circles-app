import Foundation

/// The link a reel's Share button sends (Wes, 2026-12-15: "share the video and
/// bring the user back to circles to watch it"): a FavCircles page, never a
/// YouTube or file link. With the app, the Universal Link opens Reels for You
/// on the clip (AASA /app/*); without it, the page plays the clip in YouTube's
/// player with who shared it. Friends' Moments keep their own video link.
/// Pure.
enum ReelShareLink {
    /// Shared reels carry their own address (Wes, 2026-12-17: "can we have the
    /// url show reels.favcircles.com instead of api"). Same page, same paths.
    static let base = "https://\(ShareAddress.Kind.reels.host)"

    /// nil for an id that isn't a YouTube video id
    static func url(videoId: String, fromUserId: String?) -> URL? {
        guard videoId.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { return nil }
        var components = URLComponents(string: "\(base)/app/reel/\(videoId)")
        if let from = fromUserId, !from.isEmpty,
           from.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil {
            components?.queryItems = [URLQueryItem(name: "from", value: from)]
        }
        return components?.url
    }

    /// The share card's title: the clip's own, or a plain fallback
    static func title(for clipTitle: String?) -> String {
        let trimmed = (clipTitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "A reel on FavCircles" : trimmed
    }
}
