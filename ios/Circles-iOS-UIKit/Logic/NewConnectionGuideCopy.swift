import Foundation

/// The words of the walk through a new connection's profile (Wes,
/// 2026-12-14: "when they accept, a new flow should start to walk them
/// through the new accepted user's profile … the person that accepted should
/// get a similar flow"). Both people get it: the one whose request was
/// accepted (`theyAccepted`, from the push or the alert) and the one who
/// accepted (`iAccepted`). Pure, tested; App/NewConnectionWalk runs it.
enum NewConnectionGuideCopy {
    enum Role: Equatable {
        /// My request was accepted: tapped "Heather accepted your request"
        case theyAccepted
        /// I accepted their request
        case iAccepted
    }

    static func stops(friendName name: String, role: Role) -> [ScreenGuideCopy.Stop] {
        [
            ScreenGuideCopy.Stop(
                title: role == .theyAccepted ? "\(name) accepted!" : "You and \(name) are connected",
                message: "This is \(name)\u{2019}s profile. Connected means you each see the places the other shares with friends, never the private ones."),
            ScreenGuideCopy.Stop(
                title: "\(name)\u{2019}s circles",
                message: "Circles are lists of places: coffee, date night, the trails they ride. Tap one to see every place in it, with \(name)\u{2019}s notes."),
            ScreenGuideCopy.Stop(
                title: "\(name)\u{2019}s map",
                message: "Every pin is a place \(name) loves. Tap one to see it, or save it to your own circles. Circles and Map switch up top."),
            ScreenGuideCopy.Stop(
                title: "Say hi",
                message: role == .theyAccepted
                    ? "Thank \(name) for connecting, or ask for their go-to spot. Messages start right here."
                    : "Send \(name) a hello, or a place you think they\u{2019}d love. Messages start right here.")
        ]
    }

    /// The last card: give them something to explore back
    static func finish(friendName name: String) -> ScreenGuideCopy.Finish {
        ScreenGuideCopy.Finish(
            title: "Your turn",
            message: "Add a place you love and \(name) sees it on your map too. The more you both add, the better it gets.",
            next: ScreenGuideCopy.addPlaceNext,
            back: "Done")
    }

    /// "Heather" from "Heather Smith"; the whole name when there's one word;
    /// "your new connection" when there's none.
    static func shortName(_ displayName: String?) -> String {
        let trimmed = (displayName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = trimmed.split(separator: " ").first, !first.isEmpty else { return "your new connection" }
        return String(first)
    }
}
