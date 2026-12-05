import Foundation

/// A points scan with Location off for FavCircles (Wes, 2026-12-05: "We
/// should ask a user that has their location off to turn it on for the
/// rewards"): no points until it's on. Pure.
enum ScanLocationCopy {
    static let offTitle = "Turn on Location to earn points"

    static func offMessage(storeName: String) -> String {
        "Points at \(storeName) are for visits, so FavCircles checks your phone is at the store when you scan. Your location isn\u{2019}t shared with the store. Turn on Location for FavCircles, then scan again."
    }

    static let openSettings = "Open Settings"
}
