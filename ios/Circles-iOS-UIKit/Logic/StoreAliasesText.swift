import Foundation

/// A store's other names, as the owner types them in Store details ("The
/// Robot, WR Coffee") and as the row shows them (2026-12-19). The server
/// cleans them the same way (services/search/placeAliases cleanVenueAliases).
/// Pure.
enum StoreAliasesText {
    /// Comma- or line-separated names → up to 10, 2–40 characters, no repeats
    static func parse(_ text: String) -> [String] {
        var out: [String] = []
        for raw in text.split(whereSeparator: { $0 == "," || $0 == "\n" }) {
            let alias = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            guard (2...40).contains(alias.count) else { continue }
            if !out.contains(where: { $0.caseInsensitiveCompare(alias) == .orderedSame }) { out.append(alias) }
            if out.count == 10 { break }
        }
        return out
    }

    static func display(_ aliases: [String]?) -> String {
        let list = aliases ?? []
        return list.isEmpty ? "Add names people call your store, so search finds it" : list.joined(separator: ", ")
    }
}
