import CoreLocation
import MapKit
import UIKit

// The steps after the save for a brand-new account (Wes, 2026-11-24): where
// they live, a few first favorites, people to follow, then the app. Every
// step is optional, nothing waits on the install, and what they finish is
// written to the hand-off mailbox after every step and to the server at the
// end, so the app's first run never asks twice.

/// What the steps finished. The app decodes the same JSON (its
/// Models/ClipOnboardingSummary.swift — keep the two in step).
struct ClipOnboardingSummary: Codable {
    enum Step: String, Codable { case neighborhood, favorites, people }

    var zipcodeSet = false
    var city: String? = nil
    var favoritesSaved = 0
    var favoriteNames: [String] = []
    var followed = 0
    var requested = 0
    /// Finished with the step's own button (not Skip)
    var completed: [Step] = []
    /// "Not now": the app may ask on its own screen
    var skipped: [Step] = []
    var finished = false
}

/// One place picked from Apple Maps, as the server's clip/favorites takes it
struct ClipPlacePick: Equatable {
    let key: String
    let name: String
    let address: String?
    let coordinate: CLLocationCoordinate2D
    let category: String
    let phone: String?
    let website: String?
    let neighborhood: String?
    let applePoiCategory: String?
    let applePlaceId: String?

    static func == (a: ClipPlacePick, b: ClipPlacePick) -> Bool { a.key == b.key }

    init?(_ item: MKMapItem) {
        guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        let placemark = item.placemark
        let coordinate = placemark.coordinate
        guard CLLocationCoordinate2DIsValid(coordinate), !(coordinate.latitude == 0 && coordinate.longitude == 0) else { return nil }
        var appleId: String? = nil
        if #available(iOS 18.0, *) { appleId = item.identifier?.rawValue }
        self.key = appleId ?? "\(name.lowercased())|\(String(format: "%.4f,%.4f", coordinate.latitude, coordinate.longitude))"
        self.name = name
        let parts = [placemark.subThoroughfare, placemark.thoroughfare, placemark.locality, placemark.administrativeArea, placemark.postalCode]
            .compactMap { $0 }
        self.address = parts.isEmpty ? nil : parts.joined(separator: ", ")
        self.coordinate = coordinate
        self.category = Self.category(for: item.pointOfInterestCategory)
        self.phone = item.phoneNumber
        self.website = item.url?.absoluteString
        self.neighborhood = placemark.subLocality
        self.applePoiCategory = item.pointOfInterestCategory?.rawValue
        self.applePlaceId = appleId
    }

    /// Apple's POI category → the app's category ids (config/placeCategories);
    /// the server's derivation refines it from applePoiCategory
    static func category(for poi: MKPointOfInterestCategory?) -> String {
        guard let poi else { return "other" }
        switch poi {
        case .restaurant: return "restaurant"
        case .cafe, .bakery: return "cafe"
        case .foodMarket: return "retail"
        case .brewery, .winery, .nightlife: return "bar"
        case .hotel: return "hotel"
        case .store, .pharmacy: return "retail"
        case .park, .beach, .campground, .marina, .nationalPark: return "outdoor"
        case .fitnessCenter: return "fitness"
        case .museum: return "attraction"
        case .zoo, .aquarium, .amusementPark, .theater, .movieTheater, .stadium: return "entertainment"
        case .hospital: return "healthcare"
        case .school, .university, .library: return "education"
        case .airport, .publicTransport, .parking, .gasStation, .evCharger, .carRental: return "transport"
        case .bank, .atm: return "finance"
        default: return "other"
        }
    }

    var body: [String: Any] {
        var out: [String: Any] = [
            "name": name, "lat": coordinate.latitude, "lng": coordinate.longitude,
            "category": category, "clientSaveId": "clip:\(key)".prefix(64).description
        ]
        if let address { out["address"] = address }
        if let phone { out["phone"] = phone }
        if let website { out["website"] = website }
        if let neighborhood { out["neighborhood"] = neighborhood }
        if let applePoiCategory { out["applePoiCategory"] = applePoiCategory }
        if let applePlaceId { out["applePlaceId"] = applePlaceId }
        return out
    }
}

/// The chain: neighborhood → favorites (when there's somewhere to look
/// around) → people → all set. Owns the summary and writes it out.
@MainActor
final class ClipOnboardingFlow {
    struct Store {
        let name: String
        let coordinate: CLLocationCoordinate2D?
        let awardedPoints: Int
        /// On their map already (the scan saved it, or it was); false when
        /// the save waits for the app
        let saved: Bool
    }

    /// Who shared their card or profile QR (2026-12-03): the clip tours
    /// their profile before the steps
    struct Friend {
        let userId: String
        let name: String
        let shortName: String
        /// Connected both ways (a genuine invite); false = a request waits on them
        var connected: Bool
    }

    let session: ClipSession
    let code: String
    /// nil for the generic "Join FavCircles" code
    let store: Store?
    /// nil unless a friend's card opened the clip
    private(set) var friend: Friend? = nil

    /// A store setup code made the store theirs (2026-12-12): the steps are
    /// their store's zip, favorites near it, then what matters most to them,
    /// and the last page is the app's tour (ClipStoreOwnerReadyViewController)
    struct Owner {
        let venueId: String
        let intro: ClipScanAction.OwnerIntro
        let websiteUrl: String?
    }
    private(set) var owner: Owner? = nil
    var isOwner: Bool { owner != nil }
    /// The owner's picks (ids), once they've chosen
    var ownerGoals: [String] = []
    /// The account was made just now: the steps run. A returning account
    /// goes from the friend's profile straight to the app.
    private(set) var isNewAccount = true
    let coverURL: URL?
    private(set) var summary = ClipOnboardingSummary()
    /// Where "near you" looks: the store, else the zip they typed
    var origin: CLLocationCoordinate2D?
    private var recorded = false

    init(session: ClipSession, code: String, preview: VenuePreview, result: ScanResult?) {
        self.session = session
        self.code = code
        if preview.isGeneric {
            store = nil
        } else {
            let lat = result?.venue?.location?.lat ?? preview.location?.latitude
            let lng = result?.venue?.location?.lng ?? preview.location?.longitude
            let coordinate = (lat != nil && lng != nil) ? CLLocationCoordinate2D(latitude: lat!, longitude: lng!) : nil
            store = Store(name: preview.venueName, coordinate: coordinate, awardedPoints: result?.awarded?.points ?? 0,
                          saved: result?.isOnTheirMap == true)
        }
        coverURL = preview.coverUrl.flatMap(URL.init(string:))
        origin = store?.coordinate
    }

    /// A friend's card (/connect/<userId>): their profile first, then the
    /// steps for a new account, or the app for a returning one
    init(session: ClipSession, friend: Friend, isNewAccount: Bool, coverURL: URL?) {
        self.session = session
        self.code = "connect"
        self.store = nil
        self.friend = friend
        self.isNewAccount = isNewAccount
        self.coverURL = coverURL
        self.origin = nil
    }

    /// A store owner after the claim: zip → favorites → goals for a new
    /// account; an account that already had FavCircles goes to the goals
    init(session: ClipSession, owner: Owner, code: String, isNewAccount: Bool) {
        self.session = session
        self.code = code
        let spot = owner.intro.location.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
        self.store = Store(name: owner.intro.storeName, coordinate: spot, awardedPoints: 0, saved: true)
        self.owner = owner
        self.isNewAccount = isNewAccount
        self.coverURL = owner.intro.coverPhotoUrl.flatMap(URL.init(string:))
        self.origin = spot
    }

    /// The owner's first screen after the claim
    func ownerFirstScreen() -> UIViewController {
        isNewAccount ? ClipNeighborhoodViewController(flow: self) : ClipOwnerGoalsViewController(flow: self)
    }

    /// The owner's last page: the app and the tour it runs
    func ownerReadyScreen() -> UIViewController {
        guard let owner else { return ClipAllSetViewController(flow: self) }
        finish()
        let picked = (owner.intro.goals ?? []).filter { ownerGoals.contains($0.id) }.map(\.title)
        return ClipStoreOwnerReadyViewController(intro: owner.intro, websiteUrl: owner.websiteUrl, coverURL: coverURL, goals: picked,
                                                 session: session, venueId: owner.venueId)
    }

    /// After the friend's profile: the steps, or (already had an account) the app
    func screenAfterFriend() -> UIViewController {
        isNewAccount ? screen(after: nil) : ClipAllSetViewController(flow: self)
    }

    /// Always (Wes, 2026-12-09: the generic Join clip "doesn't offer a user
    /// to save some places right off the bat like the store app clips do").
    /// With no store and no zip spot, the step is a search box.
    var hasFavoritesStep: Bool { true }
    /// Always three on the label (the zip step can still produce an origin)
    let stepCount = 3

    /// The owner's steps: their zip, favorites, goals (a returning account: goals only)
    var ownerStepCount: Int { isNewAccount ? 3 : 1 }

    func stepNumber(_ step: ClipOnboardingSummary.Step) -> Int {
        switch step {
        case .neighborhood: return 1
        case .favorites: return 2
        case .people: return 3
        }
    }

    /// Mutates the summary and writes it to the mailbox for the app
    func record(_ change: (inout ClipOnboardingSummary) -> Void) {
        change(&summary)
        ClipHandoff.updateOnboarding(summary)
    }

    func complete(_ step: ClipOnboardingSummary.Step) {
        record { s in
            s.skipped.removeAll { $0 == step }
            if !s.completed.contains(step) { s.completed.append(step) }
        }
    }

    func skip(_ step: ClipOnboardingSummary.Step) {
        record { s in
            if !s.completed.contains(step), !s.skipped.contains(step) { s.skipped.append(step) }
        }
    }

    /// The screen after `step` (nil = the first screen)
    func screen(after step: ClipOnboardingSummary.Step?) -> UIViewController {
        switch step {
        case nil: return ClipNeighborhoodViewController(flow: self)
        case .neighborhood?: return hasFavoritesStep ? ClipFavoritesViewController(flow: self) : ClipPeopleViewController(flow: self)
        // A store owner: what matters most to them, instead of people to follow
        case .favorites? where isOwner: return ClipOwnerGoalsViewController(flow: self)
        case .favorites?: return ClipPeopleViewController(flow: self)
        case .people?: return ClipAllSetViewController(flow: self)
        }
    }

    /// The last screen reached: the summary goes to the server once
    func finish() {
        record { $0.finished = true }
        guard !recorded else { return }
        recorded = true
        let body: [String: Any] = [
            "zipcodeSet": summary.zipcodeSet,
            "favoritesSaved": summary.favoritesSaved,
            "followed": summary.followed + summary.requested,
            "skipped": summary.skipped.map(\.rawValue),
            "code": code
        ]
        let token = session.token
        Task { try? await ClipAPIClient.shared.recordOnboarding(body, bearer: token) }
    }
}
