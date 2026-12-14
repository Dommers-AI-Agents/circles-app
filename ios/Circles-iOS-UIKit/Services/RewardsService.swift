import Foundation
import CoreLocation

/// Sticker rewards program: scanning physical venue QR codes, earning points,
/// and redeeming venue-honored offers. Mirrors the ReferralService patterns
/// (singleton, pending-code storage, APIService-backed requests).
class RewardsService {
    static let shared = RewardsService()

    private let apiService = APIService.shared
    private let userDefaults = UserDefaults.standard

    // Sticker code scanned before login/signup, redeemed after auth
    private let kPendingStickerCode = "pending_sticker_code"
    // Share attribution: googlePlaceId -> [refUserId, storedAt]
    private let kShareAttribution = "pending_share_attribution"
    private let shareAttributionTTL: TimeInterval = 48 * 60 * 60

    private init() {}

    // MARK: - Print-ready PDFs (sign / table tent / counter card)

    /// The server draws the PDF at real size; see VenuePrintOptions.
    func downloadPrint(venueId: String, options: VenuePrintOptions, completion: @escaping (Result<Data, Error>) -> Void) {
        apiService.requestData(endpoint: "rewards/venues/\(venueId)/print", queryParams: options.queryParams) { result in
            completion(result.mapError { $0 as Error })
        }
    }

    /// Super-user: the generic App Clip code for coasters, two per coaster
    func downloadCoasterStickers(_ sheet: CoasterStickerSheet, completion: @escaping (Result<Data, Error>) -> Void) {
        apiService.requestData(endpoint: "rewards/stickers/coasters", queryParams: sheet.queryParams) { result in
            completion(result.mapError { $0 as Error })
        }
    }

    /// Super-user: many stores' window codes on one Avery 22805 sheet
    func downloadStoreStickers(_ sheet: StoreStickerSheet, completion: @escaping (Result<Data, Error>) -> Void) {
        apiService.requestData(endpoint: "rewards/stickers/print", queryParams: sheet.queryParams) { result in
            completion(result.mapError { $0 as Error })
        }
    }

    /// Super-user: one round label per store on Avery 8293 (Totem QR labels or table stickers)
    func downloadRoundLabels(_ sheet: RoundLabelSheet, completion: @escaping (Result<Data, Error>) -> Void) {
        apiService.requestData(endpoint: sheet.design.endpoint, queryParams: sheet.queryParams) { result in
            completion(result.mapError { $0 as Error })
        }
    }

    // MARK: - Scan (window sticker or register card)

    /// The store a code belongs to and what kind of code it is ("window" |
    /// "register" | "generic"), for the scan bubble (ScanLoadingCopy).
    /// Remembered per code, so a repeat scan names the store at once; nils
    /// when unknown.
    /// With a sticker `tag` the kind can differ from the bare code's (a points
    /// sticker reads "register"), so it's asked fresh and not remembered.
    func codeInfo(forCode code: String, tag: String? = nil, completion: @escaping (_ name: String?, _ kind: String?) -> Void) {
        let nameKey = "storeNameForCode." + code.uppercased()
        let kindKey = "storeKindForCode." + code.uppercased()
        let cachedKind = tag == nil ? UserDefaults.standard.string(forKey: kindKey) : nil
        if let cached = UserDefaults.standard.string(forKey: nameKey), cachedKind != nil { completion(cached, cachedKind); return }
        struct NameData: Codable { let venueName: String?; let kind: String? }
        var endpoint = "rewards/code-name/\(code.uppercased())"
        if let tag, let escaped = tag.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) { endpoint += "?t=\(escaped)" }
        apiService.request(endpoint: endpoint, method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<NameData>, APIError>) in
            let data = (try? result.get())?.data
            Self.rememberCode(code, name: data?.venueName, kind: tag == nil ? data?.kind : nil)
            completion(data?.venueName, data?.kind ?? cachedKind)
        }
    }

    /// What a code turned out to be, so the next scan's bubble is right at once
    static func rememberCode(_ code: String, name: String?, kind: String?) {
        if let name { UserDefaults.standard.set(name, forKey: "storeNameForCode." + code.uppercased()) }
        if let kind { UserDefaults.standard.set(kind, forKey: "storeKindForCode." + code.uppercased()) }
    }

    /// `location`: where the phone is (register scans away from the store
    /// earn nothing); `locationOff`: the customer kept location off (still
    /// earns, marked for the store). Neither = couldn't tell.
    /// `tag`: the NFC sticker's tag from the link, when there was one; a
    /// points sticker or Favvy pays the visit for it (2026-11-20)
    func scan(code: String, location: CLLocation? = nil, locationOff: Bool = false, tag: String? = nil,
              completion: @escaping (Result<RewardScanData, Error>) -> Void) {
        // This build asks for Location when it's off (2026-12-05), so the
        // server may refuse points to a scan with Location off
        var body: [String: Any] = ["code": code, "locationRequired": true]
        if let tag, !tag.isEmpty { body["t"] = tag }
        if let location {
            body["location"] = ["latitude": location.coordinate.latitude, "longitude": location.coordinate.longitude,
                                "accuracy": max(0, location.horizontalAccuracy)]
        } else if locationOff {
            body["locationOff"] = true
        }
        // Bring a friend: the inviter from the link this scan came from, if any (2026-11-09)
        if let ref = takeReferrer() { body["ref"] = ref }
        // A flyer's coupon on the link this scan came from, if any (2026-11-14)
        if let coupon = takeCoupon() { body["c"] = coupon }

        apiService.attestedRequest(
            endpoint: "rewards/scan",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RewardScanData>, APIError>) in
            switch result {
            case .success(let response):
                if response.data.awarded != nil {
                    RewardsService.postBalanceChanged()
                }
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Confirm the sticker place was saved (earns save points)

    func confirmStickerSave(code: String, completion: @escaping (Result<RewardSaveData, Error>) -> Void) {
        apiService.attestedRequest(
            endpoint: "rewards/sticker-save",
            method: .post,
            body: ["code": code],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RewardSaveData>, APIError>) in
            switch result {
            case .success(let response):
                if response.data.awarded != nil {
                    RewardsService.postBalanceChanged()
                }
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Lets the home-screen $ badge refresh the moment points are earned or
    /// spent, and every store page and Get Rewards with it (2026-11-01: a
    /// redeem only posted the badge's name, so those pages kept the old
    /// points and the next Redeem said "not enough points")
    static func postBalanceChanged() {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .rewardBalanceChanged, object: nil)
            NotificationCenter.default.post(name: .rewardPointsDidChange, object: nil)
        }
    }

    // MARK: - Balance & history

    func getBalance(completion: @escaping (Result<RewardBalanceData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/balance",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RewardBalanceData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Redeem an offer (returns a 5-minute voucher)

    func redeemOffer(venueId: String, offerId: String, completion: @escaping (Result<RewardRedeemData, Error>) -> Void) {
        // canShare: this app can ask to share name, photo and email with the
        // store before its first reward there (server answers code "share_required")
        let body: [String: Any] = ["venueId": venueId, "offerId": offerId, "canShare": true]

        apiService.attestedRequest(
            endpoint: "rewards/redeem-offer",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RewardRedeemData>, APIError>) in
            switch result {
            case .success(let response):
                RewardsService.postBalanceChanged()
                self.storeActiveVoucher(response.data.voucher)
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// The customer agrees to share name, photo and email with this store
    /// (asked once per store, before the first reward there)
    func shareWithStore(venueId: String, completion: @escaping (Result<Void, APIError>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/share", method: .post, requiresAuth: true) {
            (result: Result<RewardsEnvelope<ShareWithStoreData>, APIError>) in
            completion(result.map { _ in () })
        }
    }

    // MARK: - Active voucher
    // The voucher outlives the voucher screen: users can dismiss it, use the
    // app, and reopen it from the Rewards page until the expiry passes.

    private var kActiveVoucher: String { "active_reward_voucher" }

    func storeActiveVoucher(_ voucher: RewardVoucher) {
        if let data = try? JSONEncoder().encode(voucher) {
            userDefaults.set(data, forKey: kActiveVoucher)
        }
    }

    /// Returns the stored voucher if it hasn't expired; clears it otherwise.
    func getActiveVoucher() -> RewardVoucher? {
        guard let data = userDefaults.data(forKey: kActiveVoucher),
              let voucher = try? JSONDecoder().decode(RewardVoucher.self, from: data) else {
            return nil
        }
        guard let expiry = voucher.expiryDate, expiry > Date() else {
            clearActiveVoucher()
            return nil
        }
        return voucher
    }

    func clearActiveVoucher() {
        userDefaults.removeObject(forKey: kActiveVoucher)
    }

    // MARK: - Browse offers (participating venues, saved + nearby)

    func getOffers(lat: Double? = nil, lng: Double? = nil, completion: @escaping (Result<RewardOffersData, Error>) -> Void) {
        // events=1: store events come back from nearby-events instead
        var endpoint = "rewards/offers?events=1"
        if let lat = lat, let lng = lng {
            endpoint += "&lat=\(lat)&lng=\(lng)"
        }

        apiService.request(
            endpoint: endpoint,
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RewardOffersData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Happening nearby (Specials tab)

    /// Concerts, games and shows near the user for the next two weeks
    /// (Ticketmaster, cached on the server). Empty when unavailable.
    func getNearbyEvents(lat: Double, lng: Double, completion: @escaping (Result<NearbyEventsData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/nearby-events?lat=\(lat)&lng=\(lng)",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<NearbyEventsData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// The Locals tab's search: Ticketmaster's listing for the words plus
    /// matching store events and library programs (2026-11-04)
    func searchNearbyEvents(query: String, lat: Double, lng: Double,
                            completion: @escaping (Result<NearbyEventSearchData, Error>) -> Void) {
        let q = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        apiService.request(
            endpoint: "rewards/nearby-events/search?q=\(q)&lat=\(lat)&lng=\(lng)",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<NearbyEventSearchData>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    // MARK: - Place-page rewards (venue offers + announcements on a place)

    /// Rewards data for a place's detail page. `data.venue == nil` means the
    /// place has no enrolled venue — the common case, not an error.
    /// `includeHistory`: also the caller's history here and the store's cover photo (Get Rewards)
    func getVenueByPlace(placeId: String, googlePlaceId: String? = nil, includeHistory: Bool = false,
                         completion: @escaping (Result<PlaceVenueData, Error>) -> Void) {
        let encodedId = placeId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? placeId
        let endpoint = "rewards/venues/by-place/\(encodedId)"
        var params: [String: String] = [:]
        if let googlePlaceId { params["googlePlaceId"] = googlePlaceId }
        if includeHistory { params["history"] = "1" }

        apiService.request(
            endpoint: endpoint,
            method: .get,
            queryParams: params.isEmpty ? nil : params,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<PlaceVenueData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Super-user: the store's codes for a place, minting its venue record
    /// when nobody has enrolled it yet. Idempotent, and the venue stays
    /// unowned so the business can still claim it.
    func enrollPlaceVenue(placeId: String, googlePlaceId: String? = nil, completion: @escaping (Result<EnrolledVenue, Error>) -> Void) {
        let encodedId = placeId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? placeId
        apiService.request(
            endpoint: "rewards/venues/from-place/\(encodedId)",
            method: .post,
            queryParams: googlePlaceId.map { ["googlePlaceId": $0] },
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<EnrolledVenue>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Claim a business from its place page. Works whether or not the place
    /// is enrolled in the sticker program — the contact info is emailed to
    /// the admin, who verifies and approves.
    func claimPlace(placeId: String, googlePlaceId: String? = nil, contactName: String? = nil, contactEmail: String? = nil, contactPhone: String? = nil, message: String? = nil, completion: @escaping (Result<VenueClaim, Error>) -> Void) {
        var body: [String: Any] = [:]
        if let googlePlaceId = googlePlaceId { body["googlePlaceId"] = googlePlaceId }
        if let contactName = contactName, !contactName.isEmpty { body["contactName"] = contactName }
        if let contactEmail = contactEmail, !contactEmail.isEmpty { body["contactEmail"] = contactEmail }
        if let contactPhone = contactPhone, !contactPhone.isEmpty { body["contactPhone"] = contactPhone }
        if let message = message, !message.isEmpty { body["message"] = message }

        apiService.request(
            endpoint: "rewards/places/\(placeId)/claim",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<ClaimResponseData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.claim))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Claim a business that no user has saved yet — the owner picks it from an
    /// Apple Maps search and we create the venue record + claim in one shot.
    /// Same human-verification flow as `claimPlace`.
    func claimBusiness(name: String, address: String, latitude: Double, longitude: Double, category: String? = nil, phone: String? = nil, website: String? = nil, applePoiCategory: String? = nil, contactName: String, contactEmail: String, contactPhone: String? = nil, message: String? = nil, completion: @escaping (Result<VenueClaim, Error>) -> Void) {
        var body: [String: Any] = [
            "name": name,
            "address": address,
            "lat": latitude,
            "lng": longitude,
            "contactName": contactName,
            "contactEmail": contactEmail
        ]
        if let category = category, !category.isEmpty { body["category"] = category }
        if let phone = phone, !phone.isEmpty { body["phone"] = phone }
        if let website = website, !website.isEmpty { body["website"] = website }
        if let applePoiCategory = applePoiCategory, !applePoiCategory.isEmpty { body["applePoiCategory"] = applePoiCategory }
        if let contactPhone = contactPhone, !contactPhone.isEmpty { body["contactPhone"] = contactPhone }
        if let message = message, !message.isEmpty { body["message"] = message }

        apiService.request(
            endpoint: "rewards/businesses/claim",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<ClaimResponseData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.claim))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Venue owner announcements

    func addAnnouncement(venueId: String, title: String, message: String, expiresAt: String? = nil, event: [String: Any]? = nil, alerted: ((StoreAlertResult?) -> Void)? = nil, completion: @escaping (Result<[VenueAnnouncement], Error>) -> Void) {
        var body: [String: Any] = ["title": title, "message": message]
        if let expiresAt = expiresAt { body["expiresAt"] = expiresAt }
        if let event = event { body["event"] = event }

        apiService.request(
            endpoint: "rewards/venues/\(venueId)/announcements",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueAnnouncementsData>, APIError>) in
            switch result {
            case .success(let response):
                alerted?(response.data.alerted)
                completion(.success(response.data.announcements))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Pass `clearExpiry: true` to remove an expiry date (sends an explicit null)
    /// `event`: a payload sets the event; `clearEvent` makes it a plain announcement again
    func updateAnnouncement(venueId: String, announcementId: String, title: String? = nil, message: String? = nil, expiresAt: String? = nil, clearExpiry: Bool = false, event: [String: Any]? = nil, clearEvent: Bool = false, completion: @escaping (Result<[VenueAnnouncement], Error>) -> Void) {
        var body: [String: Any] = [:]
        if clearEvent {
            body["event"] = NSNull()
        } else if let event = event {
            body["event"] = event
        }
        if let title = title { body["title"] = title }
        if let message = message { body["message"] = message }
        if clearExpiry {
            body["expiresAt"] = NSNull()
        } else if let expiresAt = expiresAt {
            body["expiresAt"] = expiresAt
        }

        apiService.request(
            endpoint: "rewards/venues/\(venueId)/announcements/\(announcementId)",
            method: .put,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueAnnouncementsData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.announcements))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func deleteAnnouncement(venueId: String, announcementId: String, completion: @escaping (Result<[VenueAnnouncement], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/announcements/\(announcementId)",
            method: .delete,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueAnnouncementsData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.announcements))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Ownership claims (super-user review)

    func listClaims(status: String = "pending", completion: @escaping (Result<[VenueClaim], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/claims?status=\(status)",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueClaimList>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.claims))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func approveClaim(claimId: String, completion: @escaping (Result<VenueClaim, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/claims/\(claimId)/approve",
            method: .post,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<ClaimResponseData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.claim))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func denyClaim(claimId: String, reason: String? = nil, completion: @escaping (Result<VenueClaim, Error>) -> Void) {
        var body: [String: Any] = [:]
        if let reason = reason, !reason.isEmpty { body["reason"] = reason }

        apiService.request(
            endpoint: "rewards/claims/\(claimId)/deny",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<ClaimResponseData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.claim))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Venue owner (self-service offers + earn rate)

    func getMyVenues(completion: @escaping (Result<[AdminVenue], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/my-venues",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<AdminVenueList>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.venues))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Venue managers (multi-user store management)

    /// The venue's team: billing owner + the managers they invited
    func getVenueManagers(venueId: String, completion: @escaping (Result<VenueManagersData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/managers",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueManagersData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Owner-only: invite another FavCircles account (by email) to manage the store
    func addVenueManager(venueId: String, email: String, completion: @escaping (Result<[VenueManager], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/managers",
            method: .post,
            body: ["email": email],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueManagerListData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.managers))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Owner removes any manager; a manager may remove themself
    func removeVenueManager(venueId: String, managerId: String, completion: @escaping (Result<[VenueManager], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/managers/\(managerId)",
            method: .delete,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueManagerListData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.managers))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Free owner tier: update the venue's business contact info
    func updateVenueInfo(venueId: String, contactName: String?, contactEmail: String?, completion: @escaping (Result<AdminVenue, Error>) -> Void) {
        var body: [String: Any] = [:]
        if let contactName = contactName { body["contactName"] = contactName }
        if let contactEmail = contactEmail { body["contactEmail"] = contactEmail }
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/info",
            method: .patch,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueInfoUpdateData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.venue))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Super-user: one store's full admin picture (owner, loyalty status,
    /// codes, claims, every counter)
    func getAdminVenueDetail(venueId: String, completion: @escaping (Result<AdminVenueDetail, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/admin",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<AdminVenueDetail>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func getVenueDashboard(venueId: String, completion: @escaping (Result<VenueDashboardData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/dashboard",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueDashboardData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Email the caller the ChatGPT/Claude connector setup guide (owners only)
    func emailAiSetup(completion: @escaping (Result<String, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/email-ai-setup",
            method: .post,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<EmailQRData>, APIError>) in
            completion(result.map { $0.data.emailedTo }.mapError { $0 as Error })
        }
    }

    func getVenueFollowers(venueId: String, completion: @escaping (Result<VenueFollowersData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/followers",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueFollowersData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    func getVenueSavers(venueId: String, completion: @escaping (Result<VenueSaversData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/savers",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueSaversData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    func getVenueActivity(venueId: String, completion: @escaping (Result<VenueActivityData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/activity",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueActivityData>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    // MARK: Storefront (owner)

    func fetchStorefront(venueId: String, completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/storefront", method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<VenueStorefront>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// The owner's choices about the store's website; replaced whole
    func updateStorefrontSite(venueId: String, site: StorefrontSite, completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/storefront/site", method: .put,
                           body: StoreSiteForm.body(site), requiresAuth: true) {
            (result: Result<RewardsEnvelope<VenueStorefront>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Whether the store's website shows its own design (written with an AI
    /// assistant) instead of the standard page
    func getSiteDesignStatus(venueId: String, completion: @escaping (Result<StoreSiteDesignStatus, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/site-design?html=0", method: .get, requiresAuth: true) {
            (result: Result<RewardsEnvelope<StoreSiteDesignStatus>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Back to the standard page; the design and its versions stay saved
    func resetSiteDesign(venueId: String, completion: @escaping (Result<StoreSiteDesignStatus, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/site-design/reset", method: .post, body: [:], requiresAuth: true) {
            (result: Result<RewardsEnvelope<StoreSiteDesignStatus>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    /// Each block is replaced whole — the editor holds the full list.
    func updateStorefrontActions(venueId: String, actions: StorefrontActions, completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        putStorefront(venueId: venueId, block: "actions", body: actions.asBody, completion: completion)
    }

    func updateStorefrontOfferings(venueId: String, offerings: StorefrontOfferings, completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        putStorefront(venueId: venueId, block: "offerings", body: offerings.asBody, completion: completion)
    }

    func updateStorefrontMenu(venueId: String, menu: StorefrontMenu, completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        putStorefront(venueId: venueId, block: "menu", body: menu.asBody, completion: completion)
    }

    /// A photo (or menu pages) → a draft for the editor; nothing is saved.
    /// `images` are JPEG data, already downsized (VenueScanController).
    /// `pdf`: a menu as a PDF instead of photos (2026-11-01)
    /// `url`: a menu read from the store's website (its menu page, PDF or photo, 2026-12-05)
    func scanVenue<Draft: Decodable>(venueId: String, kind: VenueScanKind, images: [Data], pdf: Data? = nil, url: String? = nil,
                                     completion: @escaping (Result<VenueScanResponse<Draft>, APIError>) -> Void) {
        var body: [String: Any] = ["kind": kind.rawValue]
        if let url { body["url"] = url } else if let pdf { body["pdf"] = pdf.base64EncodedString() } else { body["images"] = images.map { $0.base64EncodedString() } }
        apiService.request(endpoint: "rewards/venues/\(venueId)/scan", method: .post, body: body, requiresAuth: true) {
            (result: Result<VenueScanEnvelope<Draft>, APIError>) in
            completion(result.map { $0.data })
        }
    }

    func updateStorefrontGallery(venueId: String, photos: [StorefrontGalleryPhoto], completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        let body: [String: Any] = ["photos": photos.map { photo -> [String: Any] in ["photoId": photo.photoId, "url": photo.url, "caption": photo.caption ?? NSNull()] }]
        putStorefront(venueId: venueId, block: "gallery", body: body, completion: completion)
    }

    private func putStorefront(venueId: String, block: String, body: [String: Any], completion: @escaping (Result<VenueStorefront, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)/storefront/\(block)", method: .put, body: body, requiresAuth: true) {
            (result: Result<RewardsEnvelope<VenueStorefront>, APIError>) in
            completion(result.map { $0.data }.mapError { $0 as Error })
        }
    }

    func setVenueCoverPhoto(venueId: String, url: String?, completion: @escaping (Result<String?, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/cover-photo",
            method: .put,
            body: ["url": url ?? NSNull()],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueCoverPhotoData>, APIError>) in
            completion(result.map { $0.data.coverPhotoUrl }.mapError { $0 as Error })
        }
    }

    func addOffer(venueId: String, title: String, pointsCost: Int, alerted: ((StoreAlertResult?) -> Void)? = nil, completion: @escaping (Result<[RewardOffer], Error>) -> Void) {
        let body: [String: Any] = ["title": title, "pointsCost": pointsCost]

        apiService.request(
            endpoint: "rewards/venues/\(venueId)/offers",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueOffersData>, APIError>) in
            switch result {
            case .success(let response):
                alerted?(response.data.alerted)
                completion(.success(response.data.offers))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func updateOffer(venueId: String, offerId: String, title: String? = nil, pointsCost: Int? = nil, active: Bool? = nil, completion: @escaping (Result<[RewardOffer], Error>) -> Void) {
        var body: [String: Any] = [:]
        if let title = title { body["title"] = title }
        if let pointsCost = pointsCost { body["pointsCost"] = pointsCost }
        if let active = active { body["active"] = active }

        apiService.request(
            endpoint: "rewards/venues/\(venueId)/offers/\(offerId)",
            method: .put,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueOffersData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.offers))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Points for saving the store after a register scan; 0 turns it off
    func updateBonusPoints(venueId: String, field: String, points: Int, completion: @escaping (Result<VenueSettingsData, Error>) -> Void) {
        apiService.request(endpoint: "rewards/venues/\(venueId)", method: .patch, body: [field: points], requiresAuth: true) {
            (result: Result<RewardsEnvelope<VenueSettingsData>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Super-user demo rewards on or off (the store runs like a subscriber's for 7 days)
    func setLoyaltyDemo(venueId: String, on: Bool, completion: @escaping (Result<Void, Error>) -> Void) {
        struct DemoData: Codable { let demoUntil: String? }
        apiService.request(endpoint: "rewards/venues/\(venueId)/demo", method: .put, body: ["on": on], requiresAuth: true) {
            (result: Result<RewardsEnvelope<DemoData>, APIError>) in
            completion(result.map { _ in () }.mapError { $0 as Error })
        }
    }

    func updateEarnRate(venueId: String, earnRate: Int, completion: @escaping (Result<Int, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)",
            method: .patch,
            body: ["earnRate": earnRate],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueSettingsData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.earnRate))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Replaces the register QR code (old one stops working immediately);
    /// optionally binds a new points-per-purchase value to the fresh code.
    func rotateRegisterCode(venueId: String, earnRate: Int? = nil, completion: @escaping (Result<RotatedRegisterCode, Error>) -> Void) {
        var body: [String: Any] = [:]
        if let earnRate = earnRate { body["earnRate"] = earnRate }

        apiService.request(
            endpoint: "rewards/venues/\(venueId)/register-code",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RotatedRegisterCode>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    /// Super-user: publish (or refresh) the store's own App Clip cards in
    /// App Store Connect — one per code URL, with its name, points and cover.
    func syncAppClipExperiences(venueId: String, force: Bool = false, completion: @escaping (Result<AppClipSyncResult, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/app-clip-sync",
            method: .post,
            body: ["force": force],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<AppClipSyncResult>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Super-user: link a venue to its owner's account by email
    func assignVenueOwner(venueId: String, email: String, completion: @escaping (Result<String, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/owner",
            method: .post,
            body: ["email": email],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<VenueOwnerData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.ownerEmail))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Super user (in-app venue management)

    /// Callers waiting on the one rewards/me in flight (launch asked twice
    /// at once, 2026-11-03). Every caller still gets its own answer.
    private var rewardsProfileWaiters: [(Result<RewardsProfile, Error>) -> Void] = []
    private let rewardsProfileLock = NSLock()

    func getRewardsProfile(completion: @escaping (Result<RewardsProfile, Error>) -> Void) {
        rewardsProfileLock.lock()
        let alreadyAsking = !rewardsProfileWaiters.isEmpty
        rewardsProfileWaiters.append(completion)
        rewardsProfileLock.unlock()
        guard !alreadyAsking else { return }
        apiService.request(
            endpoint: "rewards/me",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { [weak self] (result: Result<RewardsEnvelope<RewardsProfile>, APIError>) in
            guard let self else { return }
            self.rewardsProfileLock.lock()
            let waiters = self.rewardsProfileWaiters
            self.rewardsProfileWaiters = []
            self.rewardsProfileLock.unlock()
            let answer: Result<RewardsProfile, Error> = result.map(\.data).mapError { $0 as Error }
            waiters.forEach { $0(answer) }
        }
    }

    func createVenue(_ draft: VenueDraft, completion: @escaping (Result<CreatedVenue, Error>) -> Void) {
        var body: [String: Any] = [
            "venueName": draft.venueName,
            "placeName": draft.venueName,
            "placeAddress": draft.placeAddress,
            "category": draft.category
        ]
        if let contactName = draft.contactName, !contactName.isEmpty {
            body["contactName"] = contactName
        }
        if let contactEmail = draft.contactEmail, !contactEmail.isEmpty {
            body["contactEmail"] = contactEmail
        }
        if let lat = draft.latitude, let lng = draft.longitude {
            body["location"] = ["lat": lat, "lng": lng]
        }
        body["offers"] = draft.offers.map { ["title": $0.title, "pointsCost": $0.pointsCost] }

        apiService.request(
            endpoint: "rewards/venues",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<CreatedVenue>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func listVenues(completion: @escaping (Result<[AdminVenue], Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<AdminVenueList>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.venues))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func emailVenueQR(venueId: String, completion: @escaping (Result<String, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/email-qr",
            method: .post,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<EmailQRData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.emailedTo))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func setSuperUser(email: String, isSuperUser: Bool, completion: @escaping (Result<String, Error>) -> Void) {
        let body: [String: Any] = ["email": email, "isSuperUser": isSuperUser]

        apiService.request(
            endpoint: "rewards/superusers",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<SetSuperUserData>, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.data.message))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Pending sticker code (scanned while logged out)

    func savePendingStickerCode(_ code: String) {
        userDefaults.set(code, forKey: kPendingStickerCode)
    }

    func getPendingStickerCode() -> String? {
        return userDefaults.string(forKey: kPendingStickerCode)
    }

    func clearPendingStickerCode() {
        userDefaults.removeObject(forKey: kPendingStickerCode)
    }

    // MARK: - Share attribution
    // When the user opens a shared place link (circles://place/<id>?ref=<userId>),
    // remember who shared it. If the user then adds that place, the sharer's id
    // rides along on the create request so the backend can credit them.

    func storeShareAttribution(googlePlaceId: String?, refUserId: String) {
        guard let googlePlaceId = googlePlaceId, !googlePlaceId.isEmpty else { return }
        guard refUserId != AuthService.shared.getUserId() else { return }
        var stored = userDefaults.dictionary(forKey: kShareAttribution) as? [String: [String: Any]] ?? [:]
        stored[googlePlaceId] = ["refUserId": refUserId, "storedAt": Date().timeIntervalSince1970]
        userDefaults.set(stored, forKey: kShareAttribution)
    }

    func consumeShareAttribution(forGooglePlaceId googlePlaceId: String?) -> String? {
        guard let googlePlaceId = googlePlaceId,
              var stored = userDefaults.dictionary(forKey: kShareAttribution) as? [String: [String: Any]],
              let entry = stored[googlePlaceId],
              let refUserId = entry["refUserId"] as? String,
              let storedAt = entry["storedAt"] as? TimeInterval else {
            return nil
        }

        stored.removeValue(forKey: googlePlaceId)
        userDefaults.set(stored, forKey: kShareAttribution)

        guard Date().timeIntervalSince1970 - storedAt < shareAttributionTTL else { return nil }
        return refUserId
    }
}

// MARK: - Response Models

/// The store's own website design, as much as the app needs: is it showing
struct StoreSiteDesignStatus: Codable {
    let custom: Bool
}

struct RewardsEnvelope<T: Codable>: Codable {
    let success: Bool
    let data: T
}

struct ShareWithStoreData: Codable { let shared: Bool }

struct RewardScanData: Codable {
    /// Where the store is saved (window scans), for "Show me"
    struct SavedPlace: Codable { let placeId: String; let circleId: String? }
    let savedPlace: SavedPlace?
    let kind: String // "window" | "register"
    let venue: RewardVenue
    let awarded: RewardAward?
    let alreadySaved: Bool?
    let alreadyEarnedToday: Bool?
    /// The phone was clearly away from the store: no points
    let notAtStore: Bool?
    /// Location is off for FavCircles: no points until it's on (2026-12-05)
    var locationOff: Bool? = nil
    /// The store took this customer off its rewards
    let removedFromRewards: Bool?
    /// Register scans while the store's Business plan has lapsed earn nothing
    let loyaltyPaused: Bool?
    /// With loyaltyPaused: "not_started" (the owner never subscribed) or "paused"
    let loyaltyState: String?
    /// Store points for saving the place (server setting; 50 from older servers)
    let saveBonusPoints: Int?
    /// The owner's points for saving the store; 0 while the store's rewards aren't live
    var saveBonus: Int { saveBonusPoints ?? 0 }
    let balance: Int
    /// Points held at the scanned venue — the spendable balance there
    let venueBalance: Int?
    let offers: [RewardOffer]?
    /// Points one register scan awards here (live stores only, 2026-10-29)
    let earnRate: Int?
    /// Whether the store's loyalty program runs yet; nil from older servers
    let loyaltyLive: Bool?
    /// A flyer's coupon (2026-11-14): claimed by a window scan with ?c=, or
    /// opened as a counter ticket by the register scan. Lenient: never sinks the scan.
    @LenientlyDecoded var coupon: ScanCouponResult?
    /// The store's line, while it takes one (2026-12-04): the scan is what
    /// lets them join for the next hour. Lenient: never sinks the scan.
    @LenientlyDecoded var waitlist: ScanWaitlist?
    /// Their open spot there, if they're already in line
    @LenientlyDecoded var myWaitlist: WaitlistEntry?
    /// Paid visits here, this one included (2026-12-08); nil from older servers
    var visits: Int? = nil
    /// "Visit 12", from the third visit on; the server's words
    var visitLine: String? = nil
    /// "Now at Port Coffee: Pumpkin latte is back": the store's newest
    /// announcement, where its rewards are live; the server's words
    var specialLine: String? = nil

    /// The scan in the store's own terms: balance here, and the next reward
    var rewardDetails: RewardsAvailability.Details {
        RewardsAvailability.Details(venueName: venue.venueName, earnRate: earnRate, venueBalance: venueBalance ?? balance,
                                    offers: (offers ?? []).filter { $0.active != false }
                                        .map { RewardsAvailability.Offer(title: $0.title, pointsCost: $0.pointsCost) })
    }
}

/// Per-store loyalty: one shop's slice of the user's points. Points are
/// earned and spent per shop — the account-wide `balance` is display only.
struct RewardVenueBalance: Codable {
    let venueId: String
    let venueName: String
    let points: Int
    /// The store's place record, so the row can open the store's page
    let globalPlaceId: String?
    /// What points buy at this store, cheapest first, and how many a visit
    /// earns: the card's progress bar (2026-11-02; nil from older servers)
    let offers: [BalanceOffer]?
    let earnRate: Int?

    struct BalanceOffer: Codable {
        let title: String
        let pointsCost: Int
    }

    /// The reward this balance is working toward (or can take now)
    var nextReward: RewardsAvailability.NextReward? {
        guard let offers, !offers.isEmpty else { return nil }
        return RewardsAvailability.nextReward(RewardsAvailability.Details(
            venueName: venueName, earnRate: earnRate, venueBalance: points,
            offers: offers.map { RewardsAvailability.Offer(title: $0.title, pointsCost: $0.pointsCost) }))
    }
}

struct RewardVenue: Codable {
    let venueId: String
    let venueName: String
    let placeName: String?
    let placeAddress: String?
    let category: String?
    let googlePlaceId: String?
    let globalPlaceId: String?
    let location: RewardCoordinate?
    /// The generic "Join FavCircles" code's demo record: not a store to save (2026-11-09)
    var genericJoin: Bool? = nil
}

struct RewardCoordinate: Codable {
    let lat: Double
    let lng: Double
}

struct RewardAward: Codable {
    let type: String
    let points: Int
    /// Part of `points` that a store automation promised (win-back, birthday)
    let bonus: Int?
}

struct RewardOffer: Codable {
    let offerId: String
    let title: String
    let pointsCost: Int
    let active: Bool?
}

struct RewardSaveData: Codable {
    let awarded: RewardAward?
    let alreadyAwarded: Bool?
    let balance: Int
    let venueBalance: Int?
}

struct RewardBalanceData: Codable {
    let balance: Int
    let venueBalances: [RewardVenueBalance]?
    let events: [RewardEventItem]
}

struct RewardEventItem: Codable {
    let id: String
    let type: String
    let points: Int
    let venueName: String?
    let offerTitle: String?
    let createdAt: String

    var displayTitle: String {
        switch type {
        case "sticker_signup": return "Joined via sticker\(venueSuffix)"
        case "sticker_save": return "Saved\(venueSuffix)"
        case "venue_visit": return "Purchase\(venueSuffix)"
        case "share_conversion": return "Friend added your shared place"
        case "redemption": return "Redeemed \(offerTitle ?? "offer")\(venueSuffix)"
        case "redemption_refund": return "Points back: \(offerTitle ?? "reward") wasn\u{2019}t given in time\(venueSuffix)"
        default: return type
        }
    }

    private var venueSuffix: String {
        guard let venueName = venueName, !venueName.isEmpty else { return "" }
        return " — \(venueName)"
    }
}

struct RewardVoucher: Codable, Equatable {
    let voucherCode: String
    let offerTitle: String
    let pointsCost: Int
    let venueName: String
    let expiresAt: String
    /// Server ticket id for "Given" (2026-11-01); nil from older servers
    let voucherId: String?
    let venueId: String?
    /// "issued" | "given" | "expired"
    var status: String?
    var givenAt: String?
    /// A coupon's ticket (2026-11-14): no points, and the store's online code if it has one
    var couponId: String? = nil
    var onlineCode: String? = nil

    /// A coupon's ticket costs no points
    var isCoupon: Bool { couponId != nil || pointsCost == 0 }

    var expiryDate: Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: expiresAt) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: expiresAt)
    }
}

struct RewardRedeemData: Codable {
    let voucher: RewardVoucher
    let balance: Int
    /// Points remaining at the venue the offer was redeemed at
    let venueBalance: Int?
    let venueBalances: [RewardVenueBalance]?
}

// MARK: - Browse offers models

struct RewardOffersData: Codable {
    let venues: [OfferVenue]
    let balance: Int
    let venueBalances: [RewardVenueBalance]?

    /// Spendable points at one shop (per-store loyalty)
    func points(at venueId: String) -> Int {
        venueBalances?.first(where: { $0.venueId == venueId })?.points ?? 0
    }
}

struct OfferVenue: Codable {
    let venueId: String
    let venueName: String
    let placeName: String?
    let placeAddress: String?
    let category: String?
    let googlePlaceId: String?
    let globalPlaceId: String?
    let location: RewardCoordinate?
    let earnRate: Int?
    let savedByUser: Bool?
    let photoUrl: String?
    let distanceMeters: Double?
    /// Online-only brand venue — no map presence; show "Online store" instead
    /// of a distance
    let isVirtual: Bool?
    let offers: [RewardOffer]
    let announcements: [VenueAnnouncement]?
    /// Storefront reads include whether the loyalty program is currently live
    let loyaltyLive: Bool?

    var distanceDisplay: String? {
        guard let meters = distanceMeters else { return nil }
        let miles = meters / 1609.34
        if miles < 0.1 { return "nearby" }
        return String(format: "%.1f mi", miles)
    }
}

// MARK: - Happening nearby models

struct NearbyEventsData: Codable {
    let events: [NearbyEvent]
    /// Nearest farmers markets (USDA directory); absent from older servers
    let markets: [FarmersMarket]?
    /// "Events from Ticketmaster and … · Farmers markets from …"
    let attribution: String?
}

/// The Locals tab's search answer. `nearby == false`: nothing within
/// 100 miles, so the Ticketmaster rows are from anywhere.
struct NearbyEventSearchData: Codable {
    let query: String?
    let events: [NearbyEvent]
    let nearby: Bool?
    let attribution: String?
}

/// One thing happening near the user: a store's event on FavCircles, a
/// free library program, or a Ticketmaster show. Dates are the venue's own
/// local date and time ("2026-10-18", "20:00:00").
struct NearbyEvent: Codable, Equatable {
    let id: String
    /// "store", "library", "ticketmaster"
    let source: String?
    /// The store's or library's name, or "Ticketmaster"
    let sourceName: String?
    let name: String
    /// A store's details, or a library program's description
    let message: String?
    let startLocalDate: String
    let startLocalTime: String?
    let venueName: String?
    let venueAddress: String?
    let city: String?
    let lat: Double?
    let lng: Double?
    let distanceMeters: Double?
    let category: String?
    let imageUrl: String?
    let url: String
    let priceMin: Double?
    let priceMax: Double?
    let currency: String?
    let isFree: Bool?
    /// Store events: the venue, to open its place page
    let venueId: String?
    let globalPlaceId: String?
    let googlePlaceId: String?

    var isStoreEvent: Bool { source == "store" }
}

/// A farmers market near the user (USDA directory). No days or hours: the
/// directory doesn't keep them reliably.
struct FarmersMarket: Codable {
    let id: String
    let name: String
    let address: String?
    let directions: String?
    let lat: Double
    let lng: Double
    let distanceMeters: Double?
    let acceptsSnap: Bool?
    let organic: Bool?
    /// From Google, looked up once per market on the server (2026-10-17)
    let googlePlaceId: String?
    let photoUrl: String?
    let website: String?
    /// "Sat 8 AM–1 PM" / "Tue, Thu 3–7 PM · Sat 8 AM–1 PM"
    let hoursSummary: String?
    let openingHours: [OpeningHour]?
}

// MARK: - Place-page venue models (offers + announcements shown on a place)

/// Rewards data for one place's page. `venue == nil` means the place has no
/// enrolled venue — the whole rewards section should be hidden.
struct PlaceVenueData: Codable {
    let venue: PlaceVenue?
    /// Whether a register scan earns here right now — false while the
    /// owner's subscription has lapsed. nil from servers before 2026-09-28.
    let rewardsLive: Bool?
    let offers: [RewardOffer]?
    let announcements: [VenueAnnouncement]?
    let balance: Int?
    /// Points held at THIS venue — what offers here are actually paid with
    let venueBalance: Int?
    /// The caller's open order-ahead order at this store, if any: the page
    /// shows a "Your order" row that opens its status (2026-10-28). Lenient:
    /// a shape this build doesn't know leaves the row out, not the card.
    @LenientlyDecoded var myOrder: StoreOrder?
    /// All of them, newest first: two orders at one store never hide each other
    @LenientlyDecoded var myOrders: [StoreOrder]?
    /// The caller's open spot in the store's waitlist, if any (2026-11-09)
    @LenientlyDecoded var myWaitlist: WaitlistEntry?
    /// Joining takes a scan of the store's code in the last hour (2026-12-04);
    /// false = the page says to scan instead of offering Join. nil (older
    /// servers) = offer Join, the server decides.
    @LenientlyDecoded var waitlistCanJoin: Bool?
    /// Bring a friend: the store's offer and the caller's invite link, while it's on (2026-11-09)
    @LenientlyDecoded var referral: StoreReferral?
    /// The store's own widget, when it has a live one: the ⋯ menu offers
    /// "Add <store> Widget" or "Open <store> Widget" (2026-12-01)
    @LenientlyDecoded var storeWidget: PlaceStoreWidget?
    /// Coupons the caller claimed here that are still open (2026-11-14)
    @LenientlyDecoded var myCoupons: [StoreCoupon]?
    let isOwner: Bool?
    // Present only when isOwner: whether the owner has the Business tier
    // (false drives the in-place "Upgrade to Business" teaser)
    let ownerPremium: Bool?
    /// Present only when isOwner: headline counters for the inline stat strip
    let ownerStats: VenueOwnerStats?
    let claim: PlaceVenueClaim?
    /// Super-users only: the place page offers "Store Admin" (was "Print Store QR Codes"),
    /// whether the store is enrolled yet or not (2026-10-28)
    let canPrintCodes: Bool?
    /// Menu / money buttons / gallery. nil when the owner has set nothing;
    /// the paid blocks are already stripped server-side when the store's
    /// subscription isn't live, so the view renders whatever arrives.
    let storefront: VenueStorefront?
    /// The caller's own history here, when asked for (Get Rewards, 2026-11-02)
    @LenientlyDecoded var myHistory: VenueRewardHistory?
    /// "approve" or "auto" when a delivery order's receipt earns here; the
    /// store card offers "Send your receipt" (2026-11-06)
    var deliveryReceipts: String? = nil

    var takesDeliveryReceipts: Bool { rewardsLive != false && (deliveryReceipts == "approve" || deliveryReceipts == "auto") }
}

/// A store's own widget, as its place page knows it
struct PlaceStoreWidget: Codable, Equatable {
    let widgetId: String
    let title: String
    let added: Bool?
}

/// A customer's visits, points and latest moves at one store
struct VenueRewardHistory: Codable, Equatable {
    struct Row: Codable, Equatable {
        let at: String?
        /// Signed: +25 earned, -100 spent
        let points: Int
        /// "earn" | "redeem" | "expired" | "refund"
        let kind: String
        let title: String
    }
    let visits: Int
    let earned: Int
    let redeemed: Int
    let firstAt: String?
    let lastVisitAt: String?
    let recent: [Row]
}

// MARK: - Storefront (menu, buttons, gallery)

struct VenueStorefront: Codable {
    /// "Menu", "Services", "Products", "Rooms" — decided by the server from
    /// the venue's category so the client never learns that rule.
    let offeringsLabel: String
    let offerings: StorefrontOfferings?
    /// The full menu (sections of items); nil or empty when there's none
    let menu: StorefrontMenu?
    /// Order ahead from the menu (pay at pickup): for customers, present only
    /// while it's on; for the owner, the setting
    let ordering: StoreOrdering?
    /// The store's waitlist, present while it's on and the plan is live (2026-11-09)
    var waitlist: StoreWaitlist? = nil
    let actions: StorefrontActions?
    let gallery: [StorefrontGalleryPhoto]
    /// The store's web page (order.favcircles.com/<slug>), owner view only;
    /// nil until the server has minted one (online-only stores never)
    let orderingPage: StorefrontOrderingPage?
    /// The owner's choices about that page, and what there is to choose from
    /// (owner view only; nil from a server without them)
    var site: StorefrontSite? = nil
    var siteOptions: StorefrontSiteOptions? = nil

    enum CodingKeys: String, CodingKey { case offeringsLabel, offerings, menu, ordering, actions, gallery, orderingPage, site, siteOptions, waitlist }
    init(offeringsLabel: String, offerings: StorefrontOfferings?, menu: StorefrontMenu? = nil, ordering: StoreOrdering? = nil,
         actions: StorefrontActions?, gallery: [StorefrontGalleryPhoto], orderingPage: StorefrontOrderingPage? = nil) {
        self.offeringsLabel = offeringsLabel; self.offerings = offerings; self.menu = menu; self.ordering = ordering
        self.actions = actions; self.gallery = gallery; self.orderingPage = orderingPage
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        offeringsLabel = (try? c.decode(String.self, forKey: .offeringsLabel)) ?? "Menu"
        offerings = try? c.decodeIfPresent(StorefrontOfferings.self, forKey: .offerings)
        menu = try? c.decodeIfPresent(StorefrontMenu.self, forKey: .menu)
        ordering = try? c.decodeIfPresent(StoreOrdering.self, forKey: .ordering)
        actions = try? c.decodeIfPresent(StorefrontActions.self, forKey: .actions)
        gallery = (try? c.decode([StorefrontGalleryPhoto].self, forKey: .gallery)) ?? []
        orderingPage = try? c.decodeIfPresent(StorefrontOrderingPage.self, forKey: .orderingPage)
        site = try? c.decodeIfPresent(StorefrontSite.self, forKey: .site)
        siteOptions = try? c.decodeIfPresent(StorefrontSiteOptions.self, forKey: .siteOptions)
        // Never read before 2026-12-04, so the place page's "Join the line"
        // never showed: the custom decoder skipped the key
        waitlist = try? c.decodeIfPresent(StoreWaitlist.self, forKey: .waitlist)
    }
}

/// How the owner wants the store's website to read (Wes, 2026-12-04): a line
/// of their own under the name, a sentence under that, the sections left
/// out, and the one that comes first
struct StorefrontSite: Codable, Equatable {
    var headline: String?
    var tagline: String?
    var hide: [String]
    var first: String?

    init(headline: String? = nil, tagline: String? = nil, hide: [String] = [], first: String? = nil) {
        self.headline = headline; self.tagline = tagline; self.hide = hide; self.first = first
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        headline = try? c.decodeIfPresent(String.self, forKey: .headline)
        tagline = try? c.decodeIfPresent(String.self, forKey: .tagline)
        hide = (try? c.decode([String].self, forKey: .hide)) ?? []
        first = try? c.decodeIfPresent(String.self, forKey: .first)
    }
}

/// The sections a page has and the ones that can lead it; the server names them
struct StorefrontSiteOptions: Codable, Equatable {
    struct Option: Codable, Equatable {
        let key: String
        let label: String
    }
    let sections: [Option]
    let first: [Option]
    var maxHeadline: Int? = nil
    var maxTagline: Int? = nil
}

/// A store's public ordering page: its address (slug) and full URL
struct StorefrontOrderingPage: Codable, Equatable {
    let slug: String
    let url: String
}

struct StorefrontOfferings: Codable {
    var link: String?
    var files: [StorefrontFile]
    var featured: [StorefrontFeaturedItem]

    enum CodingKeys: String, CodingKey { case link, files, featured }
    init(link: String? = nil, files: [StorefrontFile] = [], featured: [StorefrontFeaturedItem] = []) {
        self.link = link; self.files = files; self.featured = featured
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        link = try? c.decodeIfPresent(String.self, forKey: .link)
        files = (try? c.decode([StorefrontFile].self, forKey: .files)) ?? []
        featured = (try? c.decode([StorefrontFeaturedItem].self, forKey: .featured)) ?? []
    }
    var isEmpty: Bool { (link ?? "").isEmpty && files.isEmpty && featured.isEmpty }
    var asBody: [String: Any] {
        [
            "link": link ?? NSNull(),
            "files": files.map { file -> [String: Any] in ["url": file.url, "kind": file.kind, "label": file.label ?? NSNull()] },
            "featured": featured.map { item -> [String: Any] in
                ["itemId": item.itemId, "name": item.name, "price": item.price ?? NSNull(),
                 "description": item.description ?? NSNull(), "photoUrl": item.photoUrl ?? NSNull(), "tags": item.tags]
            }
        ]
    }
}

struct StorefrontFile: Codable {
    var url: String
    /// "pdf" or "image"
    var kind: String
    var label: String?
}

struct StorefrontFeaturedItem: Codable {
    var itemId: String
    var name: String
    var price: String?
    var description: String?
    var photoUrl: String?
    var tags: [String]

    enum CodingKeys: String, CodingKey { case itemId, name, price, description, photoUrl, tags }
    init(itemId: String = "item_\(Int(Date().timeIntervalSince1970 * 1000))", name: String, price: String? = nil,
         description: String? = nil, photoUrl: String? = nil, tags: [String] = []) {
        self.itemId = itemId; self.name = name; self.price = price; self.description = description; self.photoUrl = photoUrl; self.tags = tags
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        itemId = (try? c.decode(String.self, forKey: .itemId)) ?? UUID().uuidString
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        price = try? c.decodeIfPresent(String.self, forKey: .price)
        description = try? c.decodeIfPresent(String.self, forKey: .description)
        photoUrl = try? c.decodeIfPresent(String.self, forKey: .photoUrl)
        tags = (try? c.decode([String].self, forKey: .tags)) ?? []
    }
}

struct StorefrontActions: Codable {
    var reserve: String?
    var order: String?
    var catering: String?
    var book: String?
    /// Their online menu: the place page's Menu button (2026-11-06)
    var menu: String?
    /// Automatic place-page buttons the owner turned off: "delivery", "reserve", "ride"
    var hide: [String]?

    /// The money buttons in display order, with the label each wears (the
    /// menu link is the place page's Menu button, not one of these).
    var buttons: [(key: String, title: String, icon: String, url: String)] {
        [("reserve", "Reserve", "calendar.badge.clock", reserve),
         ("order", "Order", "bag", order),
         ("catering", "Catering", "fork.knife", catering),
         ("book", "Book", "calendar", book)]
            .compactMap { key, title, icon, url in
                guard let url, !url.isEmpty else { return nil }
                return (key, title, icon, url)
            }
    }
    var asBody: [String: Any] {
        ["reserve": reserve ?? NSNull(), "order": order ?? NSNull(), "catering": catering ?? NSNull(), "book": book ?? NSNull(),
         "menu": menu ?? NSNull(), "hide": hide ?? []]
    }
}

struct StorefrontGalleryPhoto: Codable {
    var photoId: String
    var url: String
    var caption: String?
}


struct VenueOwnerStats: Codable {
    let saves: Int
    let visits: Int
    let scans: Int
    let redemptions: Int
    /// Order ahead is on for this store (the owner bar leads with orders)
    var orderingEnabled: Bool? = nil
    /// Orders waiting to be accepted
    var newOrders: Int? = nil
}

struct PlaceVenue: Codable {
    let venueId: String
    let venueName: String
    let placeName: String?
    let placeAddress: String?
    let category: String?
    let googlePlaceId: String?
    let globalPlaceId: String?
    let location: RewardCoordinate?
    let earnRate: Int?
    /// The store's cover photo; sent only with ?history=1 (Get Rewards' header)
    var coverPhotoUrl: String? = nil
}

struct PlaceVenueClaim: Codable {
    let canClaim: Bool
    let myClaimStatus: String? // "pending" | "approved" | "denied" | nil
}

struct VenueAnnouncement: Codable {
    let announcementId: String
    let title: String
    let message: String
    let expiresAt: String?
    let createdAt: String?
    /// Set when the post is an event ("Live music Friday 7 PM")
    let event: AnnouncementEvent?
    /// Who the post reached when it went (2026-11-14); nil for edits-only posts and older servers
    @LenientlyDecoded var alerted: StoreAlertReach?

    var expiryDate: Date? {
        guard let expiresAt = expiresAt else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: expiresAt) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: expiresAt)
    }

    var isExpired: Bool {
        guard let expiry = expiryDate else { return false }
        return expiry <= Date()
    }
}

/// When a store's event happens. `localDate`/`localTime` are the store's own
/// clock ("2026-10-17", "19:00:00"); `startsAt`/`endsAt` are UTC.
struct AnnouncementEvent: Codable, Equatable {
    let startsAt: String
    let endsAt: String?
    let localDate: String
    let localTime: String?
    let isFree: Bool?

    var startDate: Date? { Self.parse(startsAt) }
    var endDate: Date? { endsAt.flatMap(Self.parse) }

    private static func parse(_ text: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)
    }
}

/// What a post reached when it was made (server: rememberReach)
struct StoreAlertReach: Codable, Equatable {
    let audience: Int?
    let sent: Int
    let at: String?
}

struct VenueAnnouncementsData: Codable {
    let announcements: [VenueAnnouncement]
    /// Who a NEW post alerted (absent on edits and deletes)
    let alerted: StoreAlertResult?
}

// MARK: - Ownership claim models

struct VenueClaim: Codable {
    let claimId: String
    let venueId: String?   // nil for claims on places not yet in the sticker program
    let venueName: String?
    let userId: String
    let userEmail: String?
    let userDisplayName: String?
    let message: String?
    // Contact info the claimer entered — the admin's verification channel
    let contactName: String?
    let contactEmail: String?
    let contactPhone: String?
    let placeName: String?
    let placeAddress: String?
    let status: String
    let denialReason: String?
    let createdAt: String?
}

struct VenueClaimList: Codable {
    let claims: [VenueClaim]
    let count: Int
}

struct ClaimResponseData: Codable {
    let claim: VenueClaim
}

// MARK: - Super user & venue owner models

struct RewardsProfile: Codable {
    let isSuperUser: Bool
    let ownsVenues: Bool?
    // FavCircles Business subscription (or superuser/manual override) — gates
    // owner tools client-side; the server enforces regardless
    let ownerPremium: Bool?
    // Brand storefront configured on this account
    let hasStorefront: Bool?
    let email: String?
}

struct VenueOffersData: Codable {
    let offers: [RewardOffer]
    /// Who a NEW offer alerted (absent on edits)
    let alerted: StoreAlertResult?
}

struct VenueSettingsData: Codable {
    let venueId: String
    let earnRate: Int
    let savePoints: Int?
}

/// What the App Clip card sync did: which code URLs were (re)published, or why it skipped.
struct AppClipSyncResult: Codable {
    struct Experience: Codable {
        let id: String?
        let link: String?
        let status: String?
        let syncedAt: String?
    }
    let changed: [String]?
    let skipped: String?
    let experiences: [String: Experience]?
}

struct RotatedRegisterCode: Codable {
    let venueId: String
    let registerCode: String
    let registerCardUrl: String
    let earnRate: Int
}

struct VenueOwnerData: Codable {
    let venueId: String
    let ownerEmail: String
}

struct VenueDraft {
    var venueName: String
    var placeAddress: String
    var category: String
    var contactName: String?
    var contactEmail: String?
    var latitude: Double?
    var longitude: Double?
    var offers: [VenueOfferDraft]
}

struct VenueOfferDraft {
    let title: String
    let pointsCost: Int
}

struct CreatedVenue: Codable {
    let venueId: String
    let venueName: String
    let windowCode: String
    let registerCode: String
    let windowStickerUrl: String
    let registerCardUrl: String
    let emailSent: Bool
    let emailedTo: String?
}

/// POST rewards/venues/from-place: the store's venue, and whether this call made it
struct EnrolledVenue: Codable {
    let created: Bool
    let venue: AdminVenue
}

struct AdminVenueList: Codable {
    let venues: [AdminVenue]
    let count: Int
}

struct VenueInfoUpdateData: Codable {
    let venue: AdminVenue
}

struct AdminVenue: Codable {
    let venueId: String
    let venueName: String
    let placeAddress: String?
    let contactName: String?
    let contactEmail: String?
    // Exact URL encoded in the printed window sticker (for in-app QR display)
    let windowStickerUrl: String?
    let windowCode: String
    let registerCode: String
    let active: Bool?
    let stats: AdminVenueStats?
    // Present in /my-venues (and full docs from /venues); optional so older
    // response shapes still decode
    let earnRate: Int?
    /// Owner-set points for saving the store after a register scan (2026-10-30)
    let savePoints: Int?
    let offers: [RewardOffer]?
    let announcements: [VenueAnnouncement]?
    // Place identity, for jumping from the manage hub to the public place page
    let googlePlaceId: String?
    let globalPlaceId: String?
    // Whether the Business subscription covers THIS venue (subscriptions are
    // per-store). Present in /my-venues; optional so older shapes decode.
    /// The store widget's free 90 days (ISO end) while they unlock loyalty
    /// setup: offers, announcements, earn rate, register card, codes (2026-11-30)
    var storeWidgetLoyaltyUntil: String? = nil
    let ownerPremium: Bool?
    // Online-only brand store — no physical location, never on a map
    let isVirtual: Bool?
    // Team: the billing owner + managers they invited. isPrimaryOwner says
    // whether the CURRENT user is the billing owner (drives the add/remove
    // managers UI; the server enforces regardless).
    let ownerUserId: String?
    let managerUserIds: [String]?
    let isPrimaryOwner: Bool?
    /// Order ahead: on for this store, and orders waiting to be accepted
    /// (the profile's store icon badge and Manage Store's Orders row)
    var orderingEnabled: Bool? = nil
    var newOrders: Int? = nil
    /// The generic "Join FavCircles" code (JOINUS): not a store
    var genericJoin: Bool? = nil
    /// Delivery receipts for points: "off" | "approve" | "auto", and how
    /// many wait for the team (2026-11-06)
    var deliveryReceipts: String? = nil
    var pendingReceipts: Int? = nil
    /// Automatic nudges: win-back / birthday / almost there (2026-11-09)
    var automations: StoreAutomations? = nil
    /// The waitlist's setting (2026-11-09)
    var waitlist: StoreWaitlist? = nil
    /// Bring a friend: the referral points (2026-11-09)
    var referrals: StoreReferralSettings? = nil
    /// The store's own website (<slug>.favcircles.com or its own domain); nil until it has a slug
    var websiteUrl: String? = nil
    /// What the owner said matters most (StoreOwnerGoal ids, 2026-12-12)
    var ownerGoals: [String]? = nil
}

// MARK: - Super-user store page

struct AdminVenueDetail: Codable {
    let venue: AdminVenueDetailVenue
    let loyalty: AdminVenueLoyalty
    let owner: AdminVenueAccount?
    let managers: [AdminVenueAccount]
    let pendingClaims: [AdminVenueClaim]
    let stats: AdminVenueDetailStats
    let thisMonth: AdminVenueMonthStats
    let storefront: AdminVenueStorefrontCounts
    /// The store's own widget, when it has one (the switch beside Demo rewards)
    var storeWidget: AdminVenueStoreWidget? = nil
}

struct AdminVenueStoreWidget: Codable {
    let enabled: Bool
    let slug: String
    let freeUntil: String?
    let loyaltyLive: Bool?
}

struct AdminVenueDetailVenue: Codable {
    let venueId: String
    let venueName: String
    let placeAddress: String?
    let category: String?
    let contactName: String?
    let contactEmail: String?
    let googlePlaceId: String?
    let globalPlaceId: String?
    let isVirtual: Bool?
    /// The generic "Join FavCircles" code (JOINUS): NFC stickers for any collateral
    var genericJoin: Bool? = nil
    let windowCode: String
    let registerCode: String
    let windowStickerUrl: String?
    let registerCardUrl: String?
    let ownerUserId: String?
    let managerUserIds: [String]?
    let earnRate: Int?
    let savePoints: Int?
    let offers: [RewardOffer]?
    let announcements: [VenueAnnouncement]?
    let active: Bool?
    let createdAt: String?
}

struct AdminVenueLoyalty: Codable {
    let active: Bool
    /// comp | owner_premium | lapsed | no_owner | none
    let reason: String
    let comped: Bool?
    let compedUntil: String?
    let compReason: String?
    /// A super-user demo runs until then (nil = off)
    var demoUntil: String? = nil
}

struct AdminVenueAccount: Codable {
    let userId: String
    let displayName: String?
    let email: String?
    let username: String?
    let subscriptionStatus: String?
    let subscriptionExpiresAt: String?
    let subscriptionVenueId: String?
    let manuallyVerified: Bool?
    let isSuperUser: Bool?
}

struct AdminVenueClaim: Codable {
    let claimId: String
    let name: String?
    let email: String?
    let phone: String?
    let message: String?
    let createdAt: String?
}

struct AdminVenueDetailStats: Codable {
    let scans: Int
    let signups: Int
    /// Saves made right after a window-sticker scan
    let stickerSaves: Int
    /// Everyone who has the place saved, any route in
    let savers: Int
    let followers: Int
    let visits: Int
    let redemptions: Int
    let codeRedemptions: Int
    let clipScans: Int
    let clipSignups: Int
    let clipInstalls: Int
}

struct AdminVenueMonthStats: Codable {
    let scans: Int
    let signups: Int
    let stickerSaves: Int
    let visits: Int
    let redemptions: Int
}

struct AdminVenueStorefrontCounts: Codable {
    let actions: Int
    let offerings: Int
    let gallery: Int
}

struct VenueManager: Codable {
    let userId: String
    let displayName: String?
    let email: String?
    let profilePicture: String?
}

struct VenueManagersData: Codable {
    let owner: VenueManager?
    let managers: [VenueManager]
    let canManage: Bool?
    let maxManagers: Int?
}

struct VenueManagerListData: Codable {
    let managers: [VenueManager]
}

struct AdminVenueStats: Codable {
    let scans: Int?
    let signups: Int?
    let saves: Int?
    let visits: Int?
    let redemptions: Int?
    let followers: Int?
}

// MARK: - Venue Dashboard

struct VenueDashboardData: Codable {
    let venueId: String
    let venueName: String
    let premium: VenueDashboardPremium
    let headline: VenueDashboardHeadline
    // nil for non-premium owners — the server never ships locked detail
    let detail: VenueDashboardDetail?
}

struct VenueDashboardPremium: Codable {
    let active: Bool
}

struct VenueDashboardHeadline: Codable {
    let saves: Int
    let followers: Int
    let visits: Int
    let scans: Int
    let signups: Int
    let redemptions: Int
}

struct VenueDashboardDetail: Codable {
    let monthly: [String: VenueDashboardMonth]
    let newSavesThisMonth: Int
}

struct VenueDashboardMonth: Codable {
    let scans: Int?
    let signups: Int?
    let saves: Int?
    let visits: Int?
    let redemptions: Int?
}

// MARK: - Owner stat drill-downs

struct VenueUserCard: Codable {
    let id: String
    let displayName: String
    let username: String?
    let profilePicture: String?
    let savedAt: Date?
}

struct VenueFollowersData: Codable {
    let count: Int
    let followers: [VenueUserCard]
}

/// `totalCount` includes every saver; `savers` only those whose save is
/// already visible to the owner under its privacy level.
struct VenueSaversData: Codable {
    let totalCount: Int
    let count: Int
    let savers: [VenueUserCard]
}

struct VenueActivityEvent: Codable {
    let id: String
    let type: String
    let points: Double
    let createdAt: Date?
    let offerTitle: String?
    /// Register scans: "near" | "far" | "off" | "unknown" (where the phone was)
    let location: String?
    let user: VenueUserCard?
}

struct VenueActivityData: Codable {
    let events: [VenueActivityEvent]
    let nextBefore: Date?
}

struct VenueCoverPhotoData: Codable {
    let coverPhotoUrl: String?
}

struct EmailQRData: Codable {
    let emailedTo: String
}

struct SetSuperUserData: Codable {
    let email: String
    let isSuperUser: Bool
    let message: String
}


// MARK: - Brand storefronts & redemption codes

struct StorefrontData: Codable {
    let storefront: StorefrontInfo?
    let findUsAtCircle: StorefrontCircleSummary?
    let venues: [OfferVenue]?
    let ownerDisplayName: String?
}

struct StorefrontInfo: Codable {
    let businessName: String?
    let about: String?
    let website: String?
    let catalogUrl: String?
    let contactEmail: String?
}

struct StorefrontCircleSummary: Codable {
    let id: String
    let name: String
    let placesCount: Int?
}

struct StorefrontUpdateData: Codable {
    let storefront: StorefrontWriteEcho?
    struct StorefrontWriteEcho: Codable {
        let enabled: Bool?
        let businessName: String?
    }
}

struct RedeemCodeData: Codable {
    let awarded: RedeemCodeAward?
    let duplicate: Bool?
    let balance: RedeemCodeBalance?
    struct RedeemCodeAward: Codable {
        let points: Int
        let venueName: String?
    }
    struct RedeemCodeBalance: Codable {
        let rewardPoints: Int?
    }
}

struct CreatedVirtualVenue: Codable {
    let venueId: String
    let venueName: String
    let registerCode: String?
    let registerCardUrl: String?
}

struct RedemptionCodeBatchData: Codable {
    let batchId: String
    let points: Int
    let label: String?
    let expiresAt: String?
    let codes: [String]
}

struct RedemptionCodeListData: Codable {
    let codes: [RedemptionCodeSummary]
    let summary: RedemptionCodeListSummary?
    struct RedemptionCodeListSummary: Codable {
        let total: Int
        let redeemed: Int
    }
}

struct RedemptionCodeSummary: Codable {
    let code: String
    let points: Int
    let label: String?
    let active: Bool
    let redeemedAt: String?
    let expiresAt: String?
}

extension RewardsService {

    /// Public storefront for a business account's profile card
    func getStorefront(userId: String, completion: @escaping (Result<StorefrontData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/storefront/\(userId)",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<StorefrontData>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Configure the caller's own storefront (business standing required)
    func updateStorefront(_ fields: [String: Any], completion: @escaping (Result<Void, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/storefront",
            method: .put,
            body: fields,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<StorefrontUpdateData>, APIError>) in
            switch result {
            case .success: completion(.success(()))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Create the account's online store (virtual venue — no map presence)
    func createVirtualVenue(name: String, completion: @escaping (Result<CreatedVirtualVenue, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/virtual",
            method: .post,
            body: ["venueName": name],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<CreatedVirtualVenue>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Redeem a single-use brand code (order-box card / booth handout)
    func redeemCode(_ code: String, completion: @escaping (Result<RedeemCodeData, Error>) -> Void) {
        apiService.attestedRequest(
            endpoint: "rewards/redeem-code",
            method: .post,
            body: ["code": code],
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RedeemCodeData>, APIError>) in
            switch result {
            case .success(let response):
                RewardsService.postBalanceChanged()
                completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Owner: mint a batch of single-use loyalty codes for a venue
    func createRedemptionCodes(venueId: String, count: Int, points: Int, label: String?,
                               completion: @escaping (Result<RedemptionCodeBatchData, Error>) -> Void) {
        var body: [String: Any] = ["count": count, "points": points]
        if let label = label, !label.isEmpty { body["label"] = label }
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/codes",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RedemptionCodeBatchData>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Owner: list a venue's codes
    func listRedemptionCodes(venueId: String, completion: @escaping (Result<RedemptionCodeListData, Error>) -> Void) {
        apiService.request(
            endpoint: "rewards/venues/\(venueId)/codes",
            method: .get,
            body: nil,
            requiresAuth: true
        ) { (result: Result<RewardsEnvelope<RedemptionCodeListData>, APIError>) in
            switch result {
            case .success(let response): completion(.success(response.data))
            case .failure(let error): completion(.failure(error))
            }
        }
    }
}
