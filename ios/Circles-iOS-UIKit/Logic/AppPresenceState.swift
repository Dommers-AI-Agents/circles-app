import Foundation

/// Whether the app is on screen, for work that should only run while
/// someone is looking (the live stream, the message and bell polls).
///
/// A launch starts "not yet on screen": iOS also launches the app in the
/// background (a push, a location event, background fetch), and the app's
/// own state can't be asked (it reads `.background` early in a normal launch
/// and at willEnterForeground). So the first "came forward" signal is what
/// says a person opened it. Pure: no UIKit.
struct AppPresenceState: Equatable {

    /// A foreground signal has arrived at least once since launch
    private(set) var hasReachedForeground = false
    /// The app went to the background and has not come back
    private(set) var inBackground = false

    var isOnScreen: Bool {
        RealtimePolicy.liveWorkAllowed(hasReachedForeground: hasReachedForeground, inBackground: inBackground)
    }

    /// willEnterForeground, didBecomeActive or a scene activation. True only
    /// when this is the arrival: several signals fire per return, and
    /// didBecomeActive also fires after Control Center or a system alert.
    mutating func cameForward() -> Bool {
        let wasOnScreen = isOnScreen
        hasReachedForeground = true
        inBackground = false
        return !wasOnScreen
    }

    /// didEnterBackground. True when the app was on screen until now.
    mutating func wentToBackground() -> Bool {
        let wasOnScreen = isOnScreen
        inBackground = true
        return wasOnScreen
    }
}
