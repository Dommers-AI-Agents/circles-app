import Foundation

/// Words and choices for Manage Store → Your store widget (2026-11-30). Pure,
/// tested: what the access line says, the color and icon choices, the
/// widget's web address, and which shop links are acceptable.
enum StoreWidgetEditorCopy {
    struct Choice: Equatable {
        let title: String
        let value: String
    }

    static let colors: [Choice] = [
        Choice(title: "Blue", value: "#1F6FEB"),
        Choice(title: "Red", value: "#D7263D"),
        Choice(title: "Orange", value: "#F46036"),
        Choice(title: "Green", value: "#2E9E5B"),
        Choice(title: "Purple", value: "#7B2CBF"),
        Choice(title: "Black", value: "#1B1B1E")
    ]

    static let icons: [Choice] = [
        Choice(title: "Storefront", value: "storefront.fill"),
        Choice(title: "Bag", value: "bag.fill"),
        Choice(title: "Wrench", value: "wrench.and.screwdriver.fill"),
        Choice(title: "Off-road", value: "car.side.fill"),
        Choice(title: "Coffee", value: "cup.and.saucer.fill"),
        Choice(title: "Food", value: "fork.knife"),
        Choice(title: "Scissors", value: "scissors"),
        Choice(title: "Star", value: "star.fill")
    ]

    static func title(forColor hex: String?) -> String {
        colors.first { $0.value.caseInsensitiveCompare(hex ?? "") == .orderedSame }?.title ?? "Blue"
    }

    static func title(forIcon symbol: String?) -> String {
        icons.first { $0.value == symbol }?.title ?? "Storefront"
    }

    static func installURL(slug: String) -> URL? {
        URL(string: "https://api.favcircles.com/app/widget/store-\(slug)")
    }

    /// The slug rule the server enforces: lowercase letters, digits, dashes.
    static func normalizedSlug(_ text: String) -> String? {
        let slug = text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: " ", with: "-")
        return slug.range(of: "^[a-z0-9][a-z0-9-]{1,29}$", options: .regularExpression) == nil ? nil : slug
    }

    /// A shop link needs a title and a web address; "knightatv.com" gets https.
    static func shopLink(title: String?, url: String?) -> StoreWidgetOwnerSettings.ShopLink? {
        let name = (title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var address = (url ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 30, !address.isEmpty else { return nil }
        if !address.lowercased().hasPrefix("http") { address = "https://" + address }
        guard let parsed = URL(string: address), parsed.scheme == "https", parsed.host?.contains(".") == true else { return nil }
        return .init(title: name, url: address)
    }

    /// "Free until Mar 1", "Included with Business", or why it's locked.
    static func accessLine(_ access: StoreWidgetOwnerSettings.Access?, now: Date = Date()) -> String {
        guard let access else { return "Free for 3 months, points and rewards included. Then part of FavCircles Business." }
        if access.reason == "business" { return "Included with FavCircles Business" }
        if access.allowed, let until = access.freeUntil.flatMap(parseDate) {
            let formatter = DateFormatter()
            formatter.dateFormat = "MMM d"
            return until > now
                ? "Free until \(formatter.string(from: until)), points and rewards included. Then part of FavCircles Business."
                : "Included with FavCircles Business"
        }
        if access.allowed { return "Free for 3 months, points and rewards included. Then part of FavCircles Business." }
        return "Your free 3 months are over. Customers still see your widget; upgrade to Business to change it."
    }

    /// The store admin page's line under the Store widget switch.
    static func adminLine(_ widget: AdminVenueStoreWidget?, now: Date = Date()) -> String {
        guard let widget else {
            return "Turn on to give this store its own widget. Its first 3 months are free and include points, offers and rewards."
        }
        let address = "store-\(widget.slug)"
        guard widget.enabled else { return "Off (\(address)). Customers who added it keep it; no one new can." }
        if widget.loyaltyLive == true, let until = widget.freeUntil.flatMap(parseDate), until > now {
            let formatter = DateFormatter()
            formatter.dateFormat = "MMM d"
            return "On (\(address)). Free with loyalty until \(formatter.string(from: until)). Tap to edit."
        }
        return "On (\(address)). Free months are over: loyalty needs Business. Tap to edit."
    }

    static func membersLine(_ count: Int?) -> String {
        switch count ?? 0 {
        case 0: return "No customers have added it yet"
        case 1: return "1 customer added it"
        default: return "\(count ?? 0) customers added it"
        }
    }

    private static func parseDate(_ text: String) -> Date? {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return iso.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
}
