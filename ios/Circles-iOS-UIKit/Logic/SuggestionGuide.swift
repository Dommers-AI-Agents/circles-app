import Foundation

/// The rules behind the Suggestions screens (Wes, 2026-12-09: "Remember we
/// want to lead users to do things and these pages don't lead at all").
/// Which of your places to offer first, the lines that start a message, and
/// what each empty screen says. Pure, no UIKit.
enum SuggestionGuide {

    // MARK: - Your places to suggest

    /// What a place offers the picker: enough to rank it
    struct Candidate: Equatable {
        var id: String
        var name: String
        /// Your own 0–10 score (nil = not rated)
        var userRating: Int?
        var hasPhoto: Bool
        var savedAt: Date
    }

    /// The places worth suggesting first: the ones you scored highest, then
    /// ones with a photo (they make a better card), newest saves breaking
    /// ties. Places you rated under 6 aren't ones you'd tell a friend about.
    /// No repeats by id or by name.
    static func quickPicks(_ places: [Candidate], limit: Int = 8) -> [Candidate] {
        var seenIds = Set<String>()
        var seenNames = Set<String>()
        let usable = places.filter { place in
            let name = place.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !name.isEmpty, (place.userRating ?? 10) >= 6 else { return false }
            return seenIds.insert(place.id).inserted && seenNames.insert(name).inserted
        }
        return usable.sorted { a, b in
            let ra = a.userRating ?? -1, rb = b.userRating ?? -1
            if ra != rb { return ra > rb }
            if a.hasPhoto != b.hasPhoto { return a.hasPhoto }
            return a.savedAt > b.savedAt
        }.prefix(limit).map { $0 }
    }

    // MARK: - Starting the message

    /// Tap-to-use openers under the message box. Each one names the place,
    /// so a single tap makes a message worth sending. Without a place they
    /// still read well.
    static func starters(placeName: String?, recipientName: String?) -> [String] {
        let place = placeName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let first = recipientName.map(firstName) ?? ""
        if place.isEmpty {
            return [
                "You have to try this place.",
                "My new favorite spot.",
                "Go here next time you're out."
            ]
        }
        var lines = [
            "You have to try \(place).",
            "\(place) is my new favorite. Order the ",
            "Next time you're nearby, stop at \(place).",
            "\(place) is perfect for date night."
        ]
        if !first.isEmpty { lines.insert("\(first), you'd love \(place).", at: 0) }
        return lines
    }

    /// The prompt inside the empty message box
    static func placeholder(placeName: String?, recipientName: String?) -> String {
        if let who = recipientName.map(firstName), !who.isEmpty {
            return "Tell \(who) why they'd love it. What should they order?"
        }
        if let place = placeName, !place.isEmpty {
            return "Why go to \(place)? What should people order?"
        }
        return "What should people order? When's the best time to go?"
    }

    /// The send button's words: says exactly who gets it
    static func sendTitle(recipientName: String?) -> String {
        if let who = recipientName.map(firstName), !who.isEmpty { return "Send to \(who)" }
        return "Share with my network"
    }

    // MARK: - Empty screens

    enum Feed { case network, forYou }

    struct Intro: Equatable {
        var title: String
        var body: String
    }

    /// What the top card says when the list is empty: what suggestions are
    /// for, not a slogan
    static func intro(for feed: Feed) -> Intro {
        switch feed {
        case .network:
            return Intro(title: "Tell your people where to go",
                         body: "Pick a place you love and say why. It shows up here for everyone in your network, with your note and a link to the place.")
        case .forYou:
            return Intro(title: "Places picked just for you",
                         body: "When a friend sends you a place, it lands here. Send one first and they'll know you're up for it.")
        }
    }

    static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }
}
