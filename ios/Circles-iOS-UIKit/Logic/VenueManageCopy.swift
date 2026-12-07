import Foundation

/// Plain-language copy for the store-owner page: what each group is for (the
/// section header and the explanation behind its ⓘ), and the headline tiles.
enum VenueManageCopy {

    struct Header: Equatable {
        let title: String
        let explanation: String
    }

    static func header(_ section: VenueManageLayout.Section, isVirtual: Bool = false) -> Header {
        switch section {
        case .ordersNow:
            return Header(
                title: "Right now",
                explanation: "Orders customers placed from your menu — accept each one with a ready time, mark it ready, then picked up; customers pay at the counter — and the parties in your waitlist, who get a notification when you tap Notify.")
        case .glance:
            return Header(
                title: "At a glance",
                explanation: "Your store's headline numbers. Tap Stats for monthly trends. With FavCircles Business, Insights shows who's new and who came back, your busiest hours, your FavCircles score and the reviews waiting for a reply — plus who saved your place, who follows it, and every visit and redemption.")
        case .placePage:
            return Header(
                title: "Your place page",
                explanation: isVirtual
                    ? "What customers see when they open your store: your photos (FavCircles Business) and the buttons that make money \u{2014} Menu, Reserve, Order, Catering, Book (free)."
                    : "What customers see when they open your place: your details, hours and photos, and the buttons that make money \u{2014} Menu, Reserve, Order, Catering, Book. All free.")
        case .menuOrdering:
            return Header(
                title: "Menu & ordering",
                explanation: isVirtual
                    ? "Your menu, featured items, and online ordering from it. Comes with FavCircles Business."
                    : "Scan your menu once and every item goes on your page, where customers can search it. Pick a few featured items with a picture and a price. Turn on online ordering and customers order ahead from that menu and pay at pickup \u{2014} in the app, or on your store's own website (your-store.favcircles.com), which also shows your photos, hours, what's on and your waitlist. Comes with FavCircles Business. Pouring beer? Your tap list is free.")
        case .loyalty:
            return Header(
                title: "Rewards",
                explanation: isVirtual
                    ? "Customers earn points with your loyalty codes and spend them on your offers. Pack a code into every order; they redeem it in the app and follow your store."
                    : "Customers earn points each time they scan your register card (once a day), and spend them on the offers you add here. Rewards used shows every redemption and whether staff gave it.")
        case .customers:
            return Header(
                title: "Customers",
                explanation: "Who earns rewards here, who saved your place, who follows it, and the private notes customers sent only to you. Comes with FavCircles Business.")
        case .announcements:
            return Header(
                title: "Announcements",
                explanation: "Short updates shown on your place's page and in your followers' feeds — deals, happy hours, events. Followers who turn on alerts for your store also get a notification when you post something new (at most one a day). Expired announcements hide automatically.")
        case .codes:
            return Header(
                title: "Codes & stickers",
                explanation: isVirtual
                    ? "Single-use loyalty codes to pack into orders and hand out at events."
                    : "The register card sits at the counter: customers scan it after buying something to earn points. The window sticker and NFC stickers (tables, coasters) save your place in FavCircles. Loyalty codes are single-use, for delivery orders and event handouts.")
        case .team:
            return Header(
                title: "Owner & team",
                explanation: "How FavCircles reaches you about this store, who helps you run it, and your plan. Monthly reports and printable QR codes go to the contact email.")
        case .more:
            return Header(
                title: "Help & more",
                explanation: "The store owner video guide, your brand's storefront on your profile, and claiming another location.")
        }
    }

    static func footer(_ section: VenueManageLayout.Section, isVirtual: Bool = false) -> String? {
        switch section {
        case .placePage:
            return isVirtual ? nil : "Everything here is free for every store."
        case .announcements:
            return "New posts alert followers who turned on your store's bell, at most once a day."
        case .codes:
            return isVirtual
                ? nil
                : "The email has both printable codes. Making a new register card turns the printed one off immediately \u{2014} only do it if the card leaked or was lost."
        default:
            return nil
        }
    }

    /// The four numbers an owner checks first. Counters the payload omits read 0.
    static func statTiles(_ stats: AdminVenueStats) -> [VenueAdminCopy.StatTile] {
        [
            .init(title: "Visits", value: stats.visits ?? 0, caption: "Register-card check-ins", monthNote: nil),
            .init(title: "Redeemed", value: stats.redemptions ?? 0, caption: "Offers cashed in", monthNote: nil),
            .init(title: "Saves", value: stats.saves ?? 0, caption: "Saved your place", monthNote: nil),
            .init(title: "Followers", value: stats.followers ?? 0, caption: "Get your updates", monthNote: nil)
        ]
    }

    static func managersLine(_ count: Int) -> String {
        switch count {
        case 0: return "Invite someone to run this store with you"
        case 1: return "1 manager helps run this store"
        default: return "\(count) managers help run this store"
        }
    }

    static func planLine(premium: Bool?) -> (title: String, detail: String) {
        switch premium {
        case true?:
            return ("FavCircles Business", "Active for this store · Manage in the App Store")
        case false?:
            return ("Free plan", "See what Business unlocks for this store")
        case nil:
            return ("Plan", "Checking…")
        }
    }
}
