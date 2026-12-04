import Foundation

/// The owner's choices about the store's website (Wes, 2026-12-04: "Yes
/// owner controls"), kept apart from the screen: what the form holds, what
/// it sends, and the words beside each choice. The server names the
/// sections; this never invents one.
enum StoreSiteForm {

    static let maxHeadline = 80
    static let maxTagline = 200

    /// Text as it is saved: single spaces, no edges, nil when empty
    static func tidy(_ text: String?) -> String? {
        let words = (text ?? "").split(whereSeparator: { $0.isWhitespace || $0.isNewline })
        let joined = words.joined(separator: " ")
        return joined.isEmpty ? nil : joined
    }

    /// The form's contents as a site: tidy text, hidden sections in the
    /// server's order, and a first section only if it is one that can lead
    static func site(headline: String?, tagline: String?, hidden: Set<String>, first: String?,
                     options: StorefrontSiteOptions?) -> StorefrontSite {
        let known = options?.sections.map(\.key) ?? Array(hidden).sorted()
        let leads = options?.first.map(\.key) ?? []
        return StorefrontSite(headline: tidy(headline), tagline: tidy(tagline),
                              hide: known.filter { hidden.contains($0) },
                              first: first.flatMap { leads.contains($0) ? $0 : nil })
    }

    /// What stops a save, in the owner's words; nil when it can be saved
    static func problem(_ site: StorefrontSite, options: StorefrontSiteOptions?) -> String? {
        let headlineMax = options?.maxHeadline ?? maxHeadline
        let taglineMax = options?.maxTagline ?? maxTagline
        if (site.headline?.count ?? 0) > headlineMax { return "The headline can be up to \(headlineMax) characters." }
        if (site.tagline?.count ?? 0) > taglineMax { return "The tagline can be up to \(taglineMax) characters." }
        return nil
    }

    static func body(_ site: StorefrontSite) -> [String: Any] {
        ["headline": site.headline ?? NSNull(), "tagline": site.tagline ?? NSNull(),
         "hide": site.hide, "first": site.first ?? NSNull()]
    }

    /// The button's words for the section that comes first
    static func firstTitle(_ key: String?, options: StorefrontSiteOptions?) -> String {
        guard let key, let option = options?.first.first(where: { $0.key == key }) else { return "The usual order" }
        return "\(option.label) first"
    }

    /// "wooden-robot.favcircles.com" from either kind of address the server gives
    static func shownAddress(_ url: String) -> String {
        url.replacingOccurrences(of: "https://", with: "")
    }
}
