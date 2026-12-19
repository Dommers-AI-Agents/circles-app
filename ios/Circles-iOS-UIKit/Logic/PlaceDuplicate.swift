import Foundation

/// The server's "you already saved this place" answer to a save
/// (400 `DUPLICATE_PLACE`), which replaced Add Place downloading every
/// circle's places before it would save.
struct PlaceDuplicate: Equatable {
    let placeId: String
    let placeName: String?
    let circleId: String?
    let circleName: String?

    /// "You already have Atlantic Club in your "Gym" circle. What would you like to do?"
    var message: String {
        let place = placeName.map { "\"\($0)\"" } ?? "this place"
        if let circleName { return "You already have \(place) in your \"\(circleName)\" circle. What would you like to do?" }
        return "You already saved \(place). What would you like to do?"
    }

    /// The fact alone, for anywhere that can only show words:
    /// "You already have "USPS" in Google Imports."
    var summary: String {
        let place = placeName.map { "\"\($0)\"" } ?? "this place"
        if let circleName { return "You already have \(place) in \(circleName)." }
        return "You already saved \(place)."
    }

    /// What Add Place offers, given the circle the person was saving to
    /// (Wes, 2026-12-19: the USPS was in Google Imports and he was saving it
    /// to Charlotte NC). Same circle: only open it.
    enum Choice: Equatable {
        case move(toCircle: String)
        case alsoAdd(toCircle: String)
        case open
    }

    func choices(targetCircleId: String, targetCircleName: String?) -> [Choice] {
        let target = (targetCircleName?.isEmpty == false) ? targetCircleName! : "this circle"
        if let circleId, circleId == targetCircleId { return [.open] }
        // Moving needs a circle it's in; a save outside any circle can only be added again
        return (circleId == nil ? [] : [.move(toCircle: target)]) + [.alsoAdd(toCircle: target), .open]
    }

    static func title(_ choice: Choice) -> String {
        switch choice {
        case .move(let circle): return "Move to \(circle)"
        case .alsoAdd(let circle): return "Also add to \(circle)"
        case .open: return "Open it"
        }
    }

    /// The question above the choices
    func question(targetCircleId: String) -> String {
        if let circleId, circleId == targetCircleId { return summary }
        return summary + " Move it, keep it in both, or open the one you have?"
    }

    /// nil unless the error is that answer.
    static func from(_ error: Error) -> PlaceDuplicate? {
        if case PlaceError.duplicate(let duplicate) = error { return duplicate }
        guard let apiError = error as? APIError, case .httpError(_, let data) = apiError, let data else { return nil }
        return from(json: data)
    }

    static func from(json data: Data) -> PlaceDuplicate? {
        guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              body["code"] as? String == "DUPLICATE_PLACE",
              let placeId = body["existingPlaceId"] as? String, !placeId.isEmpty else { return nil }
        return PlaceDuplicate(placeId: placeId,
                              placeName: body["existingPlaceName"] as? String,
                              circleId: body["existingCircleId"] as? String,
                              circleName: body["existingCircleName"] as? String)
    }
}
