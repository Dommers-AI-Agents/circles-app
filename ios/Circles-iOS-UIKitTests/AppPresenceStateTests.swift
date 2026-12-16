import Testing
@testable import Circles_iOS

struct AppPresenceStateTests {

    @Test func aLaunchIsNotOnScreenUntilItComesForward() {
        var state = AppPresenceState()
        #expect(state.isOnScreen == false)
        #expect(state.cameForward() == true)
        #expect(state.isOnScreen == true)
    }

    @Test func aBackgroundLaunchNeverCountsAsOnScreen() {
        var state = AppPresenceState()
        // Launched in the background, then suspended: nothing was on screen to leave
        #expect(state.wentToBackground() == false)
        #expect(state.isOnScreen == false)
        // Opened by the person later
        #expect(state.cameForward() == true)
        #expect(state.isOnScreen == true)
    }

    @Test func repeatedSignalsCountAsOneArrival() {
        var state = AppPresenceState()
        // willEnterForeground, didBecomeActive and the scene all fire
        #expect(state.cameForward() == true)
        #expect(state.cameForward() == false)
        #expect(state.cameForward() == false)
    }

    @Test func leavingAndReturningAreOneEventEach() {
        var state = AppPresenceState()
        _ = state.cameForward()
        #expect(state.wentToBackground() == true)
        #expect(state.isOnScreen == false)
        #expect(state.wentToBackground() == false)
        #expect(state.cameForward() == true)
        // Control Center closing: active again without having left
        #expect(state.cameForward() == false)
        #expect(state.isOnScreen == true)
    }
}
