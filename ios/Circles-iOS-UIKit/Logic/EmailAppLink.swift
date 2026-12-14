import Foundation

/// A tracked link in one of our emails that's meant for the app (Wes,
/// 2026-12-14: "Why didn't this link take me to the app?"). Every email link
/// goes through our click counter; links to the app's own pages use
/// `https://api.favcircles.com/e/a?…&u=<target, base64url>`, which the app
/// claims (AASA), while links out keep `/e/c`. The app opens the target
/// itself and pings the counter with `app=1`, so the click still counts.
/// Pure, tested; DeepLinkCoordinator acts on it.
enum EmailAppLink {
    struct Unwrapped: Equatable {
        /// Where the email meant to go
        let target: URL
        /// The counter, told the click happened (answers 204, no redirect)
        let ping: URL
    }

    static func unwrap(_ url: URL) -> Unwrapped? {
        guard let host = url.host, DeepLinkRouter.universalLinkHosts.contains(host),
              url.path == "/e/a",
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let encoded = components.queryItems?.first(where: { $0.name == "u" })?.value,
              let target = decode(encoded),
              let scheme = target.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return nil }
        var items = components.queryItems ?? []
        items.removeAll { $0.name == "app" }
        items.append(URLQueryItem(name: "app", value: "1"))
        components.queryItems = items
        guard let ping = components.url else { return nil }
        return Unwrapped(target: target, ping: ping)
    }

    /// base64url (no padding) → URL
    static func decode(_ value: String) -> URL? {
        var b64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64), let string = String(data: data, encoding: .utf8) else { return nil }
        return URL(string: string)
    }
}
