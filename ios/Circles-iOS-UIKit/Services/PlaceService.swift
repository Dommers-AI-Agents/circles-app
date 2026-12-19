import Foundation
import CoreLocation
import UIKit

// IMPORTANT API USAGE POLICY:
// - Use Apple Maps API for EVERYTHING except photos
// - Only use Google Places API for fetching place photos
// - Apple Maps is more cost-efficient than Google Maps
// - See APIUsageGuidelines.md for detailed policy

enum PlaceError: Error, LocalizedError {
    case notFound
    case permissionDenied
    case invalidData
    // The server rejected the request and said why — show its message
    case serverRejected(String)
    /// "You already have this place in <circle>" (400 DUPLICATE_PLACE): kept
    /// whole so Add Place can offer Move / Also add / Open (it used to arrive
    /// as plain words, and Add Place showed a dead-end "Oops", 2026-12-19)
    case duplicate(PlaceDuplicate)
    case creationFailed
    case updateFailed
    case deleteFailed
    case invalidLocation
    case locationNotFound
    case networkError(Error)
    case unknown

    var errorDescription: String? {
        switch self {
        case .notFound:
            return "Place not found"
        case .permissionDenied:
            return "You don't have permission to access this place"
        case .invalidData:
            return "Invalid place data"
        case .serverRejected(let message):
            return message
        case .duplicate(let duplicate):
            return duplicate.summary
        case .creationFailed:
            return "Failed to create place"
        case .updateFailed:
            return "Failed to update place"
        case .deleteFailed:
            return "Failed to delete place"
        case .invalidLocation:
            return "Invalid location coordinates"
        case .locationNotFound:
            return "Couldn't find location for the provided address"
        case .networkError(let error):
            return "Network error: \(error.localizedDescription)"
        case .unknown:
            return "An unknown error occurred"
        }
    }
}

class PlaceService {
    static let shared = PlaceService()
    
    private let geocoder = CLGeocoder()
    private let api: APIClient

    /// Tests pass a fake client; the app uses `shared` (the real APIService).
    init(api: APIClient = APIService.shared) {
        self.api = api
    }
    
    // MARK: - Helper Methods
    
    /// Helper function to create a type-safe completion handler for API requests
    private func createAPICompletion<T>(_ completion: @escaping (Result<T, Error>) -> Void) -> (Result<T, APIError>) -> Void {
        return { [weak self] result in
            guard let self = self else { return }
            
            switch result {
            case .success(let response):
                completion(.success(response))
            case .failure(let error):
                let mappedError = self.mapAPIErrorToPlaceError(error)
                completion(.failure(mappedError ?? error))
            }
        }
    }
    
    // MARK: - Fetch Places
    
    func fetchPlacesByCircleId(circleId: String, completion: @escaping (Result<[Place], Error>) -> Void) {
        let apiCompletion = createAPICompletion { (result: Result<PlacesResponse, Error>) in
            switch result {
            case .success(let response):
                completion(.success(response.places))
            case .failure(let error):
                completion(.failure(error))
            }
        }
        
        api.request(
            endpoint: "circles/\(circleId)/places",
            method: .get,
            requiresAuth: true,
            completion: apiCompletion
        )
    }
    
    // Fetch places without requiring authentication (for public circles accessed via share links)
    func fetchPlacesByCircleIdPublic(circleId: String, completion: @escaping (Result<[Place], Error>) -> Void) {
        let apiCompletion = createAPICompletion { (result: Result<PlacesResponse, Error>) in
            switch result {
            case .success(let response):
                completion(.success(response.places))
            case .failure(let error):
                completion(.failure(error))
            }
        }
        
        api.request(
            endpoint: "circles/\(circleId)/places/public",
            method: .get,
            // Signed in, the token rides along: a private profile's circle
            // opens for its followers (2026-11-02)
            requiresAuth: AuthService.shared.isLoggedIn,
            completion: apiCompletion
        )
    }
    
    /// Fetches network places within a map viewport (center + radius in meters).
    /// The query string is embedded in the endpoint (not queryParams) so that
    /// APIService's duplicate-request suppression — which keys on the endpoint
    /// string only — treats different regions as different requests.
    func fetchNetworkPlacesInViewport(
        centerLat: Double,
        centerLng: Double,
        radiusM: Double,
        limit: Int = 200,
        completion: @escaping (Result<[Place], Error>) -> Void
    ) {
        let lat = String(format: "%.5f", centerLat)
        let lng = String(format: "%.5f", centerLng)
        let endpoint = "network/places/viewport?centerLat=\(lat)&centerLng=\(lng)&radiusM=\(Int(radiusM))&limit=\(limit)"
        // Only what changed since this view was last loaded (DeltaSync). The
        // saved copy is keyed by the area rounded to ~1 km: the launch map
        // centers on live GPS and moved a few metres every time, so an exact
        // key never matched (2026-11-03). A copy from a nearby view merges
        // fine; a pin it lacks makes the merge fall back to a full load.
        let area = String(format: "%.2f,%.2f r%d l%d", centerLat, centerLng, Int((radiusM / 1000).rounded()), limit)
        DeltaSync.fetch(.networkViewport, endpoint: endpoint, method: .get, cacheKey: area) { [weak self] result in
            completion(self?.decodePlaces(result) ?? .failure(PlaceError.unknown))
        }
    }

    /// The network's saves whose venue name matches `query` (word prefixes),
    /// nearest venue first when a reference point is given. One request for the
    /// whole network — the home search's second source.
    /// The query string is embedded in the endpoint so APIService's
    /// duplicate-request suppression keys on the text too.
    @discardableResult
    func searchNetworkPlaces(query: String, near reference: CLLocation?, limit: Int = 50,
                             completion: @escaping (Result<[Place], Error>) -> Void) -> APIRequestHandle {
        var endpoint = "network/places/search?limit=\(limit)"
        if let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)?
            .replacingOccurrences(of: "&", with: "%26") {
            endpoint += "&query=\(encoded)"
        }
        if let reference {
            endpoint += "&lat=\(String(format: "%.5f", reference.coordinate.latitude))"
            endpoint += "&lng=\(String(format: "%.5f", reference.coordinate.longitude))"
        }

        let apiCompletion = createAPICompletion { (result: Result<PlacesResponse, Error>) in
            switch result {
            case .success(let response):
                completion(.success(response.places))
            case .failure(let error):
                completion(.failure(error))
            }
        }

        return api.request(
            endpoint: endpoint,
            method: .get,
            requiresAuth: true,
            completion: apiCompletion
        )
    }

    /// The places in these circles. Sends only "what changed since my saved
    /// copy" when there is a good one (DeltaSync), else downloads in full;
    /// either way the caller gets the complete list.
    func fetchPlacesByMultipleCircles(circleIds: [String], completion: @escaping (Result<[Place], Error>) -> Void) {
        // The red dots come fresh with every answer (`newIds`)
        let restamp: ([String: JSONValue]) -> ((String, inout [String: JSONValue]) -> Void) = { answer in
            let dotted = Set(answer["newIds"]?.stringArray ?? [])
            return { id, fields in fields["isNew"] = .bool(dotted.contains(id)) }
        }
        DeltaSync.fetch(.placesBatch, endpoint: "places/batch", method: .post, body: ["circleIds": circleIds],
                        cacheKey: circleIds.sorted().joined(separator: ","), restamp: restamp) { [weak self] result in
            completion(self?.decodePlaces(result) ?? .failure(PlaceError.unknown))
        }
    }

    /// A DeltaSync answer decoded like a full one (lossy per place, as before)
    private func decodePlaces(_ result: Result<Data, Error>) -> Result<[Place], Error> {
        switch result {
        case .failure(let error):
            if let apiError = error as? APIError { return .failure(mapAPIErrorToPlaceError(apiError) ?? apiError) }
            return .failure(error)
        case .success(let data):
            return Result { try APIService.makeResponseDecoder().decode(PlacesResponse.self, from: data).places }
        }
    }

    func fetchPlaceById(id: String, completion: @escaping (Result<Place, Error>) -> Void) {
        Logger.info("📍 PlaceService.fetchPlaceById: Fetching place with ID: \(id)")
        
        // First try legacy places endpoint
        api.request(
            endpoint: "places/\(id)",
            method: .get,
            requiresAuth: true
        ) { (result: Result<PlaceResponse, APIError>) in
            switch result {
            case .success(let response):
                Logger.info("📍 PlaceService.fetchPlaceById: Successfully fetched legacy place: \(response.place.name)")
                completion(.success(response.place))
                
            case .failure(let error):
                // If legacy place fetch fails, try Global Place lookup
                Logger.info("📍 PlaceService.fetchPlaceById: Legacy place not found, trying Global Place lookup for ID: \(id)")
                
                self.fetchGlobalPlaceAsLegacy(id: id, completion: completion)
            }
        }
    }
    
    /// For ids that are usually a store's venue id (a Wallet card's link):
    /// the venue lookup first, the save lookup only if that misses, so the
    /// common case is one trip instead of a 404 and then a second one
    func fetchPlacePreferringGlobal(id: String, completion: @escaping (Result<Place, Error>) -> Void) {
        fetchGlobalPlaceAsLegacy(id: id) { [weak self] result in
            if case .success = result { return completion(result) }
            self?.fetchPlaceById(id: id, completion: completion) ?? completion(result)
        }
    }

    /// Fetch a Global Place and convert it to a legacy Place object for compatibility
    private func fetchGlobalPlaceAsLegacy(id: String, completion: @escaping (Result<Place, Error>) -> Void) {
        GlobalPlaceService.shared.getGlobalPlace(id: id) { result in
            switch result {
            case .success(let response):
                let globalPlace = response.globalPlace
                Logger.info("📍 PlaceService.fetchGlobalPlaceAsLegacy: Successfully fetched Global Place: \(globalPlace.name)")
                
                // A real save of this venue (the viewer's own, else one they
                // may see) carries who added it; the converted venue shape
                // can only say "Added by a connection".
                completion(.success(response.representativeSave
                                    ?? self.convertGlobalPlaceToLegacy(globalPlace: globalPlace)))
                
            case .failure(let error):
                Logger.error("📍 PlaceService.fetchGlobalPlaceAsLegacy: Failed to fetch Global Place \(id): \(error.localizedDescription)")
                completion(.failure(error))
            }
        }
    }
    
    /// Convert a Global Place to a legacy Place object for backward compatibility
    private func convertGlobalPlaceToLegacy(globalPlace: GlobalPlace) -> Place {
        // Extract photo URLs from attributed photos
        let photoUrls = globalPlace.photos?.map { $0.url } ?? []
        
        // Use the first legacy place ID if available, otherwise use the Global Place ID
        let placeId = globalPlace.legacyPlaceIds?.first ?? globalPlace.id
        
        // Create a legacy Place object with Global Place data
        return Place(
            id: placeId,
            globalPlaceId: globalPlace.id, // Link back to Global Place
            name: globalPlace.name,
            description: nil, // Global Places don't have descriptions in the same way
            address: globalPlace.address,
            location: globalPlace.location,
            website: globalPlace.googleData?.website,
            phone: globalPlace.googleData?.phone,
            googlePlaceId: globalPlace.googlePlaceId,
            photos: photoUrls.isEmpty ? nil : photoUrls,
            videos: nil, // For now, videos are separate
            category: globalPlace.category,
            customCategoryId: nil,
            subcategory: globalPlace.subcategory,
            rating: globalPlace.googleData?.rating,
            userRatingsTotal: globalPlace.googleData?.userRatingsTotal,
            notes: nil,
            privateNotes: nil,
            publicNotes: nil,
            tags: nil,
            reviews: nil, // Reviews would need separate handling
            openingHours: globalPlace.googleData?.openingHours,
            priceLevel: globalPlace.googleData?.priceLevel,
            likes: nil, // Legacy field
            likesCount: nil, // Legacy field  
            commentsCount: nil, // Legacy field
            circleId: nil, // This would come from context
            addedBy: Place.venueRecordOwner, // Global Places don't track single owner
            addedByUser: nil,
            privacy: .public, // Default assumption for Global Places
            createdAt: globalPlace.createdAt,
            updatedAt: globalPlace.updatedAt,
            isNew: nil
        ).withSocialLinks(globalPlace.socialLinks)
    }
    
    func getMyPlacesForCheckIn(completion: @escaping (Result<[Place], Error>) -> Void) {
        api.request(
            endpoint: "places/my-places",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<MyPlacesResponse, Error>) in
                if case .success(let response) = result {
                    completion(.success(response.data.elements))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }

    /// Nearby places for the "Nearby" tab shared by check-in and moment
    /// posting: venues in the user's network near `location` that the user has
    /// NOT already saved, one row per venue, sorted by distance (the viewport
    /// endpoint already returns them nearest-first).
    ///
    /// The viewport endpoint's allowed circles include the user's own circles,
    /// and a single real-world venue can have many save records (the user's own
    /// plus each friend who saved it). So filtering by `addedBy` alone leaves
    /// duplicates and venues the user already has. We key on the venue instead:
    /// drop any venue the user has saved, and collapse duplicate saves of the
    /// same venue to the nearest copy.
    func getNearbyPlaces(near location: CLLocation,
                         radiusM: Double = 50_000,
                         limit: Int = 100,
                         completion: @escaping (Result<[Place], Error>) -> Void) {
        let group = DispatchGroup()
        var savedVenueKeys = Set<String>()
        var nearby: [Place] = []
        var fetchError: Error?

        // The user's own saved venues (to exclude from "other places nearby")
        group.enter()
        getMyPlacesForCheckIn { result in
            if case .success(let mine) = result {
                savedVenueKeys = Set(mine.map { PlaceService.venueKey($0) })
            }
            group.leave()
        }

        // All network places in the viewport (already distance-sorted)
        group.enter()
        fetchNetworkPlacesInViewport(
            centerLat: location.coordinate.latitude,
            centerLng: location.coordinate.longitude,
            radiusM: radiusM,
            limit: limit
        ) { result in
            switch result {
            case .success(let places): nearby = places
            case .failure(let error): fetchError = error
            }
            group.leave()
        }

        group.notify(queue: .main) {
            if let error = fetchError {
                completion(.failure(error))
                return
            }
            let currentUserId = AuthService.shared.getUserId() ?? ""
            var seenVenues = Set<String>()
            let others = nearby.filter { place in
                // Never the user's own copy
                if IDNormalizer.isSameUser(place.addedBy, currentUserId) { return false }
                let key = PlaceService.venueKey(place)
                // Not a venue the user has already saved
                if savedVenueKeys.contains(key) { return false }
                // One row per venue — keep the nearest (list is distance-sorted)
                if seenVenues.contains(key) { return false }
                seenVenues.insert(key)
                return true
            }
            completion(.success(others))
        }
    }

    /// Stable identity for a real-world venue across different save records.
    /// Prefers the canonical globalPlaceId, then the Google id, then a
    /// name+coordinate fallback for legacy docs missing both.
    static func venueKey(_ place: Place) -> String {
        if let g = place.globalPlaceId, !g.isEmpty { return "g:" + g }
        if let gp = place.googlePlaceId, !gp.isEmpty { return "gp:" + gp }
        let lat = place.latitude.map { String(format: "%.4f", $0) } ?? "?"
        let lng = place.longitude.map { String(format: "%.4f", $0) } ?? "?"
        return "n:\(place.name.lowercased())|\(lat),\(lng)"
    }
    
    // MARK: - Create, Update, Delete
    
    func createPlaceFromGoogleData(_ googleData: [String: Any], completion: @escaping (Result<Place, Error>) -> Void) {
        api.request(
            endpoint: "places",
            method: .post,
            body: googleData,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    DispatchQueue.main.async {
                        // Coin drop first; the milestone celebration (if any)
                        // waits for it — firing together buried the piggy
                        // under the milestone popup.
                        let coinPlayed = PiggyBankDepositView.play(credit: response.piggyBank)
                        let celebrationDelay = coinPlayed ? PiggyBankDepositView.totalDuration : 0
                        DispatchQueue.main.asyncAfter(deadline: .now() + celebrationDelay) {
                            PlaceMilestones.celebrateIfNeeded(totalPlaces: response.totalPlaces)
                        }
                    }
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    func createPlace(name: String, description: String?, address: String, category: PlaceCategory, customCategory: String? = nil, subcategory: String? = nil, circleId: String, privacy: PlacePrivacy = .followCirclePrivacy, website: String? = nil, phone: String? = nil, tags: [String]? = nil, photos: [Data]? = nil, photoUrls: [String]? = nil, location: CLLocationCoordinate2D? = nil, googlePlaceId: String? = nil, globalPlaceId: String? = nil, privateNotes: String? = nil, neighborhood: String? = nil, applePoiCategory: String? = nil, applePlaceId: String? = nil, appleMatched: Bool = false, pinDropped: Bool = false, userRating: Int? = nil, force: Bool = false, offersPostSaveNudges: Bool = false, completion originalCompletion: @escaping (Result<Place, Error>) -> Void) {
        // Add Place starts on the circle saved into last (LastSaveCircleStore, 2026-12-11)
        let completion: (Result<Place, Error>) -> Void = { result in
            if case .success = result { LastSaveCircleStore.record(circleId) }
            originalCompletion(result)
        }
        
        // Use provided location or geocode the address
        if let providedLocation = location {
            // If we have location and googlePlaceId but no photos, use addPlaceFromPOI to fetch photos
            if googlePlaceId != nil && (photoUrls?.isEmpty ?? true) && (photos?.isEmpty ?? true) {
                Logger.debug("Using addPlaceFromPOI to fetch photos for Google Place ID: \(googlePlaceId!)")
                let geoLocation = GeoLocation(type: "Point", coordinates: [providedLocation.longitude, providedLocation.latitude])
                self.addPlaceFromPOI(
                    name: name,
                    address: address,
                    location: geoLocation,
                    category: category,
                    website: website,
                    phone: phone,
                    description: description,
                    circleId: circleId,
                    notes: privateNotes,
                    googlePlaceId: googlePlaceId,
                    globalPlaceId: globalPlaceId,
                    preUploadedPhotoUrls: photoUrls,
                    userRating: userRating,
                    force: force,
                    offersPostSaveNudges: offersPostSaveNudges,
                    completion: completion
                )
                return
            }
            
            // Otherwise, continue with standard flow
            continueCreatePlace(
                name: name,
                description: description,
                address: address,
                location: providedLocation,
                category: category,
                customCategory: customCategory,
                subcategory: subcategory,
                circleId: circleId,
                privacy: privacy,
                website: website,
                phone: phone,
                tags: tags,
                photos: photos,
                photoUrls: photoUrls,
                privateNotes: privateNotes,
                neighborhood: neighborhood,
                applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                userRating: userRating,
                googlePlaceId: googlePlaceId,
                globalPlaceId: globalPlaceId,
                force: force,
                offersPostSaveNudges: offersPostSaveNudges,
                completion: completion
            )
        } else {
            // Geocode the address to get coordinates
            geocodeAddress(address) { [weak self] result in
                switch result {
                case .success(let location):
                    self?.continueCreatePlace(
                        name: name,
                        description: description,
                        address: address,
                        location: location,
                        category: category,
                        customCategory: customCategory,
                        subcategory: subcategory,
                        circleId: circleId,
                        privacy: privacy,
                        website: website,
                        phone: phone,
                        tags: tags,
                        photos: photos,
                        photoUrls: photoUrls,
                        privateNotes: privateNotes,
                        neighborhood: neighborhood,
                        applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                        userRating: userRating,
                        googlePlaceId: googlePlaceId,
                        globalPlaceId: globalPlaceId,
                        force: force,
                        offersPostSaveNudges: offersPostSaveNudges,
                        completion: completion
                    )
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        }
    }
    
    private func continueCreatePlace(name: String, description: String?, address: String, location: CLLocationCoordinate2D, category: PlaceCategory, customCategory: String?, subcategory: String?, circleId: String, privacy: PlacePrivacy, website: String?, phone: String?, tags: [String]?, photos: [Data]?, photoUrls: [String]?, privateNotes: String?, neighborhood: String? = nil, applePoiCategory: String? = nil, applePlaceId: String? = nil, appleMatched: Bool = false, pinDropped: Bool = false, userRating: Int? = nil, googlePlaceId: String? = nil, globalPlaceId: String? = nil, force: Bool = false, offersPostSaveNudges: Bool = false, completion: @escaping (Result<Place, Error>) -> Void) {
        // If we already have photo URLs, use them directly
        if let urls = photoUrls, !urls.isEmpty {
            Logger.debug("Using \(urls.count) pre-uploaded photo URLs")
            self.performCreatePlace(
                name: name,
                description: description,
                address: address,
                location: location,
                category: category,
                customCategory: customCategory,
                subcategory: subcategory,
                circleId: circleId,
                privacy: privacy,
                website: website,
                phone: phone,
                tags: tags,
                photoUrls: urls,
                privateNotes: privateNotes,
                neighborhood: neighborhood,
                applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                userRating: userRating,
                googlePlaceId: googlePlaceId,
                globalPlaceId: globalPlaceId,
                force: force,
                offersPostSaveNudges: offersPostSaveNudges,
                completion: completion
            )
        }
        // Otherwise upload photos if provided
        else if let photoDataArray = photos, !photoDataArray.isEmpty {
            Logger.info("Uploading \(photoDataArray.count) photos")
            self.uploadMultipleImages(photoDataArray) { photoUrlsResult in
                switch photoUrlsResult {
                case .success(let photoUrls):
                    // Create place with location and photo URLs
                    self.performCreatePlace(
                        name: name,
                        description: description,
                        address: address,
                        location: location,
                        category: category,
                        customCategory: customCategory,
                        subcategory: subcategory,
                        circleId: circleId,
                        privacy: privacy,
                        website: website,
                        phone: phone,
                        tags: tags,
                        photoUrls: photoUrls,
                        privateNotes: privateNotes,
                        neighborhood: neighborhood,
                        applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                        userRating: userRating,
                        googlePlaceId: googlePlaceId,
                        globalPlaceId: globalPlaceId,
                        force: force,
                        offersPostSaveNudges: offersPostSaveNudges,
                        completion: completion
                    )
                case .failure(let error):
                    Logger.error("PlaceService: Failed to upload images: \(error)")
                    Logger.warning("PlaceService: Will create place without images")
                    // Continue creating the place without photos
                    self.performCreatePlace(
                        name: name,
                        description: description,
                        address: address,
                        location: location,
                        category: category,
                        customCategory: customCategory,
                        subcategory: subcategory,
                        circleId: circleId,
                        privacy: privacy,
                        website: website,
                        phone: phone,
                        tags: tags,
                        photoUrls: nil,
                        privateNotes: privateNotes,
                        neighborhood: neighborhood,
                        applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                        userRating: userRating,
                        googlePlaceId: googlePlaceId,
                        globalPlaceId: globalPlaceId,
                        force: force,
                        offersPostSaveNudges: offersPostSaveNudges,
                        completion: completion
                    )
                }
            }
        } else {
            // Create place with location but no photos
            Logger.debug("Creating place without photos")
            self.performCreatePlace(
                name: name,
                description: description,
                address: address,
                location: location,
                category: category,
                customCategory: customCategory,
                subcategory: subcategory,
                circleId: circleId,
                privacy: privacy,
                website: website,
                phone: phone,
                tags: tags,
                photoUrls: nil,
                privateNotes: privateNotes,
                neighborhood: neighborhood,
                applePoiCategory: applePoiCategory, applePlaceId: applePlaceId, appleMatched: appleMatched, pinDropped: pinDropped,
                userRating: userRating,
                googlePlaceId: googlePlaceId,
                globalPlaceId: globalPlaceId,
                force: force,
                offersPostSaveNudges: offersPostSaveNudges,
                completion: completion
            )
        }
    }
    
    private func performCreatePlace(name: String, description: String?, address: String, location: CLLocationCoordinate2D, category: PlaceCategory, customCategory: String?, subcategory: String?, circleId: String, privacy: PlacePrivacy, website: String?, phone: String?, tags: [String]?, photoUrls: [String]?, privateNotes: String?, neighborhood: String? = nil, applePoiCategory: String? = nil, applePlaceId: String? = nil, appleMatched: Bool = false, pinDropped: Bool = false, userRating: Int? = nil, googlePlaceId: String? = nil, globalPlaceId: String? = nil, force: Bool = false, offersPostSaveNudges: Bool = false, completion: @escaping (Result<Place, Error>) -> Void) {
        
        // Validate coordinates before sending to backend
        guard location.latitude >= -90 && location.latitude <= 90 &&
              location.longitude >= -180 && location.longitude <= 180 &&
              !(location.longitude == -180 && location.latitude == -180) &&
              !(location.longitude == 0 && location.latitude == 0) else {
            Logger.error("PlaceService: Invalid coordinates detected: lat=\(location.latitude), lng=\(location.longitude)")
            completion(.failure(PlaceError.invalidLocation))
            return
        }
        
        var body: [String: Any] = [
            "name": name,
            "address": address,
            "location": [
                "type": "Point",
                "coordinates": [location.longitude, location.latitude]
            ],
            "category": category.rawValue,
            "circleId": circleId,
            "privacy": privacy.rawValue
        ]
        
        if let description = description {
            body["description"] = description
        }
        
        if let customCategory = customCategory {
            // Debug logging to track custom category values
            Logger.debug("🔍 PlaceService: Setting customCategoryId = '\(customCategory)'")
            Logger.debug("🔍 Category: \(category.rawValue), Subcategory: \(subcategory ?? "nil")")
            Logger.debug("🔍 CircleId: \(circleId)")
            Logger.debug("🔍 Stack trace:")
            Thread.callStackSymbols.prefix(10).forEach { Logger.debug("  \($0)") }
            
            if customCategory.contains("@") || (customCategory.components(separatedBy: " ").count == 2 && customCategory != "Other") {
                Logger.debug("⚠️ WARNING: Suspicious customCategoryId value: '\(customCategory)'")
                Logger.debug("⚠️ This looks like user data, not a category name!")
                Logger.debug("⚠️ BLOCKING: Not sending suspicious customCategoryId to backend")
                // Don't set customCategoryId if it looks like user data
            } else {
                body["customCategoryId"] = customCategory
            }
        }
        
        if let subcategory = subcategory {
            body["subcategory"] = subcategory
        }

        // Location/category signals for backend derivation (neighborhood comes
        // from Apple placemark.subLocality; POI category helps categorize).
        if let neighborhood = neighborhood, !neighborhood.isEmpty {
            body["neighborhood"] = neighborhood
        }
        // Apple's own identity for the pick: the server treats it as a known
        // place (no approval wait) and dedups venues on the identifier
        if let applePlaceId = applePlaceId, !applePlaceId.isEmpty {
            body["applePlaceId"] = applePlaceId
        }
        if appleMatched {
            body["appleMatched"] = true
        }
        // A spot tapped on the map and named by hand (a fishing hole, a
        // trailhead): public at once, flagged for the admin to review after
        if pinDropped {
            body["pinDropped"] = true
        }
        if let applePoiCategory = applePoiCategory, !applePoiCategory.isEmpty {
            body["applePoiCategory"] = applePoiCategory
        }

        if let website = website {
            body["website"] = website
        }
        
        if let phone = phone {
            body["phone"] = phone
        }
        
        if let tags = tags {
            body["tags"] = tags
        }
        
        if let photoUrls = photoUrls, !photoUrls.isEmpty {
            body["photos"] = photoUrls
            // See addPlaceFromPOI: these are the user's own only when the
            // add-place screen is the caller.
            if offersPostSaveNudges { body["ownPhotoUrls"] = photoUrls }
        }
        
        if let privateNotes = privateNotes {
            body["privateNotes"] = privateNotes
        }

        if let userRating = userRating {
            body["userRating"] = userRating
        }

        // The venue's identity, so the save links to its one venue record
        // (this body used to drop the Google id → duplicate venues, 2026-11-04)
        if let googlePlaceId = googlePlaceId, !googlePlaceId.isEmpty {
            body["googlePlaceId"] = googlePlaceId
        }
        if let globalPlaceId = globalPlaceId, !globalPlaceId.isEmpty {
            body["globalPlaceId"] = globalPlaceId
        }

        // Add force flag if provided (for "Add Anyway" functionality)
        if force {
            body["force"] = true
            Logger.debug("Force flag set in performCreatePlace - will bypass duplicate validation")
        }

        // Sticker rewards: if this place was opened from a shared link, credit the sharer
        if let googlePlaceIdInBody = body["googlePlaceId"] as? String,
           let refUserId = RewardsService.shared.consumeShareAttribution(forGooglePlaceId: googlePlaceIdInBody) {
            body["refUserId"] = refUserId
        }

        api.request(
            endpoint: "places",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    // The third create path — manual/geocoded saves and Google
                    // saves with pre-uploaded photos land here, and this was
                    // the one path that never played the deposit
                    let coinPlayed = PiggyBankDepositView.play(credit: response.piggyBank)
                    if offersPostSaveNudges {
                        // This path has never celebrated milestones, so there
                        // is nothing to stand down for — only the coin drop to
                        // wait out.
                        DispatchQueue.main.asyncAfter(deadline: .now() + (coinPlayed ? PiggyBankDepositView.totalDuration : 0)) {
                            PostSaveOfferPresenter.offer(
                                place: response.place,
                                ownPhotoUrl: (body["ownPhotoUrls"] as? [String])?.first,
                                postcardEligible: response.postcardNudge?.eligible ?? false,
                                milestoneShown: false
                            )
                        }
                    }
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }

    /// The current user's own save of a venue, by canonical/global place id.
    /// Used when viewing ANOTHER user's copy of the venue so per-save actions
    /// (private notes) can target the caller's record. 404 = never saved it.
    func fetchMySaveOfVenue(globalPlaceId: String, completion: @escaping (Result<Place, Error>) -> Void) {
        api.request(
            endpoint: "places/my-save/\(globalPlaceId)",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                switch result {
                case .success(let response):
                    completion(.success(response.place))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }

    func updatePlace(id: String, privateNotes: String? = nil, completion: @escaping (Result<Place, Error>) -> Void) {
        var body: [String: Any] = [:]
        if let privateNotes = privateNotes { body["privateNotes"] = privateNotes }
        
        api.request(
            endpoint: "places/\(id)",
            method: .put,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    // MARK: - Add Place from POI
    
    func addPlaceFromPOI(name: String, address: String, location: GeoLocation?, category: PlaceCategory, website: String? = nil, phone: String? = nil, description: String? = nil, circleId: String, notes: String?, googlePlaceId: String? = nil, globalPlaceId: String? = nil, preUploadedPhotoUrls: [String]? = nil, rating: Double? = nil, userRatingsTotal: Int? = nil, userRating: Int? = nil, force: Bool = false, offersPostSaveNudges: Bool = false, completion: @escaping (Result<Place, Error>) -> Void) {
        Logger.debug("PlaceService.addPlaceFromPOI called with name: \(name), googlePlaceId: \(googlePlaceId ?? "nil"), photos: \(preUploadedPhotoUrls?.count ?? 0)")
        
        var body: [String: Any] = [
            "name": name,
            "address": address,
            "category": category.rawValue,
            "circleId": circleId,
            "privacy": PlacePrivacy.followCirclePrivacy.rawValue
        ]
        
        if let location = location {
            // Validate coordinates before sending to backend
            let longitude = location.coordinates[0]
            let latitude = location.coordinates[1]
            
            guard latitude >= -90 && latitude <= 90 &&
                  longitude >= -180 && longitude <= 180 &&
                  !(longitude == -180 && latitude == -180) &&
                  !(longitude == 0 && latitude == 0) else {
                Logger.error("PlaceService: Invalid coordinates in addPlaceFromPOI: lat=\(latitude), lng=\(longitude)")
                completion(.failure(PlaceError.invalidLocation))
                return
            }
            
            body["location"] = [
                "type": location.type,
                "coordinates": location.coordinates
            ]
        }
        
        if let notes = notes {
            body["privateNotes"] = notes
        }
        
        
        if let website = website {
            body["website"] = website
        }
        
        if let phone = phone {
            body["phone"] = phone
        }
        
        if let description = description {
            body["description"] = description
        }
        
        // The venue the caller already knows: the server links to it as-is
        if let globalPlaceId = globalPlaceId, !globalPlaceId.isEmpty {
            body["globalPlaceId"] = globalPlaceId
        }
        if let googlePlaceId = googlePlaceId {
            body["googlePlaceId"] = googlePlaceId
        }
        
        if let rating = rating {
            body["rating"] = rating
        }
        
        if let userRatingsTotal = userRatingsTotal {
            body["userRatingsTotal"] = userRatingsTotal
        }

        if let userRating = userRating {
            body["userRating"] = userRating
        }

        // Add force flag if provided (for "Add Anyway" functionality)
        if force {
            body["force"] = true
            Logger.debug("Force flag set - will bypass duplicate validation")
        }
        
        // Start with pre-uploaded photos if available
        var collectedImageUrls: [String] = []
        if let preUploadedUrls = preUploadedPhotoUrls, !preUploadedUrls.isEmpty {
            Logger.debug("Starting with \(preUploadedUrls.count) pre-uploaded photos")
            Logger.debug("📸 DEBUG: Pre-uploaded photos received in PlaceService:")
            for (index, url) in preUploadedUrls.enumerated() {
                Logger.debug("  Pre-uploaded \(index + 1): \(url)")
            }
            collectedImageUrls.append(contentsOf: preUploadedUrls)
        }
        
        // Save now, with the photos already uploaded. This used to wait on an
        // Apple Look Around snapshot AND a Google photo (download + upload
        // each) before the place was even sent — on a weak signal saving
        // hung on "Creating Place" (Wes, 2026-10-04). A place saved with no
        // photo is flagged needsPhoto by the server, and ImportPhotoQueue
        // fills in a free Look Around snapshot in the background.
        if !collectedImageUrls.isEmpty {
            // Only the add-place screen opts into the post-save moment, and
            // only it hands us photos the user picked — so that is exactly
            // when the pre-uploaded URLs can be declared as theirs.
            if offersPostSaveNudges, let ownUrls = preUploadedPhotoUrls, !ownUrls.isEmpty {
                body["ownPhotoUrls"] = ownUrls
            }
            var seen = Set<String>()
            body["photos"] = collectedImageUrls.filter { seen.insert($0).inserted }
        }
        let savedWithoutPhoto = collectedImageUrls.isEmpty
        createPlaceWithBody(body, offersPostSaveNudges: offersPostSaveNudges) { result in
            if case .success = result, savedWithoutPhoto { ImportPhotoQueue.shared.kick() }
            completion(result)
        }
    }
    
    /// `offersPostSaveNudges` is opt-in per call site: only the add-place
    /// screen asks for the post-save moment (check in / send a postcard).
    /// Bulk and background saves — onboarding quick-start, sticker rewards,
    /// imports — pass nothing and stay silent.
    /// Send a save that PlaceSaveOutbox kept for when there was a signal.
    /// Never re-kept: a connectivity failure is handed back to the outbox.
    func sendKeptPlace(body: [String: Any], completion: @escaping (Result<Place, Error>) -> Void) {
        createPlaceWithBody(body, offersPostSaveNudges: false, keepIfOffline: false, completion: completion)
    }

    /// - keepIfOffline: an Add Place save (offersPostSaveNudges) that can't
    ///   reach the server is kept in PlaceSaveOutbox and reported as
    ///   PlaceSaveQueued — "Weak signal – your place will be saved when
    ///   you're back online" — instead of failing.
    private func createPlaceWithBody(_ body: [String: Any], offersPostSaveNudges: Bool = false, keepIfOffline: Bool? = nil,
                                     completion: @escaping (Result<Place, Error>) -> Void) {
        let keep = keepIfOffline ?? offersPostSaveNudges
        var body = body
        // One id per save, kept with it: a resend of a save that had in fact
        // got through returns the existing place instead of a second copy
        if keep, body["clientSaveId"] == nil { body["clientSaveId"] = UUID().uuidString }
        let keepForLater: () -> Bool = {
            guard keep, let id = PlaceSaveOutbox.shared.enqueue(body: body, placeName: body["name"] as? String ?? "Your place") else { return false }
            completion(.failure(PlaceSaveQueued(entryId: id, placeName: body["name"] as? String ?? "Your place")))
            return true
        }
        // No signal at all: keep it straight away rather than waiting to time out
        if keep, !NetworkMonitor.shared.isConnected, keepForLater() { return }
        Logger.debug("🚀 PlaceService: Creating place with body containing \(body.keys.count) fields")
        if let photos = body["photos"] as? [String] {
            Logger.debug("  Photos in request: \(photos.count)")
        }

        // Sticker rewards: if this place was opened from a shared link, credit the sharer
        if let googlePlaceId = body["googlePlaceId"] as? String,
           let refUserId = RewardsService.shared.consumeShareAttribution(forGooglePlaceId: googlePlaceId) {
            body["refUserId"] = refUserId
        }

        api.request(
            endpoint: "places",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                switch result {
                case .success(let response):
                    Logger.debug("✅ PlaceService: Place created successfully")
                    DispatchQueue.main.async {
                        // Coin drop first; the milestone celebration (if any)
                        // waits for it — firing together buried the piggy
                        // under the milestone popup.
                        let coinPlayed = PiggyBankDepositView.play(credit: response.piggyBank)
                        let celebrationDelay = coinPlayed ? PiggyBankDepositView.totalDuration : 0
                        DispatchQueue.main.asyncAfter(deadline: .now() + celebrationDelay) {
                            let milestoneShown = PlaceMilestones.celebrateIfNeeded(totalPlaces: response.totalPlaces)
                            guard offersPostSaveNudges else { return }
                            PostSaveOfferPresenter.offer(
                                place: response.place,
                                ownPhotoUrl: (body["ownPhotoUrls"] as? [String])?.first,
                                postcardEligible: response.postcardNudge?.eligible ?? false,
                                milestoneShown: milestoneShown
                            )
                        }
                    }
                    if let photos = response.place.photos {
                        Logger.debug("  Photos in response: \(photos.count)")
                        for (index, photo) in photos.enumerated() {
                            Logger.debug("  Photo \(index + 1): \(photo)")
                        }
                    } else {
                        Logger.debug("  ⚠️ No photos in response")
                    }
                    // Findable from the iOS search bar immediately
                    SpotlightIndexService.shared.indexPlace(response.place)
                    completion(.success(response.place))
                case .failure(let error):
                    // The signal dropped mid-save: keep it rather than lose it
                    if NetworkErrorClassifier.isConnectivityFailure(error), keepForLater() { return }
                    completion(.failure(error))
                }
            }
        )
    }
    
    func updatePlace(id: String, name: String? = nil, description: String? = nil, address: String? = nil, category: PlaceCategory? = nil, customCategory: String? = nil, privacy: PlacePrivacy? = nil, audienceListId: String? = nil, website: String? = nil, phone: String? = nil, tags: [String]? = nil, privateNotes: String? = nil, userRating: Int? = nil,
                     ratingCheckInId: String? = nil, addPhotos: [Data]? = nil, removePhotoUrls: [String]? = nil, onPhotoNudgeEligible: ((Bool) -> Void)? = nil, completion: @escaping (Result<Place, Error>) -> Void) {
        
        var locationCoordinate: CLLocationCoordinate2D?
        var photosUrls: [String]?
        var geocodeError: Error?
        var uploadError: Error?
        
        let taskGroup = DispatchGroup()
        
        // If address is provided, geocode it
        if let address = address {
            taskGroup.enter()
            geocodeAddress(address) { result in
                switch result {
                case .success(let location):
                    locationCoordinate = location
                case .failure(let error):
                    geocodeError = error
                }
                taskGroup.leave()
            }
        }
        
        // If photos are provided, upload them
        if let photos = addPhotos, !photos.isEmpty {
            taskGroup.enter()
            uploadMultipleImages(photos) { result in
                switch result {
                case .success(let urls):
                    photosUrls = urls
                case .failure(let error):
                    uploadError = error
                }
                taskGroup.leave()
            }
        }
        
        // After all async tasks are done, update the place
        taskGroup.notify(queue: .main) {
            // Check for errors
            if let error = geocodeError {
                completion(.failure(error))
                return
            }
            
            if let error = uploadError {
                completion(.failure(error))
                return
            }
            
            // Start building the update body
            var body: [String: Any] = [:]
            
            if let name = name {
                body["name"] = name
            }
            
            if let description = description {
                body["description"] = description
            }

            // Empty string is meaningful here: it clears the note
            if let privateNotes = privateNotes {
                body["privateNotes"] = privateNotes
            }

            if let userRating = userRating {
                body["userRating"] = userRating
            }
            if let ratingCheckInId = ratingCheckInId {
                body["ratingCheckInId"] = ratingCheckInId
            }

            if let newAddress = address {
                body["address"] = newAddress

                // Add location if geocoding was successful
                if let location = locationCoordinate {
                    body["location"] = [
                        "type": "Point",
                        "coordinates": [location.longitude, location.latitude]
                    ]
                }
            }
            
            if let category = category {
                body["category"] = category.rawValue
            }
            
            if let customCategory = customCategory {
                // Debug logging to track custom category values during updates
                Logger.debug("🔍 PlaceService UPDATE: Setting customCategoryId = '\(customCategory)'")
                Logger.debug("🔍 Place ID: \(id)")
                Logger.debug("🔍 Stack trace:")
                Thread.callStackSymbols.prefix(10).forEach { Logger.debug("  \($0)") }
                
                if customCategory.contains("@") || (customCategory.components(separatedBy: " ").count == 2 && customCategory != "Other") {
                    Logger.debug("⚠️ WARNING: Suspicious customCategoryId value during update: '\(customCategory)'")
                    Logger.debug("⚠️ This looks like user data, not a category name!")
                    Logger.debug("⚠️ BLOCKING: Not sending suspicious customCategoryId to backend")
                    // Don't set customCategoryId if it looks like user data
                } else {
                    body["customCategoryId"] = customCategory
                }
            }
            
            if let privacy = privacy {
                body["privacy"] = privacy.rawValue
                // Sent alongside the tier so moving off Inner Circle clears
                // the list in the same write.
                body["audienceListId"] = audienceListId ?? NSNull()
            }
            
            if let website = website {
                body["website"] = website
            }
            
            if let phone = phone {
                body["phone"] = phone
            }
            
            if let tags = tags {
                body["tags"] = tags
            }
            
            // Add new photo URLs if any were uploaded
            if let urls = photosUrls, !urls.isEmpty {
                body["addPhotos"] = urls
            }
            
            // Add URLs of photos to remove
            if let removePhotoUrls = removePhotoUrls, !removePhotoUrls.isEmpty {
                body["removePhotos"] = removePhotoUrls
            }
            
            // Only proceed if there are changes to make
            guard !body.isEmpty else {
                completion(.failure(PlaceError.invalidData))
                return
            }
            
            self.api.request(
                endpoint: "places/\(id)",
                method: .put,
                body: body,
                requiresAuth: true,
                completion: self.createAPICompletion { (result: Result<PlaceResponse, Error>) in
                    if case .success(let response) = result {
                        // First photo added to a venue earns a coin
                        PiggyBankDepositView.play(credit: response.piggyBank)
                        // A photo added here is the user's own by definition —
                        // the caller holds the image, so it decides what to
                        // offer; the server only says whether it may ask.
                        onPhotoNudgeEligible?(response.postcardNudge?.eligible ?? false)
                        completion(.success(response.place))
                    } else if case .failure(let error) = result {
                        completion(.failure(error))
                    }
                }
            )
        }
    }
    
    func deletePlace(id: String, completion: @escaping (Result<Bool, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                if case .success(_) = result {
                    // Post notification to refresh circles data
                    NotificationCenter.default.postOnMain(
                        name: .placeDeleted,
                        userInfo: ["placeId": id]
                    )
                    SpotlightIndexService.shared.removePlace(id: id)
                    completion(.success(true))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    func updatePlaceAddress(id: String, address: String, coordinate: CLLocationCoordinate2D? = nil, completion: @escaping (Result<Place, Error>) -> Void) {
        var body: [String: Any] = ["address": address]
        
        // Add location if coordinates provided
        if let coordinate = coordinate {
            body["location"] = [
                "type": "Point",
                "coordinates": [coordinate.longitude, coordinate.latitude]
            ]
        }
        
        api.request(
            endpoint: "places/\(id)/update-address",
            method: .put,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    /// Report incorrect place info (venue fields are Google-sourced and
    /// read-only — this stores a report and notifies the admin)
    func flagPlaceInfo(placeId: String, message: String, completion: @escaping (Result<Void, Error>) -> Void) {
        api.request(
            endpoint: "places/\(placeId)/flag",
            method: .post,
            body: ["message": message],
            requiresAuth: true
        ) { (result: Result<FlagPlaceResponse, APIError>) in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    // MARK: - Helper Methods

    func geocodeAddress(_ address: String, completion: @escaping (Result<CLLocationCoordinate2D, Error>) -> Void) {
        geocoder.geocodeAddressString(address) { placemarks, error in
            if let error = error {
                Logger.debug("Geocoding failed for address '\(address)': \(error.localizedDescription)")
                completion(.failure(PlaceError.networkError(error)))
                return
            }
            
            guard let placemark = placemarks?.first,
                  let location = placemark.location else {
                Logger.debug("No location found for address: \(address)")
                completion(.failure(PlaceError.locationNotFound))
                return
            }
            
            let coordinate = location.coordinate
            
            // Validate coordinates are within valid ranges
            guard coordinate.latitude >= -90 && coordinate.latitude <= 90 &&
                  coordinate.longitude >= -180 && coordinate.longitude <= 180 &&
                  !(coordinate.longitude == -180 && coordinate.latitude == -180) else {
                Logger.debug("Invalid coordinates from geocoding: \(coordinate)")
                completion(.failure(PlaceError.invalidLocation))
                return
            }
            
            Logger.debug("Successfully geocoded '\(address)' to \(coordinate)")
            completion(.success(coordinate))
        }
    }
    
    func uploadMultipleImages(_ imagesData: [Data], completion: @escaping (Result<[String], Error>) -> Void) {
        let uploadGroup = DispatchGroup()
        var uploadedUrls: [String] = []
        var uploadError: Error?
        
        for imageData in imagesData {
            uploadGroup.enter()
            
            uploadImage(imageData) { result in
                switch result {
                case .success(let url):
                    uploadedUrls.append(url)
                case .failure(let error):
                    uploadError = error
                }
                
                uploadGroup.leave()
            }
        }
        
        uploadGroup.notify(queue: .main) {
            if let error = uploadError {
                completion(.failure(error))
            } else {
                completion(.success(uploadedUrls))
            }
        }
    }
    
    func uploadImage(_ imageData: Data, completion: @escaping (Result<String, Error>) -> Void) {
        uploadImageWithCompression(imageData, compressionQuality: 1.0, attemptNumber: 1, completion: completion)
    }
    
    private func uploadImageWithCompression(_ imageData: Data, compressionQuality: Float, attemptNumber: Int, completion: @escaping (Result<String, Error>) -> Void) {
        // IMPORTANT: Image Compression Strategy
        // Goal: Keep images under 1MB to prevent storage costs and upload failures
        // Strategy: Progressive compression with quality reduction and resizing
        // Note: Backend has a hard limit of 1MB for base64 encoded images
        
        // Log image size
        let imageSizeInKB = Double(imageData.count) / 1024.0
        Logger.debug("📸 Processing image - size: \(String(format: "%.0f", imageSizeInKB)) KB (attempt #\(attemptNumber))")
        
        // CRITICAL: Max size for actual data is ~750KB to ensure base64 encoded version stays under 1MB
        // Base64 encoding increases size by ~33%, so 750KB data -> ~1MB base64
        let maxDataSizeKB: Double = 750 // Target size for actual data
        let maxAttempts = 6
        // More aggressive compression levels to ensure we get under 1MB
        let compressionLevels: [Float] = [0.7, 0.5, 0.3, 0.2, 0.1, 0.05]
        
        var dataToUpload = imageData
        
        // Always check and compress if needed, regardless of attempt number
        if imageSizeInKB > maxDataSizeKB {
            Logger.debug("⚠️ Image size exceeds \(maxDataSizeKB)KB target, compressing...")
            
            // Try to compress the image
            if let image = UIImage(data: imageData) {
                
                // Progressive resizing strategy based on attempt number
                var imageToCompress = image
                
                // Start resizing immediately if image is large
                if imageSizeInKB > 1000 || attemptNumber >= 2 {
                    // More aggressive resizing dimensions
                    let resizeDimensions: [CGFloat] = [1920, 1280, 1024, 800, 640, 480]
                    let dimensionIndex = min(max(0, attemptNumber - 1), resizeDimensions.count - 1)
                    let maxDimension = resizeDimensions[dimensionIndex]
                    
                    let scale = min(maxDimension / image.size.width, maxDimension / image.size.height)
                    if scale < 1.0 {
                        let newSize = CGSize(width: image.size.width * scale, height: image.size.height * scale)
                        UIGraphicsBeginImageContextWithOptions(newSize, false, 1.0)
                        image.draw(in: CGRect(origin: .zero, size: newSize))
                        if let resizedImage = UIGraphicsGetImageFromCurrentImageContext() {
                            imageToCompress = resizedImage
                            Logger.debug("📐 Resized image to \(Int(newSize.width))x\(Int(newSize.height)) (max dimension: \(Int(maxDimension)))")
                        }
                        UIGraphicsEndImageContext()
                    }
                }
                
                // Apply compression with the appropriate quality level
                let compressionIndex = min(attemptNumber - 1, compressionLevels.count - 1)
                if let compressedData = imageToCompress.jpegData(compressionQuality: CGFloat(compressionLevels[compressionIndex])) {
                    let compressedSizeKB = Double(compressedData.count) / 1024.0
                    Logger.debug("📸 Compressed image size: \(String(format: "%.0f", compressedSizeKB)) KB with quality \(compressionLevels[compressionIndex])")
                    
                    // If still too large and we have more attempts available
                    if compressedSizeKB > maxDataSizeKB && attemptNumber < maxAttempts {
                        // Recursively try with next compression level
                        uploadImageWithCompression(compressedData, compressionQuality: compressionLevels[min(attemptNumber, compressionLevels.count - 1)], attemptNumber: attemptNumber + 1, completion: completion)
                        return
                    }
                    
                    // Use the compressed data
                    dataToUpload = compressedData
                }
            } else {
                Logger.debug("⚠️ Unable to create UIImage from data, uploading as is...")
            }
        }
        
        // Convert image data to base64
        let base64String = dataToUpload.base64EncodedString()
        let filename = "place-\(UUID().uuidString).jpg"
        
        // Log base64 size (about 33% larger than original)
        let base64SizeInKB = Double(base64String.count) / 1024.0
        Logger.debug("📸 Base64 encoded size: \(String(format: "%.0f", base64SizeInKB)) KB")
        
        let body: [String: Any] = [
            "image": base64String,
            "filename": filename
        ]
        
        Logger.debug("📤 Sending image upload request...")
        
        api.request(
            endpoint: "upload/image",
            method: .post,
            body: body,
            requiresAuth: true
        ) { (result: Result<ImageUploadResponse, APIError>) in
            switch result {
            case .success(let response):
                Logger.debug("✅ Image uploaded successfully: \(response.url)")
                completion(.success(response.url))
            case .failure(let error):
                Logger.debug("❌ Failed to upload image: \(error)")
                Logger.debug("   Error details: \(error.localizedDescription)")
                
                // Provide more specific error message
                switch error {
                case .httpError(let statusCode, let messageData):
                    let message = messageData.flatMap { String(data: $0, encoding: .utf8) } ?? "Unknown error"
                    Logger.debug("   HTTP Error \(statusCode): \(message)")
                case .serverError:
                    Logger.debug("   Server error - image may be too large or invalid")
                default:
                    Logger.debug("   Error type: \(error)")
                }
                
                completion(.failure(error))
            }
        }
    }
    
    // MARK: - Update Place Order
    
    func updatePlaceOrder(circleId: String, placeIds: [String]) async throws {
        let body: [String: Any] = [
            "placeIds": placeIds
        ]
        
        return try await withCheckedThrowingContinuation { continuation in
            api.request(
                endpoint: "circles/\(circleId)/places/reorder",
                method: .put,
                body: body,
                requiresAuth: true,
                completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                    if case .success(_) = result {
                        continuation.resume()
                    } else if case .failure(let error) = result {
                        continuation.resume(throwing: error)
                    }
                }
            )
        }
    }
    
    // MARK: - Error Mapping
    
    private func mapAPIErrorToPlaceError(_ error: APIError) -> PlaceError {
        switch error {
        case .httpError(_, let data?) where PlaceDuplicate.from(json: data) != nil:
            return .duplicate(PlaceDuplicate.from(json: data)!)
        case .httpError(let statusCode, _):
            // The server's own explanation always beats a canned status
            // string — e.g. the free tier's "up to 15 places per circle"
            // limit arrives as a 403, and "already exists in the target
            // circle" as a 400
            if let message = error.serverMessage {
                return .serverRejected(message)
            }
            switch statusCode {
            case 403:
                return .permissionDenied
            case 404:
                return .notFound
            case 400:
                return .invalidData
            default:
                return .unknown
            }
            
        case .unauthorized:
            return .permissionDenied
            
        case .noInternet, .requestFailed, .invalidURL, .invalidResponse, .decodingFailed, .duplicateRequest:
            return .networkError(error)
            
        case .rateLimited:
            return .networkError(error)
            
        case .serverError, .unknown, .processingFailed, .processingTimeout:
            return .unknown
        }
    }
    
    // MARK: - Like/Unlike Place
    
    func likePlace(id: String, completion: @escaping (Result<Place, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/like",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    // First like on someone else's venue earns a nickel
                    PiggyBankDepositView.play(credit: response.piggyBank)
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    func fetchPlaceLikes(id: String, completion: @escaping (Result<PlaceLikesResponse, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/likes",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceLikesResponse, Error>) in
                if case .success(let response) = result {
                    completion(.success(response))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    // MARK: - Follow/Unfollow Place

    func followPlace(id: String, completion: @escaping (Result<PlaceFollowResponse, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/follow",
            method: .post,
            body: [:],
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceFollowResponse, Error>) in
                completion(result)
            }
        )
    }

    func unfollowPlace(id: String, completion: @escaping (Result<PlaceFollowResponse, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/follow",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceFollowResponse, Error>) in
                completion(result)
            }
        )
    }

    /// The bell on a followed place: its new specials, events and news as
    /// pushes (at most one a day per store). Followers only.
    func setPlaceAlerts(id: String, on: Bool, completion: @escaping (Result<PlaceAlertsResponse, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/follow/alerts",
            method: on ? .post : .delete,
            body: on ? [:] : nil,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceAlertsResponse, Error>) in
                completion(result)
            }
        )
    }

    func fetchPlaceSavers(id: String, completion: @escaping (Result<PlaceSaversResponse, Error>) -> Void) {
        api.request(
            endpoint: "places/\(id)/savers",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceSaversResponse, Error>) in
                completion(result)
            }
        )
    }

    // MARK: - Add Existing Place to Circle

    func addExistingPlaceToCircle(placeId: String, circleId: String, notes: String? = nil, completion: @escaping (Result<Place, Error>) -> Void) {
        var body: [String: Any] = [:]
        
        if let notes = notes {
            body["notes"] = notes
        }
        
        // The API endpoint expects circleId in the URL path, not in the body
        let endpoint = "places/\(placeId)/add-to-circle/\(circleId)"
        Logger.info("Adding existing place to circle - Endpoint: \(endpoint)")
        
        api.request(
            endpoint: endpoint,
            method: .post,
            body: body.isEmpty ? nil : body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                if case .success(let response) = result {
                    // Return the actual place from the response
                    completion(.success(response.place))
                } else if case .failure(let error) = result {
                    completion(.failure(error))
                }
            }
        )
    }
    
    // MARK: - Comments
    
    func getPlaceComments(placeId: String, completion: @escaping (Result<[PlaceComment], Error>) -> Void) {
        Logger.debug("🔍 PlaceService: Fetching comments for place: \(placeId)")
        
        api.request(
            endpoint: "places/\(placeId)/comments",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceCommentsResponse, Error>) in
                switch result {
                case .success(let response):
                    Logger.debug("✅ PlaceService: Received \(response.comments.count) comments")
                    completion(.success(response.comments))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
    
    func addPlaceComment(placeId: String, text: String, completion: @escaping (Result<PlaceComment, Error>) -> Void) {
        let body = ["text": text]
        Logger.debug("💬 PlaceService: Adding comment to place \(placeId): \(text.prefix(50))...")
        
        api.request(
            endpoint: "places/\(placeId)/comments",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceCommentResponse, Error>) in
                switch result {
                case .success(let response):
                    Logger.debug("✅ PlaceService: Comment added successfully with ID: \(response.data.id)")
                    // First comment on someone else's venue earns a coin
                    PiggyBankDepositView.play(credit: response.piggyBank)
                    completion(.success(response.data))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
    
    /// New words on your own comment (or reply); answers the saved comment
    func editPlaceComment(placeId: String, commentId: String, text: String, completion: @escaping (Result<PlaceComment, Error>) -> Void) {
        api.request(
            endpoint: "places/\(placeId)/comments/\(commentId)",
            method: .patch,
            body: ["text": text],
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceCommentResponse, Error>) in
                completion(result.map { $0.data })
            }
        )
    }

    func deletePlaceComment(placeId: String, commentId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        api.request(
            endpoint: "places/\(placeId)/comments/\(commentId)",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                switch result {
                case .success:
                    completion(.success(()))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
    
    func likeComment(placeId: String, commentId: String, completion: @escaping (Result<(liked: Bool, likesCount: Int, piggyBank: PiggyBankCredit?), Error>) -> Void) {
        api.request(
            endpoint: "places/\(placeId)/comments/\(commentId)/like",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<LikeCommentResponse, Error>) in
                switch result {
                case .success(let response):
                    completion(.success((liked: response.liked, likesCount: response.likesCount, piggyBank: response.piggyBank)))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
    
    func addPlaceCommentReply(placeId: String, commentId: String, text: String, completion: @escaping (Result<PlaceComment, Error>) -> Void) {
        let requestBody = ["text": text]
        
        api.request(
            endpoint: "places/\(placeId)/comments/\(commentId)/replies",
            method: .post,
            body: requestBody,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceCommentResponse, Error>) in
                switch result {
                case .success(let response):
                    completion(.success(response.data))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
    
    func getPlaceCommentReplies(placeId: String, commentId: String, completion: @escaping (Result<[PlaceComment], Error>) -> Void) {
        Logger.debug("📡 PlaceService: Fetching replies for comment \(commentId) on place \(placeId)")
        
        api.request(
            endpoint: "places/\(placeId)/comments/\(commentId)/replies",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceCommentsResponse, Error>) in
                switch result {
                case .success(let response):
                    Logger.debug("✅ PlaceService: Received PlaceCommentsResponse with \(response.comments.count) replies")
                    Logger.debug("   Response.success: \(response.success)")
                    for (index, reply) in response.comments.enumerated() {
                        Logger.debug("   Reply \(index): id=\(reply.id), text=\(reply.text)")
                    }
                    completion(.success(response.comments))
                case .failure(let error):
                    Logger.debug("❌ PlaceService: Failed to fetch replies: \(error)")
                    completion(.failure(error))
                }
            }
        )
    }
    
    // MARK: - Move Place to Different Circle
    
    func movePlaceToCircle(placeId: String, targetCircleId: String, completion originalCompletion: @escaping (Result<Place, Error>) -> Void) {
        let completion: (Result<Place, Error>) -> Void = { result in
            if case .success = result { LastSaveCircleStore.record(targetCircleId) }
            originalCompletion(result)
        }
        let body: [String: Any] = [
            "targetCircleId": targetCircleId
        ]
        
        api.request(
            endpoint: "places/\(placeId)/move",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<PlaceResponse, Error>) in
                switch result {
                case .success(let response):
                    completion(.success(response.place))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        )
    }
}

// MARK: - Response Types

struct PlacesResponse: Decodable {
    let success: Bool
    /// Lossy on purpose: a single place the client can't decode (a new server
    /// field shape, a half-written doc) used to fail the WHOLE response, so one
    /// bad row blanked an entire circle. Drop the bad element, keep the rest.
    let places: [Place]

    private enum CodingKeys: String, CodingKey { case success, places }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        success = (try? container.decode(Bool.self, forKey: .success)) ?? true
        places = (try? container.decode(LossyDecodableArray<Place>.self, forKey: .places))?.elements ?? []
    }
}

struct PlaceResponse: Decodable {
    let success: Bool
    let place: Place
    // User's live place count after this add (drives milestone celebrations)
    let totalPlaces: Int?
    // FavCoin credit for this add (drives the piggy-bank deposit animation).
    // Optional: absent on old servers or when the credit didn't apply.
    let piggyBank: PiggyBankCredit?
    // Whether the "send a postcard from here?" offer may be made for this
    // save. Absent when the save had no photo, or on an old server.
    let postcardNudge: PostcardNudge?
}

/// The server's answer to "may the post-save postcard offer run?" — it owns
/// the fortnightly cooldown, shared with the home daily card.
struct PostcardNudge: Codable {
    let eligible: Bool
}

struct FlagPlaceResponse: Decodable {
    let success: Bool
}

struct MyPlacesResponse: Decodable {
    let success: Bool
    // Lossy: one malformed place must not blank the whole check-in list
    let data: LossyDecodableArray<Place>
}

struct PlaceCommentsResponse: Decodable {
    let success: Bool
    let comments: [PlaceComment]
}

struct PlaceCommentResponse: Decodable {
    let success: Bool
    let data: PlaceComment
    let piggyBank: PiggyBankCredit?
}

struct LikeCommentResponse: Decodable {
    let success: Bool
    let liked: Bool
    let likesCount: Int
    /// FavCoins for hearting someone's comment (nil on unlike/own/dup)
    let piggyBank: PiggyBankCredit?
}

struct PlaceLikesResponse: Decodable {
    let success: Bool
    let likes: [User]
    let count: Int
    /// Same order as `likes`: each liker's city and place count (only those
    /// two are filled; empty from an older server)
    let stories: [PlaceSaverStory]
    let place: PlaceSaversHeader?

    private enum CodingKeys: String, CodingKey { case success, likes, count, place }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        success = try c.decode(Bool.self, forKey: .success)
        likes = try c.decode([User].self, forKey: .likes)
        count = try c.decode(Int.self, forKey: .count)
        let decoded = (try? c.decode([PlaceSaverStory].self, forKey: .likes)) ?? []
        stories = decoded.count == likes.count ? decoded : likes.map { _ in PlaceSaverStory() }
        place = try? c.decodeIfPresent(PlaceSaversHeader.self, forKey: .place)
    }
}

struct PlaceSaversResponse: Decodable {
    let success: Bool
    let savers: [User]
    let count: Int
    let totalCount: Int
    /// Same order as `savers`: what each one's visible saves say (empty
    /// stories from an older server)
    let stories: [PlaceSaverStory]
    let place: PlaceSaversHeader?

    private enum CodingKeys: String, CodingKey { case success, savers, count, totalCount, place }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        success = try c.decode(Bool.self, forKey: .success)
        savers = try c.decode([User].self, forKey: .savers)
        count = try c.decode(Int.self, forKey: .count)
        totalCount = try c.decode(Int.self, forKey: .totalCount)
        let decoded = (try? c.decode([PlaceSaverStory].self, forKey: .savers)) ?? []
        stories = decoded.count == savers.count ? decoded : savers.map { _ in PlaceSaverStory() }
        place = try? c.decodeIfPresent(PlaceSaversHeader.self, forKey: .place)
    }
}

struct PlaceAlertsResponse: Decodable {
    let success: Bool
    let alertsOn: Bool
    let alertFollowersCount: Int?
}

struct PlaceFollowResponse: Decodable {
    let success: Bool
    let following: Bool
    let followersCount: Int
    let globalPlaceId: String?
    let circleId: String?
}

// MARK: - PlaceComment Model

struct PlaceComment: Codable, Identifiable {
    let id: String
    let placeId: String
    let userId: String
    let text: String
    private(set) var likes: [String]? // Array of user IDs who liked the comment
    private(set) var likesCount: Int? // Count for efficient display
    let parentCommentId: String? // For replies
    let replyCount: Int? // Number of replies to this comment
    let createdAt: Date
    let user: User? // Populated when fetching comments
    /// True when the author is the venue's verified owner — renders the
    /// "Owner" badge so replies read as the store speaking
    let isVenueOwner: Bool?
    /// When its author last changed the words; nil for a comment never edited
    private(set) var editedAt: Date? = nil

    enum CodingKeys: String, CodingKey {
        case id = "_id"
        case placeId, userId, text, likes, likesCount, parentCommentId, replyCount, createdAt, user, isVenueOwner, editedAt
    }

    /// The saved copy of an edited comment, with what only the list knew: the
    /// author's details and the OWNER badge (the edit answers the comment alone)
    func keepingDetails(of old: PlaceComment) -> PlaceComment {
        PlaceComment(id: id, placeId: placeId, userId: userId, text: text, likes: likes, likesCount: likesCount,
                     parentCommentId: parentCommentId, replyCount: replyCount ?? old.replyCount, createdAt: createdAt,
                     user: user ?? old.user, isVenueOwner: isVenueOwner ?? old.isVenueOwner, editedAt: editedAt)
    }
    
    // Helper properties
    var isLikedByCurrentUser: Bool {
        isLiked(by: AuthService.shared.getUserId())
    }

    func isLiked(by userId: String?) -> Bool {
        guard let userId, let likes else { return false }
        return likes.contains(userId)
    }
    
    var displayLikesCount: Int {
        return likesCount ?? likes?.count ?? 0
    }

    /// This person's heart on or off, with the count the server gave (or a
    /// step up/down while the tap is in flight). A comment screen keeps the
    /// result, so the heart shows (Wes, 2026-11-03: it reloaded the old copy).
    /// `me` is read once: before and after must be about the same person.
    func withLike(_ liked: Bool, count: Int? = nil, me: String? = AuthService.shared.getUserId()) -> PlaceComment {
        var copy = self
        guard let me else { return copy }
        var ids = (likes ?? []).filter { $0 != me }
        if liked { ids.append(me) }
        copy.likes = ids
        let was = displayLikesCount
        let wasLiked = isLiked(by: me)
        copy.likesCount = count ?? max(0, was + (liked == wasLiked ? 0 : (liked ? 1 : -1)))
        return copy
    }
    
    var isReply: Bool {
        return parentCommentId != nil
    }
    
    var displayReplyCount: Int {
        return replyCount ?? 0
    }
    
    var hasReplies: Bool {
        return displayReplyCount > 0
    }
    
    var replyCountText: String {
        let count = displayReplyCount
        if count == 0 {
            return ""
        } else if count == 1 {
            return "1 reply"
        } else {
            return "\(count) replies"
        }
    }
    
    var isMyComment: Bool {
        return AuthService.shared.isMe(userId)
    }
    
    var displayAuthorName: String {
        if isMyComment {
            return "You"
        } else if let user = user {
            return user.displayName
        }
        return "Unknown"
    }
}

extension Place {
    /// `addedBy` on a place built from the shared venue record alone: no one's
    /// save stands behind it (a catalog hit from search, a store link)
    static let venueRecordOwner = "unknown"

    /// The page shows the venue, not anyone's save of it
    var isVenueRecordOnly: Bool { addedBy == Place.venueRecordOwner && addedByUser == nil }
}
