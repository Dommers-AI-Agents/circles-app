import CoreLocation

/// What My Visits → Visit Tracking Status says, and the one thing it offers
/// to do about it. Every state that isn't "working" has a way forward on
/// the card itself (Wes, 2026-12-08: "it says tracking disabled but doesn't
/// give you a button to turn it on").
struct VisitTrackingStatusPlan: Equatable {

    enum Tone: Equatable { case good, warning, blocked, neutral }

    enum Action: Equatable {
        /// Switch the app's own tracking on (and ask iOS if it never has been)
        case turnOn
        /// Only iOS Settings can change it (Always Allow, or access denied)
        case openSettings
    }

    let text: String
    let tone: Tone
    let action: Action?

    var actionTitle: String? {
        switch action {
        case .turnOn: return "Turn On"
        case .openSettings: return "Open Settings"
        case nil: return nil
        }
    }

    static func make(authorization: CLAuthorizationStatus, trackingEnabled: Bool) -> VisitTrackingStatusPlan {
        switch authorization {
        case .authorizedAlways:
            return trackingEnabled
                ? .init(text: "Tracking is on. Places you spend time at show up here.", tone: .good, action: nil)
                : .init(text: "Tracking is off.", tone: .warning, action: .turnOn)
        case .authorizedWhenInUse:
            // Visits need Always; the app switch alone can't fix this
            return trackingEnabled
                ? .init(text: "Limited: set Location to \"Always\" so visits are noticed while the app is closed.",
                        tone: .warning, action: .openSettings)
                : .init(text: "Tracking is off.", tone: .warning, action: .turnOn)
        case .denied, .restricted:
            return .init(text: "Location access is off for FavCircles. Turn it on in Settings to track visits.",
                         tone: .blocked, action: .openSettings)
        case .notDetermined:
            return .init(text: "Tracking is off. Turn it on to see the places you visit.", tone: .neutral, action: .turnOn)
        @unknown default:
            return .init(text: "Location status unknown.", tone: .neutral, action: .openSettings)
        }
    }
}
