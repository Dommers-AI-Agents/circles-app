import Foundation

/// How a reel shared from Instagram, TikTok or YouTube plays in FavCircles
/// (Wes, 2026-12-19). Pure (tested).
///
/// - Instagram: its own embed page plays inline, with sound after a tap.
/// - YouTube: the embed player, from a favcircles.com page (YouTube wants an origin).
/// - TikTok: its player always pushes the TikTok app, so the reel is its
///   cover and a button that opens it in TikTok.
enum SharedReelEmbed {
    enum Playback: Equatable {
        /// Load this page in the web view
        case page(URL)
        /// Load this HTML with this base URL
        case html(String, baseURL: URL)
        /// Show the cover; the button opens the original
        case opensApp
    }

    static func playback(platform: String, mediaId: String) -> Playback {
        let id = mediaId.filter { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }
        guard !id.isEmpty, id.count <= 64 else { return .opensApp }
        switch platform {
        case "instagram":
            guard let url = URL(string: "https://www.instagram.com/reel/\(id)/embed/") else { return .opensApp }
            return .page(url)
        case "youtube":
            let src = "https://www.youtube.com/embed/\(id)?playsinline=1&autoplay=1&rel=0&modestbranding=1&origin=https://www.favcircles.com"
            let html = """
            <!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
            <style>html,body{margin:0;height:100%;background:#000}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style></head>
            <body><iframe src="\(src)" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></body></html>
            """
            return .html(html, baseURL: URL(string: "https://www.favcircles.com/")!)
        default:
            return .opensApp
        }
    }

    /// "Watch on TikTok" / "Open in Instagram" / "Watch on YouTube"
    static func openTitle(platform: String) -> String {
        switch platform {
        case "instagram": return "Open in Instagram"
        case "tiktok": return "Watch on TikTok"
        case "youtube": return "Watch on YouTube"
        default: return "Open"
        }
    }

    /// Links the web view may follow itself; anything else (the platform's own
    /// "View on Instagram" and the like) opens outside FavCircles.
    static func staysInside(_ url: URL?, platform: String) -> Bool {
        guard let url else { return true }
        if url.scheme == "about" || url.scheme == "data" { return true }
        guard let host = url.host?.lowercased() else { return false }
        switch platform {
        case "instagram": return host.hasSuffix("instagram.com") && url.path.contains("/embed")
        case "youtube": return host.hasSuffix("youtube.com") && url.path.hasPrefix("/embed/")
                            || host.hasSuffix("youtube-nocookie.com") || host == "www.favcircles.com"
        default: return false
        }
    }
}
