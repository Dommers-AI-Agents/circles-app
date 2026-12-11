import Foundation

/// The form's made-up first line ("A bar or nightlife venue in Charlotte")
/// comes from Apple's guess at the kind of place. For a venue we already
/// have, our category is the truth (2026-12-11: Wooden Robot Coffee Bar is a
/// café to us, a bar to Apple), so the line follows it. The Phone/Website
/// lines stay. Pure.
enum KnownVenueDescription {
    static func relabeled(_ text: String, category: PlaceCategory) -> String {
        var lines = text.components(separatedBy: "\n")
        guard let first = lines.first, !first.hasPrefix("Phone:"), !first.hasPrefix("Website:"),
              !first.hasPrefix("Located in") else { return text }
        let kind = category.displayName.lowercased()
        let article = kind.first.map { "aeiou".contains($0) } == true ? "An" : "A"
        let place = first.range(of: " in ").map { String(first[$0.lowerBound...]) } ?? ""
        lines[0] = "\(article) \(kind)\(place)"
        return lines.joined(separator: "\n")
    }
}
