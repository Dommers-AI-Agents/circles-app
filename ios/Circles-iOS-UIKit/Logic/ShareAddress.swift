import Foundation

/// The address a shared link carries, by what is being shared (Wes,
/// 2026-12-17: "i want the subdomain when sharing to be more specific to what
/// is being shared because api is a large term while order and reels etc are
/// more understandable to a layman receiving a share").
///
/// Same pages, same paths; only the host changes, and only on the way out of
/// a share sheet. Every link still also works on `api.favcircles.com`, so
/// links already sent, and links an older build sends, open as before.
///
/// NOT moved, on purpose:
/// - `/connect/…`: an App Clip opens on that exact address (friend invites,
///   friend coins); Apple ties a clip to its URL.
/// - `/s/…` and `/q/…`: printed on stickers, cards and coasters in stores.
/// - a store's ordering page: already `order.favcircles.com`.
/// Pure.
enum ShareAddress {
    static let apiHost = "api.favcircles.com"

    enum Kind: String, CaseIterable {
        case places, circles, friends, moments, reels, widgets
        var host: String { "\(rawValue).favcircles.com" }
    }

    /// Every host a share can carry (the app claims each as a link domain).
    static let hosts: [String] = Kind.allCases.map(\.host)

    /// What a path shares, or nil for a link that keeps its address.
    static func kind(forPath path: String) -> Kind? {
        let parts = path.split(separator: "/").map(String.init)
        guard let first = parts.first else { return nil }
        switch first {
        case "place": return .places
        case "circle": return .circles
        case "user": return .friends
        case "video": return .moments
        case "share": return parts.count > 1 && parts[1] == "video" ? .moments : nil
        case "app":
            guard parts.count > 1 else { return nil }
            switch parts[1] {
            case "reel": return .reels
            case "circle", "map": return .circles
            case "video": return .moments
            case "widget", "quote", "event", "club", "run", "workout", "tab": return .widgets
            default: return nil
            }
        default: return nil
        }
    }

    /// The same link on its own address. Anything that isn't one of our api
    /// links, or has no address of its own, comes back unchanged.
    static func branded(_ url: URL) -> URL {
        guard url.scheme == "https", url.host?.lowercased() == apiHost,
              let kind = kind(forPath: url.path),
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        components.host = kind.host
        return components.url ?? url
    }
}
