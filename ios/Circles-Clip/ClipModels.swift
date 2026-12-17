import Foundation

// Trimmed response models for the backend calls the clip makes.
// Mirrors the API shapes used by the full app (AuthResponse in AuthService.swift)
// but decodes only what the clip renders.

struct VenuePreviewResponse: Decodable {
    let success: Bool
    let data: VenuePreview
}

struct VenuePreview: Decodable {
    let venueName: String
    let placeName: String?
    let placeAddress: String?
    let category: String?
    let kind: String? // "window" | "register"
    let signupBonusPoints: Int
    let signupBonusCoins: Int? // generic joins reward FavCoins instead of store points
    let generic: Bool? // true = "Join FavCircles" code, no store attached
    /// The store's own terms (2026-10-29): points per visit and the first
    /// reward on its menu, only while its loyalty program is live
    let loyaltyLive: Bool?
    /// "save" (a window code's save bonus, 2026-11-01; "signup" before) or
    /// "visit" (a register code's points); signupBonusPoints = what it awards
    let scanPointsKind: String?
    let earnRate: Int?
    let offers: [ClipOffer]?
    let firstReward: ClipOffer?
    /// The store's cover photo, shown full screen behind the clip
    let coverUrl: String?
    /// Where the store is, for Apple's at-the-store check on register codes
    let location: ClipLocation?
    /// The store's waitlist, while it's on: the clip offers "Join the line" (2026-11-09)
    let waitlist: ClipWaitlist?
    /// The coupon on the link (?c=), when the store still has it (2026-11-14)
    var coupon: ClipCoupon? = nil
    /// The screens after Open at a store's window code (2026-11-26): the
    /// server fills them from the store and its owner's choices. Absent
    /// (older server, switch off): the clip keeps today's screens.
    var experience: ClipExperience? = nil

    var isGeneric: Bool { generic == true }
    /// A store's window code: the clip saves the store as it signs them in
    var isStoreWindow: Bool { !isGeneric && kind != "register" }
    /// Points that code pays: a window code's save bonus or a register
    /// code's visit, only where the store's rewards are live
    var pointsHere: Int { loyaltyLive == true ? signupBonusPoints : 0 }
    var favCoinBonus: Int { signupBonusCoins ?? 50 }
    /// The Welcome → sign-in → connected screens apply: a store's window
    /// code with the server's experience and no flyer coupon (that flow
    /// leads with the coupon)
    var storeExperience: ClipExperience? {
        guard isStoreWindow, coupon?.available == false || coupon == nil else { return nil }
        return experience
    }
}

/// What the screens after Open say at this store (services/clipExperience.js)
struct ClipExperience: Decodable {
    struct Row: Decodable {
        /// rewards | menu | specials | events | announcements
        let kind: String
        let title: String
        let detail: String
        let url: String?
    }
    struct Welcome: Decodable {
        let title: String
        let line: String
        let ratingLine: String?
        let photoUrl: String?
        let rows: [Row]
        let button: String
    }
    struct Connect: Decodable {
        let hook: [String]
        let photoUrl: String?
        let about: String
        let alerts: String
        let pointsLine: String?
    }
    struct Done: Decodable {
        let hook: [String]
        let line: String
        let showRewards: Bool
        let showWallet: Bool
    }
    let shortName: String
    let welcome: Welcome
    let connect: Connect
    let done: Done
}

/// Takes {latitude, longitude} or the venue record's {lat, lng}
struct ClipLocation: Decodable {
    let latitude: Double?
    let longitude: Double?

    private enum CodingKeys: String, CodingKey { case latitude, longitude, lat, lng }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        latitude = try c.decodeIfPresent(Double.self, forKey: .latitude) ?? c.decodeIfPresent(Double.self, forKey: .lat)
        longitude = try c.decodeIfPresent(Double.self, forKey: .longitude) ?? c.decodeIfPresent(Double.self, forKey: .lng)
    }
}

/// The scanned store as the scan returns it (the app's RewardVenue shape),
/// passed to the app so its first launch can open the store's page
struct ClipVenue: Codable {
    let venueId: String
    let venueName: String
    let placeName: String?
    let placeAddress: String?
    let category: String?
    let googlePlaceId: String?
    let globalPlaceId: String?
    let location: ClipCoordinate?
}

struct ClipCoordinate: Codable {
    let lat: Double
    let lng: Double
}

struct EmailCodeStartResponse: Decodable {
    let success: Bool
    /// No account with this email yet: the code step also asks their name
    let newAccount: Bool?
}

struct ClipAuthResponse: Decodable {
    let success: Bool
    let token: String
    let refreshToken: String?
    let expiresIn: Int?
    let user: ClipUser
    /// An instant sign-up: the email isn't confirmed yet (the app asks later)
    let emailUnverified: Bool?
    /// The account was made by this sign-in: email-instant and email-code
    /// answer `newAccount`, Sign in with Apple answers `isNewUser`
    let newAccount: Bool?
    let isNewUser: Bool?

    var isEmailUnverified: Bool { emailUnverified == true || user.emailUnverified == true }
    /// A brand-new account: the steps after the save are for them (2026-11-24)
    var isNewAccount: Bool { newAccount == true || isNewUser == true }
}

struct ClipUser: Decodable {
    let id: String
    let displayName: String?
    let email: String?
    let emailUnverified: Bool?

    // The auth endpoints serialize the user with Mongo-style "_id"
    enum CodingKeys: String, CodingKey {
        case id = "_id"
        case displayName
        case email
        case emailUnverified
    }
}

struct ScanResponse: Decodable {
    let success: Bool
    let data: ScanResult
}

struct ClipOffer: Codable {
    /// Needed to redeem it in the clip (2026-11-28); nil from older handoffs
    var offerId: String? = nil
    let title: String
    let pointsCost: Int
}

/// A reward ticket: shown at the counter for 15 minutes, staff tap Given
/// (the same ticket the app shows; points come back if it runs out unused)
struct ClipVoucher: Decodable {
    let voucherId: String?
    let voucherCode: String
    let offerTitle: String
    let pointsCost: Int
    let venueId: String?
    let venueName: String
    let expiresAt: String
    var status: String?
    var givenAt: String?
    /// A flyer coupon's ticket, not a points reward
    var couponId: String? = nil

    var expiryDate: Date? { ClipVoucher.date(expiresAt) }
    var isOpen: Bool { (status ?? "issued") == "issued" && (expiryDate ?? .distantPast) > Date() }

    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}

struct ClipRedeemResponse: Decodable {
    let success: Bool
    let data: Payload
    struct Payload: Decodable {
        let voucher: ClipVoucher
        let venueBalance: Int?
    }
}

struct ClipVoucherResponse: Decodable {
    let success: Bool
    let data: ClipVoucher
}

struct ClipTicketsResponse: Decodable {
    let success: Bool
    let data: Payload
    struct Payload: Decodable { let active: [ClipVoucher] }
}

struct ScanResult: Decodable {
    let kind: String?
    let venue: ClipVenue?
    let alreadySaved: Bool?
    let awarded: ScanAward?
    let balance: Int?
    let venueBalance: Int?
    /// "75 more points for a free coffee · about 3 more visits" (server-made)
    let nextRewardLine: String?
    /// Apple's location check said the phone wasn't at the store: no visit points
    let notAtStore: Bool?
    let alreadyEarnedToday: Bool?
    let earnRate: Int?
    /// Window code (2026-11-01): the clip asked the server to save the store
    let saved: Bool?
    /// The save couldn't be made now; the app's own save flow finishes it
    let savePending: Bool?
    let savedPlace: SavedPlace?
    let loyaltyLive: Bool?
    /// The store's card is already in Apple Wallet (the server knows from
    /// Wallet's own registration): "View in Apple Wallet" instead of "Add"
    var inWallet: Bool? = nil
    let offers: [ClipOffer]?
    /// The flyer's coupon: claimed on this scan, or why not (2026-11-14)
    var coupon: ClipCouponResult? = nil
    /// "Visit 12", from the third paid visit on (server-made, 2026-12-08)
    var visitLine: String? = nil
    /// "Now at Port Coffee: Pumpkin latte is back": the store's newest
    /// announcement, where its rewards are live (server-made)
    var specialLine: String? = nil

    struct SavedPlace: Decodable {
        let placeId: String?
        let circleId: String?
    }

    var isOnTheirMap: Bool { saved == true || alreadySaved == true }
    /// On their map before this scan: a return visit, not a first hello
    var wasOnTheirMap: Bool { alreadySaved == true && saved != true }
}

/// A store's flyer coupon as the link names it
struct ClipCoupon: Decodable {
    let couponId: String?
    let title: String
    let detail: String?
    let onlineCode: String?
    let expiresAt: String?
    /// false once it has ended, been paused or all been claimed
    var available: Bool? = nil
}

struct ClipCouponResult: Decodable {
    /// claimed | already | expired | full | paused | not_found
    let status: String
    let coupon: ClipCoupon?
}

struct ClipWaitlist: Decodable {
    let enabled: Bool
    let quoteMinutes: Int
}

/// The clip's spot in a store's line (the same shape the app decodes)
struct ClipWaitlistEntry: Decodable {
    let entryId: String
    let status: String
    let position: Int?
    let estimateMinutes: Int?
    let alreadyInLine: Bool?
}

struct ClipWaitlistResponse: Decodable {
    let success: Bool
    let data: ClipWaitlistEntry
}

/// GET waitlist/<venue>/mine: the clip's open spot at the store, if any
struct ClipWaitlistMineResponse: Decodable {
    struct Payload: Decodable { let entry: ClipWaitlistEntry? }
    let success: Bool
    let data: Payload
}

/// What the clip says about a spot in line (the app's WaitlistCopy, trimmed).
/// Once the host has called them it repeats where to go, so tapping "Your
/// table is ready" never lands on a Join button (Wes, 2026-12-01). Pure.
enum ClipWaitlistCopy {
    static let prompt = "Waiting for a table? Party of"
    static let ready = "Your table is ready. Head to the host stand now. They'll hold it for 15 minutes."

    static func isCalled(_ entry: ClipWaitlistEntry) -> Bool { entry.status == "notified" }

    // The card (ClipWaitlistCard): a badge, a heading in capitals, one big line, a note

    /// "#3" on the badge; "•" when the store didn't give a number
    static func badge(_ entry: ClipWaitlistEntry) -> String { entry.position.map { "#\($0)" } ?? "•" }

    static func cardHeading(_ entry: ClipWaitlistEntry) -> String {
        isCalled(entry) ? "YOUR TABLE IS READY" : "YOU'RE IN LINE"
    }

    static func cardHeadline(_ entry: ClipWaitlistEntry) -> String {
        if isCalled(entry) { return "Head to the host stand now" }
        if let minutes = entry.estimateMinutes { return "About \(minutes) min" }
        return entry.position.map { "You're #\($0)" } ?? "Hang tight"
    }

    static func cardNote(_ entry: ClipWaitlistEntry, canNotify: Bool) -> String {
        if isCalled(entry) { return "They'll hold it for 15 minutes." }
        return canNotify
            ? "We'll notify this phone when your table is ready."
            : "Notifications are off for this App Clip, so keep this screen open. It changes when your table is ready."
    }

    /// `canNotify` false: iOS won't let this clip notify, so the screen is
    /// how they find out (it keeps checking while it is open)
    static func status(_ entry: ClipWaitlistEntry, canNotify: Bool = true) -> String {
        if isCalled(entry) { return ready }
        let place = entry.position.map { "You're #\($0) in line" } ?? "You're in line"
        let wait = entry.estimateMinutes.map { " · about \($0) min" } ?? ""
        let how = canNotify
            ? "We'll notify this phone when your table is ready."
            : "Notifications are off for this App Clip, so keep this screen open. It changes when your table is ready."
        return "\(place)\(wait). \(how)"
    }
}

struct ScanAward: Decodable {
    let type: String
    let points: Int
}

// Server error bodies come as {error: "..."} or {message: "..."}
struct ClipErrorBody: Decodable {
    let error: String?
    let message: String?
    let code: String?
}

/// The welcome's "Joining <store>'s rewards shares your name and email with
/// <store>" under its button (Wes, 2026-11-28): tapping the button is the
/// claim-by-name consent, sent with the scan after sign-in. Per store code;
/// kept until that scan has gone through.
enum ClipRewardsConsent {
    private static func key(_ code: String) -> String { "clipRewardsConsent.\(code.uppercased())" }
    static func agree(code: String) { UserDefaults.standard.set(true, forKey: key(code)) }
    static func agreed(code: String) -> Bool { UserDefaults.standard.bool(forKey: key(code)) }
    static func sent(code: String) { UserDefaults.standard.removeObject(forKey: key(code)) }
}

struct ClipSimpleResponse: Decodable {
    let success: Bool
}

// MARK: - Scan Actions (/q/<code>, 2026-11-11)

/// What a Scan Action QR holds, as much as the clip needs (the app's
/// Models/ScanAction.swift has the whole shape)
struct ClipScanAction: Decodable {
    struct Creator: Decodable { let displayName: String }
    struct Place: Decodable {
        let globalPlaceId: String
        let name: String
        let address: String?
        let photoUrl: String?
        let alreadySaved: Bool?
    }
    struct Guide: Decodable { let title: String; let blurb: String? }
    struct Store: Decodable {
        let name: String?
        let address: String?
        let venueId: String?
        let redeemed: Bool?
        let redeemedByViewer: Bool?
        /// The store's window code: a used or expired owner code opens the
        /// store's save-and-earn flow instead (2026-12-14)
        let windowCode: String?
    }

    /// A store owner's welcome (2026-12-12, backend services/storeOwnerIntro):
    /// the store's photo, a line to the owner by name, what FavCircles does for
    /// their store, their website
    struct OwnerIntro: Decodable {
        struct Benefit: Decodable {
            let kind: String
            let symbol: String?
            let title: String
            let detail: String
        }
        let storeName: String
        let ownerFirstName: String?
        let coverPhotoUrl: String?
        let photoUrls: [String]?
        let hook: [String]
        let welcomeLine: String
        let fromLine: String?
        let benefits: [Benefit]
        let websiteUrl: String?
        let claimButton: String?
        let afterLine: String?
        /// What the app walks them through after install (the app's Logic/StoreOwnerTourPlan chapters)
        let appTour: [String]?
        /// The store's spot and zip: the neighborhood step after the claim
        let location: Spot?
        let zipcode: String?
        /// "Know my top customers"…: what they pick after the favorites
        let goals: [Goal]?
        /// The store-owner coaster (2026-12-16): no store yet; "Find my store" then a claim
        let findStore: Bool?
        /// "Continue in ChatGPT"'s first message, from the server (2026-12-17)
        let aiPrompt: String?
        /// What the store sells, in its word: "menu", "products", "services"…
        let offerings: String?

        struct Spot: Decodable { let lat: Double; let lng: Double }
        struct Goal: Decodable, Equatable { let id: String; let title: String }
    }

    let code: String
    let kind: String
    let title: String?
    let note: String?
    let expired: Bool?
    let creator: Creator?
    let guide: Guide?
    let store: Store?
    let places: [Place]?
    /// A friend coin (2026-12-05): who it connects to
    let friend: Friend?
    /// A store setup code's welcome for the owner (2026-12-12)
    let ownerIntro: OwnerIntro?

    struct Friend: Decodable {
        let userId: String
        let displayName: String
    }

    /// A place or a list the clip can save; guides and store setup need the app
    var isSaveable: Bool { kind == "place" || kind == "placeSet" }
}

/// A store setup code redeemed in the clip: the store is theirs (2026-12-12)
struct ClipStoreSetupResult: Decodable {
    let venueId: String?
    let alreadyRedeemed: Bool?
    let storeName: String?
    let websiteUrl: String?
    /// Made for the owner's email/phone and this isn't that account: a claim waits for a person
    let pending: Bool?
}

struct ClipStoreSetupResponse: Decodable {
    let success: Bool
    let data: ClipStoreSetupResult
}

struct ClipScanActionResponse: Decodable {
    let success: Bool
    let data: ClipScanAction
}

struct ClipScanSaveResult: Decodable {
    struct Row: Decodable { let globalPlaceId: String; let name: String?; let placeId: String?; let circleName: String? }
    let circleId: String?
    let saved: [Row]
    let alreadySaved: [Row]
    let failed: [Row]
}

struct ClipScanSaveResponse: Decodable {
    let success: Bool
    let data: ClipScanSaveResult
}

// MARK: - The steps after the save (2026-11-24)

/// A person to follow, as users/contacts/discover?type=welcome shapes them
/// (the app's User, trimmed to what the clip shows)
struct ClipPerson: Decodable {
    let id: String
    let displayName: String
    let profilePicture: String?
    let placesCount: Int?
    let location: String?
    /// "Also loves Pasta & Provisions", "Near you", "Followed for you"
    let suggestionReason: String?
    let isFollowing: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, displayName, profilePicture, placesCount, location, suggestionReason, isFollowing
        case mongoId = "_id"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = try c.decodeIfPresent(String.self, forKey: .id) ?? c.decodeIfPresent(String.self, forKey: .mongoId) else {
            throw DecodingError.keyNotFound(CodingKeys.id, .init(codingPath: decoder.codingPath, debugDescription: "no id"))
        }
        self.id = id
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? "Someone"
        profilePicture = try c.decodeIfPresent(String.self, forKey: .profilePicture)
        placesCount = try c.decodeIfPresent(Int.self, forKey: .placesCount)
        location = try c.decodeIfPresent(String.self, forKey: .location)
        suggestionReason = try c.decodeIfPresent(String.self, forKey: .suggestionReason)
        isFollowing = try c.decodeIfPresent(Bool.self, forKey: .isFollowing)
    }

    var initials: String {
        displayName.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
    }

    /// "Also loves Pasta & Provisions · 128 places"
    var detailLine: String {
        var parts: [String] = []
        if let suggestionReason, !suggestionReason.isEmpty { parts.append(suggestionReason) }
        if let placesCount, placesCount > 0 { parts.append("\(placesCount) place\(placesCount == 1 ? "" : "s")") }
        if parts.isEmpty, let location, !location.isEmpty { parts.append(location) }
        return parts.isEmpty ? "Just getting started" : parts.joined(separator: " · ")
    }
}

struct ClipPeopleResponse: Decodable {
    let success: Bool
    let users: [ClipPerson]
}

/// POST users/:id/follow: a private profile answers with a request
struct ClipFollowResponse: Decodable {
    let success: Bool
    let requested: Bool?
}

/// POST clip/favorites: what the core save did with each pick
struct ClipFavoritesResult: Decodable {
    struct Row: Decodable { let placeId: String?; let name: String }
    struct Failed: Decodable { let name: String; let reason: String? }
    let saved: [Row]
    let alreadySaved: [Row]
    let failed: [Failed]
    /// FavCoins the saves earned (the first place ever, when the store wasn't it)
    let coins: Int?
}

struct ClipFavoritesResponse: Decodable {
    let success: Bool
    let data: ClipFavoritesResult
}

// MARK: - A friend's card or profile QR (/connect/<userId>, 2026-12-03)

/// GET clip/friend/:userId — who invited them, before they have an account
struct ClipFriendInvite: Decodable {
    let userId: String
    let displayName: String
    let firstName: String?
    let profilePicture: String?
    let placesCount: Int?
    let circlesCount: Int?
    let profilePrivate: Bool?
    /// The link's signed invite is genuine: connecting is one tap, no request
    let inviteValid: Bool

    /// "Wes" on buttons and hooks
    var shortName: String { firstName?.isEmpty == false ? firstName! : displayName }
}

struct ClipFriendInviteResponse: Decodable {
    let success: Bool
    let data: ClipFriendInvite
}

/// GET clip/friend/:userId/profile — their circles and places, as this
/// account may see them (after connecting, the network ones too)
struct ClipFriendProfile: Decodable {
    struct Person: Decodable {
        let displayName: String?
        let profilePicture: String?
        let bio: String?
        let placesCount: Int?
        let circlesCount: Int?
        let followersCount: Int?
    }
    struct Circle: Decodable {
        let id: String
        let name: String
        let coverImage: String?
        let placeCount: Int
    }
    struct Place: Decodable {
        struct Point: Decodable { let lat: Double; let lng: Double }
        let id: String
        let name: String
        let address: String?
        let category: String?
        let photoUrl: String?
        let notes: String?
        let circleName: String?
        let location: Point?
    }
    /// They scanned their own card
    let isSelf: Bool?
    let user: Person?
    let circles: [Circle]
    let places: [Place]
    let placesTotal: Int?
    /// The map stop's pins (2026-12-05): every visible place with a spot
    let mapPlaces: [Pin]?

    struct Pin: Decodable {
        let id: String
        let name: String
        let category: String?
        let location: Place.Point
    }

    private enum CodingKeys: String, CodingKey {
        case isSelf = "self", user, circles, places, placesTotal, mapPlaces
    }
}

struct ClipFriendProfileResponse: Decodable {
    let success: Bool
    let data: ClipFriendProfile
}

/// POST connections/invite: accepted (the invite was genuine), or a request
/// waiting on them
struct ClipConnectResponse: Decodable {
    struct Connection: Decodable { let status: String? }
    let success: Bool
    let data: Connection?
    let alreadyPending: Bool?

    var isConnected: Bool { data?.status == "accepted" }
}
