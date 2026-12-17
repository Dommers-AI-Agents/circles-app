import Testing
@testable import Circles_iOS

/// The store owner tour (2026-12-12): its outline, progress, the words, and
/// where its row sits on Manage Store.
struct StoreOwnerTourTests {
    typealias L = VenueManageLayout

    @Test func chaptersInOrderEndingWithTheOwnerAsACustomer() {
        #expect(StoreOwnerChapter.allCases.map(\.title) == [
            "Your store page", "Your website", "Points & rewards", "Your QR codes & NFC",
            "Reach your customers", "Menu & ordering", "Know your regulars", "Turn on Business", "FavCircles for you, too"
        ])
        #expect(StoreOwnerChapter.allCases.last == .customerSide)
        #expect(!StoreOwnerChapter.customerSide.runsOnManageStore)
        #expect(StoreOwnerChapter.allCases.dropLast().allSatisfy { $0.runsOnManageStore })
    }

    @Test func progressMovesToTheNextChapterAndMergesBothCopies() {
        var progress = StoreOwnerTourProgress(venueId: "v1", storeName: "Sal's")
        #expect(progress.next == .storePage)
        #expect(progress.status(of: .storePage) == .next)
        #expect(progress.status(of: .website) == .later)
        progress.markDone(.storePage)
        progress.markDone(.storePage)
        #expect(progress.doneCount == 1)
        #expect(progress.next == .website)
        #expect(progress.status(of: .storePage) == .done)

        // Done out of order: the next is the first one left
        progress.markDone(.codes)
        #expect(progress.next == .website)

        var other = StoreOwnerTourProgress(venueId: "v1", storeName: "Sal's", ownerFirstName: "Maria")
        other.markDone(.website)
        other.welcomed = true
        let merged = progress.merged(with: other)
        #expect(merged.doneCount == 3)
        #expect(merged.welcomed)
        #expect(merged.ownerFirstName == "Maria")
        #expect(merged.next == .rewards)
        // Another store's copy never mixes in
        #expect(progress.merged(with: StoreOwnerTourProgress(venueId: "v2", storeName: "x", done: [.menu])).doneCount == 2)

        StoreOwnerChapter.allCases.forEach { progress.markDone($0) }
        #expect(progress.isComplete)
        #expect(progress.next == nil)
    }

    @Test func stopsPointAtRowsTheStoreShows() {
        let all = StoreOwnerTourCopy.stops(.codes, storeName: "Sal's")
        #expect(all.map(\.row) == [.showWindowSticker, .showRegisterCard, .nfcStickers, .clipWelcome])
        // An online-only store has no window sticker or register card
        let virtualRows = L.sections(L.Facts(isVirtual: true)).flatMap(\.rows)
        let trimmed = StoreOwnerTourCopy.stops(.codes, storeName: "Sal's", rowsShown: virtualRows)
        #expect(!trimmed.isEmpty)
        let pointsAtShownRows = trimmed.allSatisfy { stop in stop.row.map { virtualRows.contains($0) } ?? true }
        #expect(pointsAtShownRows)
        // Every Manage Store chapter has a stop on a real store
        let rows = L.sections(L.Facts()).flatMap(\.rows)
        for chapter in StoreOwnerChapter.allCases where chapter.runsOnManageStore {
            let stops = StoreOwnerTourCopy.stops(chapter, storeName: "Sal's", rowsShown: rows)
            let pointsSomewhere = stops.contains { $0.row != nil }
            #expect(pointsSomewhere, "\(chapter) has nothing to point at")
        }
    }

    @Test func theWordsSpeakToTheOwner() {
        let first = StoreOwnerTourCopy.welcome(ownerFirstName: "Maria", storeName: "Sal's Bakery", firstVisit: true)
        #expect(first.title == "Welcome to FavCircles, Maria")
        #expect(first.message.hasPrefix("Sal's Bakery is yours."))
        #expect(StoreOwnerTourCopy.welcome(ownerFirstName: "  ", storeName: "Sal's", firstVisit: false).title == "Your owner tour")
        #expect(StoreOwnerTourCopy.progressLine(done: 0, total: 8) == "8 short steps")
        #expect(StoreOwnerTourCopy.progressLine(done: 3, total: 8) == "3 of 8 done")
        // The close: the plan screen, unless Business is already on
        #expect(StoreOwnerTourCopy.finish(.business, hasWebsite: true).next == "Turn on Business")
        #expect(StoreOwnerTourCopy.finish(.business, hasWebsite: true, businessOn: true).next == nil)
        #expect(StoreOwnerTourCopy.afterChapter(.storePage, next: .website) == "Your store page: done. Next up: Your website.")
        #expect(StoreOwnerTourCopy.finishedMessage(storeName: "Sal's").contains("Manage Store → Owner tour"))
        // Store-owner pitch rules: never "saves you", no circles pitch, no price
        let words = StoreOwnerChapter.allCases.flatMap { StoreOwnerTourCopy.stops($0, storeName: "Sal's") }
            .map { $0.title + " " + $0.message }.joined(separator: " ")
        #expect(words.range(of: "saves you\\b", options: .regularExpression) == nil)
        #expect(!words.contains("$"))
        #expect(StoreOwnerTourCopy.finish(.website, hasWebsite: true).next == "See your website")
        #expect(StoreOwnerTourCopy.finish(.website, hasWebsite: false).next == nil)
        #expect(StoreOwnerTourCopy.finish(.rewards, hasWebsite: true).back == "Done ✓")
    }

    @Test func goalsMarkTheStepsThatServeThem() {
        #expect(StoreOwnerGoal.parse(["wordOfMouth", "nope", "topCustomers"]) == [.topCustomers, .wordOfMouth])
        #expect(StoreOwnerGoal.allCases.map(\.rawValue) == ["topCustomers", "newCustomers", "keepCustomers", "wordOfMouth"])
        #expect(StoreOwnerTourCopy.goalLine(.insights, goals: [.topCustomers]) == "★ For: Know my top customers")
        #expect(StoreOwnerTourCopy.goalLine(.reach, goals: [.newCustomers, .keepCustomers]) == "★ For: Bring in new customers · Keep the customers I have")
        #expect(StoreOwnerTourCopy.goalLine(.menu, goals: StoreOwnerGoal.allCases) == nil)
        // Every goal points somewhere in the tour
        #expect(StoreOwnerGoal.allCases.allSatisfy { !$0.chapters.isEmpty })
        var progress = StoreOwnerTourProgress(venueId: "v1", storeName: "x")
        progress.goals = []
        var other = StoreOwnerTourProgress(venueId: "v1", storeName: "x")
        other.goals = ["topCustomers"]
        #expect(progress.merged(with: other).goals == ["topCustomers"])
    }

    @Test func tourRowLeadsUntilDoneThenSitsInHelp() {
        let pending = L.sections(L.Facts(ownerTourPending: true))
        #expect(pending.first { $0.section == .glance }?.rows.first == .ownerTour)
        #expect(pending.first { $0.section == .more }?.rows.contains(.ownerTour) == false)
        let done = L.sections(L.Facts())
        #expect(done.first { $0.section == .glance }?.rows.contains(.ownerTour) == false)
        #expect(done.first { $0.section == .more }?.rows.first == .ownerTour)
        #expect(!L.isBusiness(.ownerTour))
    }
}

/// The store on Home and on the app icon (2026-12-14)
struct HomeStoreCardTests {
    @Test func theLineLeadsWithOrdersAndNeverShowsZeros() {
        #expect(HomeStoreCardCopy.line(newOrders: 2, saves: 9, visits: 1, followers: 0) == "2 new orders waiting")
        #expect(HomeStoreCardCopy.line(newOrders: 1, saves: 0, visits: 0, followers: 0) == "1 new order waiting")
        #expect(HomeStoreCardCopy.line(newOrders: 0, saves: 12, visits: 0, followers: 1) == "12 saves · 1 follower")
        #expect(HomeStoreCardCopy.line(newOrders: 0, saves: 0, visits: 0, followers: 0) == "Put up your window QR to get your first saves")
    }

    @Test func theAppIconShortcut() {
        #expect(StoreOwnerShortcut.title(storeName: "Finders' Coffee") == "Manage Finders' Coffee")
        #expect(StoreOwnerShortcut.title(storeName: " ") == "Manage Store")
        let link = QuickCheckInShortcutPlanner.pendingLink(forShortcutType: StoreOwnerShortcut.type,
                                                           userInfo: [StoreOwnerShortcut.venueIdKey: "v1"])
        #expect(link == "manage-store:v1")
        #expect(PendingLinkParser.parse("manage-store:v1") == .manageStore(venueId: "v1"))
        #expect(QuickCheckInShortcutPlanner.pendingLink(forShortcutType: StoreOwnerShortcut.type, userInfo: nil) == nil)
        // Four in all: the store takes one of the check-in slots
        #expect(StoreOwnerShortcut.nearbySlots(selectedCount: 3, hasStore: true) == 0)
        #expect(StoreOwnerShortcut.nearbySlots(selectedCount: 2, hasStore: true) == 1)
        #expect(StoreOwnerShortcut.nearbySlots(selectedCount: 4, hasStore: true) == 0)
        // Four pinned: the store never pushes one of them off
        #expect(!StoreOwnerShortcut.showsStore(selectedCount: 4, hasStore: true))
        #expect(StoreOwnerShortcut.showsStore(selectedCount: 3, hasStore: true))
        #expect(!StoreOwnerShortcut.showsStore(selectedCount: 0, hasStore: false))
        #expect(StoreOwnerShortcut.nearbySlots(selectedCount: 2, hasStore: false) == 2)
    }
}

/// Set it up by chatting with Claude or ChatGPT (2026-12-15)
struct StoreAISetupTests {
    @Test func theFirstMessageSaysWhoTheyAreAndAsksFirst() {
        let text = StoreAISetupCopy.prompt(storeName: "Finders' Coffee", city: "Charlotte", goals: [.topCustomers, .wordOfMouth])
        #expect(text.hasPrefix("I own Finders' Coffee in Charlotte and I just joined FavCircles."))
        #expect(text.contains("What matters most to me: know my top customers, regulars & word of mouth."))
        #expect(text.hasSuffix("before you change anything."))
        #expect(!StoreAISetupCopy.prompt(storeName: "X", city: nil, goals: []).contains("What matters most"))
    }

    @Test func linksOpenEachAppWithTheMessage() {
        let claude = StoreAIApp.claude.openURL(prompt: "Hi & bye")?.absoluteString
        #expect(claude == "https://claude.ai/new?q=Hi%20%26%20bye")
        #expect(StoreAIApp.chatgpt.openURL(prompt: "Hi")?.absoluteString == "https://chatgpt.com/?q=Hi")
        #expect(StoreAIApp.grok.openURL(prompt: "Hi")?.absoluteString == "https://grok.com/?q=Hi")
        let titles = StoreAIApp.allCases.map { $0.title }
        #expect(titles == ["Claude", "ChatGPT", "Grok"])
        // Only Claude is offered for now (2026-12-17)
        #expect(StoreAIApp.offered == [.claude])
    }

    @Test func theCityComesFromTheAddress() {
        #expect(StoreAISetupCopy.city(fromAddress: "1617, S Tryon St, Charlotte, NC, 28203, United States") == "Charlotte")
        #expect(StoreAISetupCopy.city(fromAddress: "123 Main St, Charlotte, NC 28202, USA") == "Charlotte")
        #expect(StoreAISetupCopy.city(fromAddress: "Somewhere") == nil)
        #expect(StoreAISetupCopy.city(fromAddress: nil) == nil)
    }
}
