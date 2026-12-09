import Foundation

/// The one check-in icon: the walking figure going in, with the bar at his
/// right (Wes, 2026-12-09: the door was a miss; "put it back to the way it
/// was with the guy but put the | to their right"). Apple's
/// figure.walk.arrival has the bar on the left, so the app carries a mirrored
/// copy as a custom symbol (`symbolAssetName`, traced from Apple's). `name` is
/// the token passed around; `UIImage.appSymbol` / `UIImage.checkInIcon` turn it
/// into the mirrored one, and a screen that still uses `UIImage(systemName:)`
/// shows Apple's unmirrored figure, never a blank.
enum CheckInSymbol {
    static let name = "figure.walk.arrival"
    /// The mirrored custom symbol in Assets.xcassets
    static let symbolAssetName = "checkin.walk.in"
    /// Home Screen menus can't mirror a symbol: an asset copy, already mirrored
    static let shortcutAssetName = "CheckInWalkIn"
}
