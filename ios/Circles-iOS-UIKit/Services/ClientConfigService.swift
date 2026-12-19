import Foundation

/// The business values the app shows — free-plan limits, store reward
/// defaults, FavCoin amounts, the App Store link — from the server's one
/// source (GET /api/config/client; Wes, 2026-10-31). The last answer is
/// cached; the built-in values are only the offline fallback, so a change on
/// the server reaches every screen on the next launch.
struct ClientConfig: Codable, Equatable {
    struct FreeLimits: Codable, Equatable {
        var maxCircles: Int
        var maxPlacesPerCircle: Int
        var photoPlaces: Int?
        var eventVideoMaxSeconds: Int?
        var eventVideosPerEvent: Int?
    }
    struct StoreRewardDefaults: Codable, Equatable {
        var pointsPerPurchase: Int
        var pointsForSaving: Int
    }
    struct FavCoins: Codable, Equatable {
        var firstPlaceAdded: Double?
        var drinkReceived: Double?
        var eventJoined: Double?
    }

    /// First-run switches (Wes, 2026-10-31): the server can turn a step off
    /// without a build. Missing = on.
    struct Onboarding: Codable, Equatable {
        var firstFavorite: Bool?
        /// The friend's profile and its guide after a friend's card brought
        /// them in through the App Clip (2026-12-03). Missing = on.
        var friendWalk: Bool? = nil
        /// A store owner's welcome and owner tour after a store setup code
        /// made the store theirs (2026-12-12). Missing = on.
        var ownerTour: Bool? = nil
        /// The walk through a new connection's profile, for both people,
        /// when a request is accepted (2026-12-14). Missing = on.
        var connectionWalk: Bool? = nil
    }

    /// The Activity feed's look (2026-11-16): `alive` off = the compact list
    /// on every phone, no release. Missing = on.
    struct ActivityFeed: Codable, Equatable {
        var alive: Bool?
        /// Grouped activities as one card you swipe (2026-11-24). Missing = on.
        var groupPages: Bool?
        /// Different people's activity at one place as one card (2026-12-16). Missing = on.
        var groupByPlace: Bool? = nil
        /// A person's visits to one place as one card, nudged order (2026-12-18). Missing = on.
        var smartOrder: Bool? = nil
        /// The "•••" menu on each card (2026-12-18). Missing = on.
        var cardMenu: Bool? = nil
    }

    /// Reels for You inside Activity (Wes, 2026-12-15: "make it easy to turn
    /// this off if the feedback is poor"). Missing = OFF: the bar shows only
    /// once a server that serves reels says so.
    struct Reels: Codable, Equatable {
        var forYou: Bool?
        /// One bar that swaps Activity and Reels (2026-12-17). Missing = off.
        var switcher: Bool? = nil
        /// Reels shared from Instagram, TikTok and YouTube (2026-12-19): in
        /// the stream, on "Shared by your network", and the share sheet's
        /// "Share to your Reels". Missing = off (an older server has no such reels).
        var shared: Bool? = nil
    }

    /// The place page's row of tiles under the photo (2026-12-04). Missing = on.
    struct PlacePage: Codable, Equatable {
        var actionBar: Bool?
        /// The store card leads the page for the store's own team (2026-12-14). Missing = on.
        var ownerCardTop: Bool? = nil
        /// "Your store" on Home for a store's team (2026-12-14). Missing = on.
        var homeStoreCard: Bool? = nil
        /// A saved store's code opens the "Welcome back" card with next
        /// steps (2026-12-18); off = the earlier plain alert. Missing = on.
        var welcomeBackCard: Bool? = nil
    }

    /// Sharing a Moment (2026-12-14): `simple` on = the labeled button, the
    /// Photo / Video screen and tags up front. Missing = on.
    struct MomentShare: Codable, Equatable {
        var simple: Bool?
    }

    /// How earning FavCoins looks (2026-12-08): `slot` on = one gold coin
    /// drops into a slot; off = the piggy bank and the leprechaun. Missing = on.
    struct CoinDeposit: Codable, Equatable {
        var slot: Bool?
    }

    /// The live-updates stream and the polling behind it (2026-12-09).
    /// `stream` off = no stream on any phone, polling only, no release;
    /// the two intervals are seconds between unread-message checks with and
    /// without a healthy stream. Missing = on, 60 and 10
    /// (`Logic/RealtimePolicy`).
    struct Realtime: Codable, Equatable {
        var stream: Bool?
        var messagePollSeconds: Int? = nil
        var messagePollSecondsNoStream: Int? = nil
    }

    /// Every list screen's look (2026-12-08): `rich` off = plain lists on
    /// every phone, no release. Missing = on.
    struct Screens: Codable, Equatable {
        var rich: Bool?
    }

    /// The chat screen's look (2026-11-23): `polished` off = the classic
    /// chat on every phone, no release. Missing = on.
    struct Chat: Codable, Equatable {
        var polished: Bool?
    }

    /// "Did you know" lines shown while the app waits (Wes, 2026-11-04);
    /// the weekly email's list. Absent offline before the first fetch.
    struct Tip: Codable, Equatable {
        var emoji: String
        var text: String
    }

    var version: Int
    var appStoreUrl: String
    var freeLimits: FreeLimits
    var storeRewardDefaults: StoreRewardDefaults
    var favCoins: FavCoins
    var onboarding: Onboarding?
    var tips: [Tip]?
    var activityFeed: ActivityFeed?
    var chat: Chat?
    var placePage: PlacePage? = nil
    var coinDeposit: CoinDeposit? = nil
    var screens: Screens? = nil
    var realtime: Realtime? = nil
    var momentShare: MomentShare? = nil
    var reels: Reels? = nil

    /// Offline fallback only — the server is the source.
    static let builtIn = ClientConfig(
        version: 1,
        appStoreUrl: ShareLinks.appStore,
        freeLimits: FreeLimits(maxCircles: 6, maxPlacesPerCircle: 15, photoPlaces: 25,
                               eventVideoMaxSeconds: 15, eventVideosPerEvent: 5),
        storeRewardDefaults: StoreRewardDefaults(pointsPerPurchase: 25, pointsForSaving: 25),
        favCoins: FavCoins(firstPlaceAdded: 25, drinkReceived: 1, eventJoined: 1),
        onboarding: Onboarding(firstFavorite: true, friendWalk: true, ownerTour: true),
        tips: nil,
        activityFeed: ActivityFeed(alive: true, groupPages: true),
        chat: Chat(polished: true),
        placePage: PlacePage(actionBar: true),
        coinDeposit: CoinDeposit(slot: true),
        screens: Screens(rich: true),
        momentShare: MomentShare(simple: true))
}

final class ClientConfigService {
    static let shared = ClientConfigService()

    private static let cacheKey = "clientConfig.v1"
    private let lock = NSLock()
    private var current: ClientConfig
    private var lastFetch: Date?

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.cacheKey),
           let cached = try? JSONDecoder().decode(ClientConfig.self, from: data) {
            current = cached
        } else {
            current = .builtIn
        }
        publishToExtensions(current)
    }

    /// The share sheet runs outside the app: it reads the switches it needs
    /// from the App Group (2026-12-19: "Share to your Reels").
    static let sharedReelsGroupKey = "reels.shared"
    private func publishToExtensions(_ config: ClientConfig) {
        UserDefaults(suiteName: ExtensionAuthMailbox.appGroupId)?.set(config.reels?.shared ?? false, forKey: Self.sharedReelsGroupKey)
    }

    var config: ClientConfig {
        lock.lock(); defer { lock.unlock() }
        return current
    }

    /// Fetch at most every 30 minutes (launch and coming back to the app).
    /// A failed fetch keeps what we have — never blanks a value.
    func refreshIfStale() {
        if let lastFetch, Date().timeIntervalSince(lastFetch) < 30 * 60 { return }
        lastFetch = Date()
        APIService.shared.request(endpoint: "config/client", method: .get, requiresAuth: false) { [weak self] (result: Result<Envelope, APIError>) in
            guard let self, case .success(let envelope) = result else { return }
            self.lock.lock()
            self.current = envelope.data
            self.lock.unlock()
            if let data = try? JSONEncoder().encode(envelope.data) {
                UserDefaults.standard.set(data, forKey: Self.cacheKey)
            }
            self.publishToExtensions(envelope.data)
        }
    }

    private struct Envelope: Decodable {
        let success: Bool
        let data: ClientConfig
    }
}
