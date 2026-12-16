import Foundation

/// Whether the signed-in interface is built now or held until the app
/// reaches the screen (capacity audit, 2026-12-16).
///
/// iOS also launches the app in the background (a silent push, a location
/// event). Home was built then too, and its first load sent about a dozen
/// requests (connections, active relationships, following, network circles,
/// the map's places) with nobody looking. So the interface waits for the
/// first sign that a person opened the app. On a normal launch that sign
/// arrives in the same moment, before the first frame, so nothing is later.
///
/// Pure: no UIKit, no services.
struct LaunchHold: Equatable {

    /// The app has been on screen at least once since launch
    private(set) var reachedScreen = false
    /// The signed-in interface is waiting to be built
    private(set) var holding = false

    /// The signed-in interface was asked for. True = wait, don't build it.
    mutating func shouldHold() -> Bool {
        if reachedScreen { return false }
        holding = true
        return true
    }

    /// The app reached the screen. True = build the interface that was held
    /// (once: later arrivals have nothing to release).
    mutating func cameOnScreen() -> Bool {
        reachedScreen = true
        let release = holding
        holding = false
        return release
    }

    /// Signed out while waiting: the held interface is no longer wanted
    mutating func signedOut() {
        holding = false
    }
}
