import Foundation

/// The social-proof line on a person's card: which people you know follow
/// them (Wes, 2026-12-09: someone is likelier to follow a person their
/// friends already follow). Pure, so the wording is tested.
enum KnownByCopy {
    /// "Followed by Ann Lee", "… Ann Lee and Bob Ray",
    /// "… Ann Lee, Bob Ray and Cara", "… Ann Lee, Bob Ray + 3 more you know".
    /// `names` are the people shown (best first); `total` counts everyone.
    /// Nil when there is nobody to name.
    static func line(names: [String], total: Int?) -> (text: String, names: [String])? {
        let clean = names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !clean.isEmpty else { return nil }
        let count = max(total ?? clean.count, clean.count)

        if count > 3 || (count > clean.count && clean.count >= 2) {
            let named = Array(clean.prefix(2))
            let more = count - named.count
            return ("Followed by \(named.joined(separator: ", ")) + \(more) more you know", named)
        }
        if count > clean.count {
            // One name and others we couldn't name
            let more = count - 1
            return ("Followed by \(clean[0]) + \(more) more you know", [clean[0]])
        }
        switch clean.count {
        case 1: return ("Followed by \(clean[0])", clean)
        case 2: return ("Followed by \(clean[0]) and \(clean[1])", clean)
        default:
            let named = Array(clean.prefix(3))
            return ("Followed by \(named[0]), \(named[1]) and \(named[2])", named)
        }
    }

    /// "Salvatore" from "Salvatore A Sgroi"; a one-word name stays whole
    static func firstName(_ name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.split(separator: " ").first.map(String.init) ?? trimmed
    }

    /// The server's own reason already says who follows them ("Followed by
    /// Ann + 2 others"): the faces line replaces it rather than repeat it.
    static func repeats(reason: String?) -> Bool {
        (reason ?? "").trimmingCharacters(in: .whitespaces).hasPrefix("Followed by")
    }
}
