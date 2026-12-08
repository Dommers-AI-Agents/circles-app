import Foundation

/// The words on the import screens (rich screens, 2026-12-08), kept out of
/// the views so they're tested
enum ImportCopy {

    /// "Mapstr, Google Maps or Swarm"
    static func orList(_ names: [String]) -> String {
        guard names.count > 1, let last = names.last else { return names.first ?? "" }
        return names.dropLast().joined(separator: ", ") + " or " + last
    }

    /// The review header: "42 places for “Google Imports” · 3 already saved
    /// · 5 to locate"
    static func reviewSummary(total: Int, duplicates: Int, unmapped: Int, circleName: String) -> String? {
        guard total > 0 else { return nil }
        var parts = ["\(total == 1 ? "1 place" : "\(total) places") for \u{201C}\(circleName)\u{201D}"]
        if duplicates > 0 { parts.append("\(duplicates) already saved") }
        if unmapped > 0 { parts.append("\(unmapped) to locate") }
        return parts.joined(separator: " \u{00B7} ")
    }

    /// A list's section header: "Saved places · 12 of 14"
    static func sectionTitle(name: String, selected: Int, total: Int) -> String {
        "\(name) \u{00B7} \(selected) of \(total)"
    }
}
