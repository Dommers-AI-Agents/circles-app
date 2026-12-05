import Foundation

/// The first time the app opens after a friend's card brought someone in
/// through the App Clip (Wes, 2026-12-03: "a tutorial that shows ... your
/// profile page, your saved places and then continues with the tutorial of
/// the app"). On the friend's profile: who they are, their circles, their
/// places on the map; then the app's own first run. Pure.
enum FriendWelcomeGuideCopy {
    static func stops(friendName: String, connected: Bool) -> [ScreenGuideCopy.Stop] {
        [
            ScreenGuideCopy.Stop(
                title: connected ? "You\u{2019}re connected with \(friendName)" : "Request sent to \(friendName)",
                message: connected
                    ? "This is \(friendName)\u{2019}s profile. Connected means you each see the places the other shares with friends, never the private ones."
                    : "This is \(friendName)\u{2019}s profile. Once \(friendName) accepts, you each see the places the other shares with friends."),
            ScreenGuideCopy.Stop(
                title: "\(friendName)\u{2019}s circles",
                message: "Circles are lists of places: coffee, date night, the trails they ride. Tap one to see every place in it, with \(friendName)\u{2019}s notes."),
            ScreenGuideCopy.Stop(
                title: "\(friendName)\u{2019}s map",
                message: "Every pin is a place \(friendName) loves, all on one map. Tap one to see it or save it to your own circles. Circles and Map switch up top.")
        ]
    }

    /// The first run is next for a new account; a returning one just carries on
    static func finish(friendName: String, isFirstRun: Bool) -> ScreenGuideCopy.Finish {
        isFirstRun
            ? ScreenGuideCopy.Finish(
                title: "Now, your own map",
                message: "Next, a quick tour of FavCircles: add the places you love, and \(friendName) sees them too.",
                next: nil,
                back: "Start the tour")
            : ScreenGuideCopy.Finish(title: nil, message: nil, next: nil, back: "Done")
    }
}
