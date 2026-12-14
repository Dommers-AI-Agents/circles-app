import Foundation

/// The store owner tour (Wes, 2026-12-12): after a store setup code (QR or
/// NFC) makes a store theirs, the app welcomes the owner by name and walks
/// them through FavCircles from a store owner's side, chapter by chapter. An
/// outline lists the chapters; each one opens Manage Store and points at the
/// real rows, then comes back to the outline with that chapter ticked and the
/// next one ready. The last chapter is the owner as a customer (Home), since a
/// store owner is a FavCircles user too. Pure: the words and the order, tested.
/// The App Clip previews the same titles (backend services/storeOwnerIntro APP_TOUR).
enum StoreOwnerChapter: String, CaseIterable, Codable, Equatable {
    case storePage, website, rewards, codes, reach, menu, insights, business, customerSide

    var title: String {
        switch self {
        case .storePage: return "Your store page"
        case .website: return "Your website"
        case .rewards: return "Points & rewards"
        case .codes: return "Your QR codes & NFC"
        case .reach: return "Reach your customers"
        case .menu: return "Menu & ordering"
        case .insights: return "Know your regulars"
        case .business: return "Turn on Business"
        case .customerSide: return "FavCircles for you, too"
        }
    }

    /// One line under the title on the outline
    var summary: String {
        switch self {
        case .storePage: return "What customers see, and how to keep it right"
        case .website: return "Your own site, filled from what you keep here"
        case .rewards: return "Points for visits and saves, and your first reward"
        case .codes: return "The window sticker, register card and tap stickers"
        case .reach: return "Announcements, coupons and bring-a-friend"
        case .menu: return "Your menu, order ahead and the waitlist"
        case .insights: return "Who's new, who came back, what they tell you"
        case .business: return "Everything in this tour, switched on for your store"
        case .customerSide: return "Your own map, your friends, and how to switch"
        }
    }

    var symbol: String {
        switch self {
        case .storePage: return "storefront.fill"
        case .website: return "globe"
        case .rewards: return "gift.fill"
        case .codes: return "qrcode"
        case .reach: return "megaphone.fill"
        case .menu: return "menucard.fill"
        case .insights: return "chart.bar.fill"
        case .business: return "sparkles"
        case .customerSide: return "person.crop.circle.fill"
        }
    }

    /// Runs on Manage Store (every chapter but the customer side, which is Home)
    var runsOnManageStore: Bool { self != .customerSide }
}

/// What an owner said matters most in the App Clip (Wes, 2026-12-12); the
/// outline marks the steps that serve it. Raw values = the server's ids
/// (backend services/storeOwnerGoals).
enum StoreOwnerGoal: String, CaseIterable {
    case topCustomers, newCustomers, keepCustomers, wordOfMouth

    var title: String {
        switch self {
        case .topCustomers: return "Know my top customers"
        case .newCustomers: return "Bring in new customers"
        case .keepCustomers: return "Keep the customers I have"
        case .wordOfMouth: return "Regulars & word of mouth"
        }
    }

    /// The steps that serve it
    var chapters: [StoreOwnerChapter] {
        switch self {
        case .topCustomers: return [.insights, .rewards]
        case .newCustomers: return [.codes, .website, .reach]
        case .keepCustomers: return [.rewards, .reach]
        case .wordOfMouth: return [.codes, .reach]
        }
    }

    /// Known ids only, in the list's order
    static func parse(_ ids: [String]?) -> [StoreOwnerGoal] {
        let wanted = Set(ids ?? [])
        return allCases.filter { wanted.contains($0.rawValue) }
    }
}

/// One bubble of a chapter: the words and the Manage Store row it points at
/// (nil = the screen itself, or a Home stop the runner places)
struct StoreOwnerTourStop: Equatable {
    let title: String
    let message: String
    let row: VenueManageLayout.Row?
}

enum StoreOwnerTourCopy {

    /// A chapter's bubbles. Stops whose row this store doesn't show (an
    /// online-only store has no window sticker) drop out; a chapter never
    /// comes back empty (its first stop then points at the screen itself).
    static func stops(_ chapter: StoreOwnerChapter, storeName: String,
                      rowsShown: [VenueManageLayout.Row]? = nil) -> [StoreOwnerTourStop] {
        let name = storeName.isEmpty ? "your store" : storeName
        let all: [StoreOwnerTourStop]
        switch chapter {
        case .storePage:
            all = [
                .init(title: "Your store page", message: "This is what customers see when they find \(name): photos, hours, what people say. Tap here any time to see it as they do.", row: .viewPage),
                .init(title: "Your details", message: "Name, category, description, phone and website. Fix something here and it changes everywhere \(name) shows up.", row: .details),
                .init(title: "Hours", message: "Keep your hours right and customers see \"Open now\" on your page and your website.", row: .hours),
                .init(title: "Photos", message: "Choose your cover photo and the order of the rest. The cover leads your page, your website and what people see when they scan your code.", row: .photos)
            ]
        case .website:
            all = [
                .init(title: "Your own website", message: "\(name) has its own website, built from everything you keep here: photos, hours, menu, news and rewards. Change something here and the site changes too.", row: .orderPage),
                .init(title: "Make it yours", message: "Choose the headline, what shows first and what to hide. Put the link on your Google listing and in your Instagram bio.", row: .orderPage)
            ]
        case .rewards:
            all = [
                .init(title: "Points per visit", message: "Choose what a purchase earns. Customers see their points in the app and on their Apple Wallet card.", row: .earnRate),
                .init(title: "Points for saving \(name)", message: "Give a little something when a customer saves your store. Every save puts \(name) on their map and their friends' maps.", row: .savePoints),
                .init(title: "Your first reward", message: "Add what points buy: a free coffee at 100 points, 10% off a visit. Change it any time.", row: .addOffer),
                .init(title: "Bring them back", message: "Automatic nudges: a we-miss-you, a birthday treat, an almost-there. Set them once.", row: .automations)
            ]
        case .codes:
            all = [
                .init(title: "Window sticker", message: "Customers scan it to save \(name), no app needed. Put it on the door, the window or a table.", row: .showWindowSticker),
                .init(title: "Register card", message: "Keep this by the register. After they pay, a customer scans it to earn points.", row: .showRegisterCard),
                .init(title: "Tap stickers (NFC)", message: "Write your window link onto a sticker. A phone just taps it, no camera.", row: .nfcStickers),
                .init(title: "What they see", message: "The welcome a customer gets when they scan: your words, your photo, what they get for staying connected.", row: .clipWelcome)
            ]
        case .reach:
            all = [
                .init(title: "Announcements", message: "News, specials and events go to the phones of everyone who saved or follows \(name). More than a mailing list.", row: .addAnnouncement),
                .init(title: "Coupons & flyers", message: "Print a coupon with a code that claims it in the app, so you know which flyer worked.", row: .coupons),
                .init(title: "Bring a friend", message: "When a customer's friend makes a first purchase, both earn the points you set.", row: .referrals)
            ]
        case .menu:
            all = [
                .init(title: "Your menu", message: "Take a photo of your printed menu, or upload the PDF. It becomes a menu on your page and your website.", row: .fullMenu),
                .init(title: "Order ahead", message: "Customers order from your menu and pay at pickup. No fees, no cut.", row: .onlineOrdering),
                .init(title: "Waitlist", message: "Customers join the line from your window sticker or your page, and get a notification when it's their turn.", row: .waitlist)
            ]
        case .insights:
            all = [
                .init(title: "At a glance", message: "Saves, followers and visits for \(name), always up to date.", row: .statTiles),
                .init(title: "Insights", message: "Who's new, who came back, your busiest hours, your FavCircles score beside your Google rating.", row: .insights),
                .init(title: "Your customers", message: "Everyone who earns with you: purchases, rewards and their last visit.", row: .customers),
                .init(title: "Private feedback", message: "Stars and notes customers send only to your team, so you can fix it before it's a review.", row: .feedback)
            ]
        case .business:
            all = [
                .init(title: "Turn it all on", message: "Points and rewards, announcements, your menu and order ahead, the waitlist and your insights are FavCircles Business. Turn it on for \(name) here, any time.", row: .plan),
                .init(title: "Your page stays free", message: "Your store page, its photos and details, your website and your window sticker are yours either way.", row: .plan)
            ]
        case .customerSide:
            all = [
                .init(title: "You're a customer too", message: "FavCircles is yours as well: save the places you love, see your friends' maps, earn at other stores.", row: nil),
                .init(title: "Switching sides", message: "Home is your own map and your people. \(name) lives on your Me tab: tap your store icon at the top to manage it.", row: nil)
            ]
        }
        guard let rowsShown else { return all }
        let shown = all.filter { stop in stop.row.map { rowsShown.contains($0) } ?? true }
        if shown.isEmpty, let first = all.first { return [StoreOwnerTourStop(title: first.title, message: first.message, row: nil)] }
        return shown
    }

    /// The buttons on a chapter's last bubble: back to the outline, and the
    /// website chapter also opens the site (a sheet over the tour), the
    /// Business chapter the plan screen
    static func finish(_ chapter: StoreOwnerChapter, hasWebsite: Bool, businessOn: Bool = false) -> ScreenGuideCopy.Finish {
        let next: String?
        switch chapter {
        case .website: next = hasWebsite ? "See your website" : nil
        case .business: next = businessOn ? nil : "Turn on Business"
        default: next = nil
        }
        return ScreenGuideCopy.Finish(title: nil, message: nil, next: next, back: "Done: next step")
    }

    // MARK: Outline words

    /// The welcome at the top of the outline. `firstVisit`: they just got here.
    static func welcome(ownerFirstName: String?, storeName: String, firstVisit: Bool) -> (title: String, message: String) {
        let trimmed = ownerFirstName?.trimmingCharacters(in: .whitespaces) ?? ""
        let name: String? = trimmed.isEmpty ? nil : trimmed
        if firstVisit {
            return (name.map { "Welcome to FavCircles, \($0)" } ?? "Welcome to FavCircles",
                    "\(storeName) is yours. Here's everything it can do, one short step at a time. Each step shows you the real screen, then brings you back here.")
        }
        return (name.map { "Welcome back, \($0)" } ?? "Your owner tour",
                "Pick up where you left off, or open any step again.")
    }

    /// The line over the chapters: how far along they are
    static func progressLine(done: Int, total: Int) -> String {
        if done == 0 { return "\(total) short steps" }
        if done >= total { return "All \(total) done" }
        return "\(done) of \(total) done"
    }

    /// After a chapter, back on the outline
    static func afterChapter(_ finished: StoreOwnerChapter, next: StoreOwnerChapter?) -> String {
        guard let next else { return "That's the tour. \(finished.title) is done." }
        return "\(finished.title): done. Next up: \(next.title)."
    }

    /// Where the tour lives, said on the outline and when they finish
    static let whereToFindIt = "Find this tour any time: Manage Store → Owner tour."

    static let finishedTitle = "You're all set"
    static func finishedMessage(storeName: String) -> String {
        "\(storeName) is ready for customers. \(whereToFindIt)"
    }

    /// The line on a chapter that serves what they picked: "★ For: Know my top customers"
    static func goalLine(_ chapter: StoreOwnerChapter, goals: [StoreOwnerGoal]) -> String? {
        let serving = goals.filter { $0.chapters.contains(chapter) }
        guard !serving.isEmpty else { return nil }
        return "★ For: " + serving.map(\.title).joined(separator: " · ")
    }

    /// The Manage Store row's detail
    static func rowDetail(done: Int, total: Int) -> String {
        done == 0 ? "A step-by-step look at everything here" : progressLine(done: done, total: total)
    }
}

/// How far one owner got with one store's tour. Kept on the phone and on the
/// account (a reinstall or a new phone picks it up).
struct StoreOwnerTourProgress: Codable, Equatable {
    var venueId: String
    var storeName: String
    var ownerFirstName: String?
    var done: [StoreOwnerChapter] = []
    var welcomed = false
    /// What they said matters most (StoreOwnerGoal ids), from the App Clip
    var goals: [String]? = nil

    enum Status: Equatable { case done, next, later }

    var next: StoreOwnerChapter? { StoreOwnerChapter.allCases.first { !done.contains($0) } }
    var isComplete: Bool { next == nil }
    var doneCount: Int { StoreOwnerChapter.allCases.filter { done.contains($0) }.count }

    func status(of chapter: StoreOwnerChapter) -> Status {
        if done.contains(chapter) { return .done }
        return chapter == next ? .next : .later
    }

    mutating func markDone(_ chapter: StoreOwnerChapter) {
        guard !done.contains(chapter) else { return }
        done.append(chapter)
    }

    /// Two copies (the phone's, the account's): every chapter either one finished
    func merged(with other: StoreOwnerTourProgress?) -> StoreOwnerTourProgress {
        guard let other, other.venueId == venueId else { return self }
        var out = self
        other.done.forEach { out.markDone($0) }
        out.welcomed = welcomed || other.welcomed
        out.ownerFirstName = ownerFirstName ?? other.ownerFirstName
        if (out.goals ?? []).isEmpty { out.goals = other.goals }
        return out
    }
}
