import Testing
@testable import Circles_iOS

/// Coming back to the app while Sleep Sounds is playing lands on the sound —
/// unless doing so would dismiss something or re-open the page already showing.
struct NowPlayingReturnGateTests {
    private func playing(signedIn: Bool = true, modal: Bool = false, top: String? = nil) -> NowPlayingReturnGate.Context {
        .init(isPlaying: true, isSignedIn: signedIn, hasModal: modal, topWidgetId: top)
    }

    @Test func returningWhileTheSoundPlaysOpensIt() {
        #expect(NowPlayingReturnGate.shouldOpenSleepSounds(playing()))
    }

    @Test func nothingPlayingMeansNothingChanges() {
        var c = playing(); c.isPlaying = false
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(c))
    }

    /// The navigation pops to root and dismisses whatever is presented. Over
    /// an Apple Pay sheet or the postcard composer that is destructive, so a
    /// modal always wins over the sound.
    @Test func neverOverAModal() {
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(playing(modal: true)))
    }

    /// A Home Screen shortcut or a link says where to go. With rain playing,
    /// the Widgets shortcut used to land on Sleep Sounds instead.
    @Test func aShortcutOrLinkKeepsItsOwnDestination() {
        var c = playing(); c.cameWithDestination = true
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(c))
    }

    @Test func notWhenItIsAlreadyTheScreen() {
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(playing(top: "sleepsounds")))
    }

    /// Switching away for ten seconds mid-postcard and coming back must not
    /// throw the draft away just because a sound is on.
    @Test func notWhileAnotherWidgetIsMidTask() {
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(playing(top: "postcard")))
    }

    @Test func notWhenSignedOut() {
        #expect(!NowPlayingReturnGate.shouldOpenSleepSounds(playing(signedIn: false)))
    }
}
