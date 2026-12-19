import Foundation

/// The initials a place is known by (Wes, 2026-12-19: "Usps" never found
/// "United States Postal Service"). Names of 2+ words give their initials,
/// with and without the small words ("The Home Depot" → thd; "Bank of
/// America" → boa). Only whole initials of 3–8 letters count: part of them
/// ("usp") or a 2-letter one would match far too much. The server indexes
/// the same rule (backend/utils/searchTokens nameInitials). Pure.
enum NameInitials {
    static let skipped: Set<String> = ["of", "the", "and", "a", "an", "at", "in", "on", "for", "de", "la", "le", "el", "y"]

    static func initials(of name: String) -> [String] {
        let words = name
            .replacingOccurrences(of: "'", with: "").replacingOccurrences(of: "\u{2019}", with: "")
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .lowercased()
            .split { !$0.isLetter && !$0.isNumber }
            .map(String.init)
        guard words.count >= 2 else { return [] }
        var out: [String] = []
        for list in [words, words.filter { !skipped.contains($0) }] where list.count >= 2 {
            let initials = String(list.compactMap(\.first))
            if (3...8).contains(initials.count), !out.contains(initials) { out.append(initials) }
        }
        return out
    }

    /// Is the whole query one of the name's initials? ("USPS", "u.s.p.s.")
    static func matches(name: String, query: String) -> Bool {
        matches(initials: initials(of: name), query: query)
    }

    /// The same, against initials already worked out (the search cache keeps them)
    static func matches(initials: [String], query: String) -> Bool {
        guard !initials.isEmpty else { return false }
        let squashed = query
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .lowercased()
            .filter { $0.isLetter || $0.isNumber }
        guard (3...8).contains(squashed.count) else { return false }
        return initials.contains(squashed)
    }
}
