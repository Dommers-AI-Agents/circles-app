import Foundation

// Trimmed fork of the app's APIService (Services/APIService.swift) — plain
// URLSession + Codable, none of the retry/dedup/rate-limit machinery. The clip
// calls: venue preview, email code start/verify, Apple sign-in, sticker scan,
// and its notification token.
enum ClipAPIError: LocalizedError {
    case network(Error)
    case server(String)
    /// The server's error code with its message (VERIFY_REQUIRED, CODE_INVALID…)
    case coded(String, String)
    case decoding
    case unauthorized

    var errorDescription: String? {
        switch self {
        case .network: return "Couldn't reach FavCircles. Check your connection and try again."
        case .server(let message): return message
        case .coded(_, let message): return message
        case .decoding: return "Something went wrong. Please try again."
        case .unauthorized: return "Please sign in again."
        }
    }
}

final class ClipAPIClient {
    static let shared = ClipAPIClient()
    private init() {}

    // Same production base URL as APIService.APIEnvironment
    private let baseURL = URL(string: "https://api.favcircles.com/api")!

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        #if DEBUG
        // The store demo answers from fixtures (ClipStoreDemo, simulator only)
        if ClipStoreDemo.isActive { config.protocolClasses = [ClipStoreDemoStub.self] + (config.protocolClasses ?? []) }
        #endif
        return URLSession(configuration: config)
    }()

    // MARK: - Endpoints

    /// `tag`: the NFC sticker that was tapped, counted with the preview
    func venuePreview(code: String, tag: String? = nil, coupon: String? = nil) async throws -> VenuePreview {
        var query: [URLQueryItem] = []
        if let tag { query.append(URLQueryItem(name: "t", value: tag)) }
        if let coupon { query.append(URLQueryItem(name: "c", value: coupon)) }
        let response: VenuePreviewResponse = try await request(path: "clip/venue/\(code)", method: "GET",
                                                               query: query.isEmpty ? nil : query)
        return response.data
    }

    /// Just an email, straight in (Wes, 2026-10-31): a new email gets an
    /// account on the spot, confirmed later in the app. An email that already
    /// has an account answers VERIFY_REQUIRED and the server emails the code.
    func emailInstant(email: String, stickerCode: String?) async throws -> ClipAuthResponse {
        var body: [String: Any] = ["email": email]
        if let stickerCode {
            body["signupSource"] = "app_clip"
            body["stickerCode"] = stickerCode
        }
        return try await request(path: "auth/email-instant", method: "POST", body: body)
    }

    /// Emails a 6-digit code (no password anywhere in the clip)
    func startEmailCode(email: String) async throws -> EmailCodeStartResponse {
        try await request(path: "auth/email-code/start", method: "POST", body: ["email": email])
    }

    /// The code → a session: signs in, or creates the account when `displayName` is given
    func verifyEmailCode(email: String, code: String, displayName: String?, stickerCode: String?) async throws -> ClipAuthResponse {
        var body: [String: Any] = ["email": email, "code": code]
        if let displayName, !displayName.isEmpty { body["displayName"] = displayName }
        if let stickerCode {
            body["signupSource"] = "app_clip"
            body["stickerCode"] = stickerCode
        }
        return try await request(path: "auth/email-code/verify", method: "POST", body: body)
    }

    // Apple identity token → backend JWT. Mirrors the body AuthService.loginWithSocialProvider
    // sends to auth/firebase ({idToken, name?, email?}), plus the clip attribution fields.
    func loginWithApple(idToken: String, name: String?, email: String?, stickerCode: String?) async throws -> ClipAuthResponse {
        var body: [String: Any] = ["idToken": idToken]
        if let name = name, !name.isEmpty { body["name"] = name }
        if let email = email, !email.isEmpty { body["email"] = email }
        if let stickerCode = stickerCode {
            body["signupSource"] = "app_clip"
            body["stickerCode"] = stickerCode
        }
        return try await request(path: "auth/firebase", method: "POST", body: body)
    }

    /// `atStore`: Apple's location check (nil when it couldn't tell)
    /// `save`: a window code saves the store for them (2026-11-01)
    /// `tag`: the NFC sticker's tag (?t=). A points sticker or Favvy carries the
    /// window code plus its tag, and the server pays the visit for it (2026-11-20)
    func redeemSticker(code: String, token: String, atStore: Bool?, save: Bool = false, ref: String? = nil, coupon: String? = nil, tag: String? = nil,
                       shareWithStore: Bool = false) async throws -> ScanResult {
        var body: [String: Any] = ["code": code]
        // They joined the store's rewards on its welcome (ClipRewardsConsent)
        if shareWithStore { body["shareWithStore"] = true }
        if let tag, !tag.isEmpty { body["t"] = tag }
        if let atStore { body["atStore"] = atStore }
        if save { body["save"] = true }
        if let ref { body["ref"] = ref }
        if let coupon { body["c"] = coupon }
        let response: ScanResponse = try await request(
            path: "rewards/scan", method: "POST",
            body: body,
            bearerToken: token
        )
        return response.data
    }

    /// The clip's notification token: one reminder within Apple's 8-hour
    /// window if they haven't installed the app yet (server decides)
    /// A quick 0–10 FavCircles rating on the store they just saved (their own
    /// save record; Wes, 2026-11-09). Same PUT the app's rating sheet uses.
    func ratePlace(placeId: String, rating: Int, bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "places/\(placeId)", method: "PUT",
                                                      body: ["userRating": rating], bearerToken: bearer)
    }

    /// Join the store's waitlist from the clip (2026-11-09); the host's Notify pushes this phone
    func joinWaitlist(venueId: String, partySize: Int, bearer: String) async throws -> ClipWaitlistEntry {
        let response: ClipWaitlistResponse = try await request(path: "waitlist/\(venueId)/join", method: "POST",
                                                               body: ["partySize": partySize], bearerToken: bearer)
        return response.data
    }

    /// Their open spot in the store's line, or nil when they aren't in it
    func myWaitlistEntry(venueId: String, bearer: String) async throws -> ClipWaitlistEntry? {
        let response: ClipWaitlistMineResponse = try await request(path: "waitlist/\(venueId)/mine", method: "GET", bearerToken: bearer)
        return response.data.entry
    }

    func registerDevice(token deviceToken: String, code: String?, bearer: String) async throws {
        var body: [String: Any] = ["token": deviceToken]
        if let code { body["code"] = code }
        #if DEBUG
        body["environment"] = "development" // Xcode builds get sandbox tokens
        #endif
        let _: ClipSimpleResponse = try await request(path: "clip/device", method: "POST", body: body, bearerToken: bearer)
    }

    /// A Scan Action QR (/q/<code>, 2026-11-11): what it holds
    func scanAction(code: String, bearer: String?) async throws -> ClipScanAction {
        // tour=2: this build's app has the owner tour's "Turn on Business" step
        let response: ClipScanActionResponse = try await request(path: "scan-actions/\(code)", method: "GET",
                                                                 query: [URLQueryItem(name: "tour", value: "2")], bearerToken: bearer)
        return response.data
    }

    /// Saves every place in it to their Want to Try (the clip has no circle
    /// picker; the app lets them move it). `requestId`: a resend never saves twice.
    func saveScanAction(code: String, requestId: String, bearer: String) async throws -> ClipScanSaveResult {
        let response: ClipScanSaveResponse = try await request(path: "scan-actions/\(code)/complete", method: "POST",
                                                               body: ["requestId": requestId], bearerToken: bearer)
        return response.data
    }

    /// A store setup code (2026-12-12): the store becomes theirs (the
    /// server files the claim pre-approved by the staff member who made it)
    func redeemStoreSetup(code: String, contactName: String?, bearer: String) async throws -> ClipStoreSetupResult {
        var body: [String: Any] = [:]
        if let contactName, !contactName.isEmpty { body["contactName"] = contactName }
        let response: ClipStoreSetupResponse = try await request(path: "scan-actions/\(code)/complete", method: "POST",
                                                                 body: body, bearerToken: bearer)
        return response.data
    }

    /// The store-owner coaster's claim (2026-12-16): the same claim the app files
    /// (rewards/businesses/claim); a person approves it
    func claimBusiness(_ body: [String: Any], bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "rewards/businesses/claim", method: "POST", body: body, bearerToken: bearer)
    }

    /// A one-time code the connector's sign-in page takes instead of a password (2026-12-17)
    func mintConnectCode(app: String, venueId: String?, bearer: String) async throws -> String {
        struct Minted: Decodable { let code: String }
        struct Envelope: Decodable { let success: Bool; let data: Minted }
        var body: [String: Any] = ["app": app]
        if let venueId { body["venueId"] = venueId }
        let response: Envelope = try await request(path: "mcp-connect/code", method: "POST", body: body, bearerToken: bearer)
        return response.data.code
    }

    /// What the owner said matters most (2026-12-12): saved on their store
    func updateOwnerGoals(venueId: String, goals: [String], bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "rewards/venues/\(venueId)/owner-goals", method: "PUT",
                                                      body: ["goals": goals], bearerToken: bearer)
    }

    // MARK: - A friend's card or profile QR (2026-12-03)

    /// Who invited them (public): name, photo, counts, whether the invite is genuine
    func friendInvite(userId: String, token: String?) async throws -> ClipFriendInvite {
        let query = token.map { [URLQueryItem(name: "t", value: $0)] }
        let response: ClipFriendInviteResponse = try await request(path: "clip/friend/\(userId)", method: "GET", query: query)
        return response.data
    }

    /// The same connect the app's invite link does: a genuine invite
    /// connects (and follows) both ways at once; otherwise a request waits
    func connect(userId: String, inviteToken: String?, bearer: String) async throws -> ClipConnectResponse {
        var body: [String: Any] = ["targetUserId": userId]
        if let inviteToken { body["inviteToken"] = inviteToken }
        return try await request(path: "connections/invite", method: "POST", body: body, bearerToken: bearer)
    }

    /// Their circles and places, as this account may see them
    func friendProfile(userId: String, bearer: String) async throws -> ClipFriendProfile {
        let response: ClipFriendProfileResponse = try await request(path: "clip/friend/\(userId)/profile", method: "GET", bearerToken: bearer)
        return response.data
    }

    // MARK: - The steps after the save (2026-11-24)

    /// Their zip on the profile (PUT users/me derives the city): centers
    /// the map and powers "nearby". Just a zip, never an address.
    func updateZipcode(_ zipcode: String, bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "users/me", method: "PUT", body: ["zipcode": zipcode], bearerToken: bearer)
    }

    /// The app's first-run people list: who also saved the store, then
    /// people near them, then the biggest maps (never contacts)
    func discoverPeople(limit: Int, bearer: String) async throws -> [ClipPerson] {
        let response: ClipPeopleResponse = try await request(
            path: "users/contacts/discover", method: "GET",
            query: [URLQueryItem(name: "type", value: "welcome"), URLQueryItem(name: "limit", value: String(limit))],
            bearerToken: bearer)
        return response.users
    }

    func follow(userId: String, bearer: String) async throws -> ClipFollowResponse {
        try await request(path: "users/\(userId)/follow", method: "POST", bearerToken: bearer)
    }

    /// Up to five Apple Maps picks into Favorite Local Spots, through the core save
    func saveFavorites(_ places: [[String: Any]], bearer: String) async throws -> ClipFavoritesResult {
        let response: ClipFavoritesResponse = try await request(path: "clip/favorites", method: "POST",
                                                                body: ["places": places], bearerToken: bearer)
        return response.data
    }

    /// What the steps finished, kept on the user
    func recordOnboarding(_ summary: [String: Any], bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "clip/onboarding", method: "POST", body: summary, bearerToken: bearer)
    }

    // MARK: - Staying connected to the store (2026-11-26)

    /// Follow the store (the canonical venue record)
    func followPlace(globalPlaceId: String, bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "places/\(globalPlaceId)/follow", method: "POST", bearerToken: bearer)
    }

    /// The store's bell: its new specials, events and announcements as alerts
    func turnOnPlaceAlerts(globalPlaceId: String, bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "places/\(globalPlaceId)/follow/alerts", method: "POST", bearerToken: bearer)
    }

    /// "Stores I follow only" for an account the store scan just made: they
    /// said yes to this store, not to everything (2026-11-26)
    func setStoresOnlyNotifications(bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "users/notification-preferences", method: "PUT",
                                                      body: ["notificationPreferences": ["mode": "storesOnly"]], bearerToken: bearer)
    }

    /// The signed .pkpass for the store's Wallet card
    func walletPass(venueId: String, bearer: String) async throws -> Data {
        var urlRequest = URLRequest(url: baseURL.appendingPathComponent("rewards/venues/\(venueId)/wallet-pass"))
        urlRequest.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: urlRequest)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw ClipAPIError.server("The Wallet card isn't ready yet.")
        }
        return data
    }

    // MARK: - Core

    // MARK: - Rewards (2026-11-28: the clip alone works as the punch card)

    /// Spends the points: a 15-minute ticket to show at the counter.
    /// `ClipAPIError.coded("share_required", …)` the first time at a store.
    func redeemOffer(venueId: String, offerId: String, bearer: String) async throws -> ClipRedeemResponse.Payload {
        let response: ClipRedeemResponse = try await request(path: "rewards/redeem-offer", method: "POST",
                                                             body: ["venueId": venueId, "offerId": offerId, "canShare": true],
                                                             bearerToken: bearer)
        return response.data
    }

    /// Once per store: lets it see the name, photo and email on the account
    func shareWithStore(venueId: String, bearer: String) async throws {
        let _: ClipSimpleResponse = try await request(path: "rewards/venues/\(venueId)/share", method: "POST", body: [:], bearerToken: bearer)
    }

    /// Their tickets still open (closing the clip doesn't lose one)
    func openTickets(bearer: String) async throws -> [ClipVoucher] {
        let response: ClipTicketsResponse = try await request(path: "rewards/vouchers", method: "GET", bearerToken: bearer)
        return response.data.active
    }

    /// Staff tap Given on the customer's phone
    func markGiven(voucherId: String, bearer: String) async throws -> ClipVoucher {
        let response: ClipVoucherResponse = try await request(path: "rewards/vouchers/\(voucherId)/given", method: "POST",
                                                              body: [:], bearerToken: bearer)
        return response.data
    }

    private func request<T: Decodable>(path: String,
                                       method: String,
                                       query: [URLQueryItem]? = nil,
                                       body: [String: Any]? = nil,
                                       bearerToken: String? = nil) async throws -> T {
        var url = baseURL.appendingPathComponent(path)
        if let query, !query.isEmpty { url.append(queryItems: query) }
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = method
        urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearerToken = bearerToken {
            urlRequest.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        }
        if let body = body {
            urlRequest.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: urlRequest)
        } catch {
            throw ClipAPIError.network(error)
        }

        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200...299).contains(statusCode) else {
            if statusCode == 401 { throw ClipAPIError.unauthorized }
            if let errorBody = try? JSONDecoder().decode(ClipErrorBody.self, from: data),
               let message = errorBody.message ?? errorBody.error {
                if let code = errorBody.code { throw ClipAPIError.coded(code, message) }
                throw ClipAPIError.server(message)
            }
            throw ClipAPIError.server("Something went wrong (\(statusCode)). Please try again.")
        }

        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw ClipAPIError.decoding
        }
    }
}
