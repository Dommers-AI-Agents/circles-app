import Contacts
import CoreLocation
import MapKit

/// Where a typed zip is, for "near you" (Wes, 2026-12-09: the generic Join
/// clip went zip → people and never offered places, because one free-form
/// geocode of "28203" came back empty and the favorites step was skipped).
/// Tries a postal-address geocode, then a plain one, then Apple Maps search;
/// nil only when all three fail, and the favorites step still shows (search
/// box only).
enum ClipZipLocator {

    static func locate(zip: String, placemark: CLPlacemark?) async -> CLLocationCoordinate2D? {
        if let spot = valid(placemark?.location?.coordinate) { return spot }

        let address = CNMutablePostalAddress()
        address.postalCode = zip
        address.isoCountryCode = "US"
        if let spot = valid(try? await CLGeocoder().geocodePostalAddress(address).first?.location?.coordinate) { return spot }

        if let spot = valid(try? await CLGeocoder().geocodeAddressString("\(zip), United States").first?.location?.coordinate) {
            return spot
        }

        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = zip
        request.resultTypes = .address
        let item = try? await MKLocalSearch(request: request).start().mapItems.first
        return valid(item?.placemark.coordinate)
    }

    private static func valid(_ spot: CLLocationCoordinate2D?) -> CLLocationCoordinate2D? {
        guard let spot, CLLocationCoordinate2DIsValid(spot), spot.latitude != 0 || spot.longitude != 0 else { return nil }
        return spot
    }
}
