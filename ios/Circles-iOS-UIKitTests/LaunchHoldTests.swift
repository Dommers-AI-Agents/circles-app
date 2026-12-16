import Testing
@testable import Circles_iOS

/// A background launch builds nothing until the app reaches the screen; a
/// normal launch builds once, at that same first arrival.
struct LaunchHoldTests {
    @Test func aLaunchHoldsTheInterfaceUntilTheAppReachesTheScreen() {
        var hold = LaunchHold()
        let held = hold.shouldHold()
        #expect(held)
        #expect(hold.holding)
        // The arrival builds it, once
        let first = hold.cameOnScreen()
        let second = hold.cameOnScreen()
        #expect(first)
        #expect(!second)
        #expect(!hold.holding)
    }

    @Test func onceOnScreenNothingIsHeld() {
        var hold = LaunchHold()
        _ = hold.cameOnScreen()
        // Signing in at the login screen, a retry from the splash screen
        let held = hold.shouldHold()
        #expect(!held)
        #expect(!hold.holding)
    }

    @Test func arrivingWithNothingHeldReleasesNothing() {
        var hold = LaunchHold()
        // Signed out at launch: the login screen is never held
        let released = hold.cameOnScreen()
        #expect(!released)
    }

    @Test func askingTwiceWhileHeldStillBuildsOnce() {
        var hold = LaunchHold()
        _ = hold.shouldHold()
        let heldAgain = hold.shouldHold()
        let first = hold.cameOnScreen()
        let second = hold.cameOnScreen()
        #expect(heldAgain)
        #expect(first)
        #expect(!second)
    }

    @Test func signingOutWhileHeldReleasesNothing() {
        var hold = LaunchHold()
        _ = hold.shouldHold()
        hold.signedOut()
        let released = hold.cameOnScreen()
        #expect(!released)
        // And the next sign-in, now on screen, is built at once
        let held = hold.shouldHold()
        #expect(!held)
    }
}
