import Foundation

/// The words on Organize circles (rich screens, 2026-12-08), kept out of
/// the view so they're tested
enum OrganizeCirclesCopy {

    /// "14 circles · 2 suggested merges"; nil before anything is known
    static func summary(circles: Int, merges: Int) -> String? {
        guard circles > 0 else { return nil }
        var parts = [circles == 1 ? "1 circle" : "\(circles) circles"]
        if merges > 0 { parts.append(merges == 1 ? "1 suggested merge" : "\(merges) suggested merges") }
        return parts.joined(separator: " \u{00B7} ")
    }

    /// The SF Symbol over each scheme's group
    static func symbol(forScheme scheme: String) -> String {
        switch scheme {
        case "place": return "mappin.and.ellipse"
        case "type": return "square.grid.2x2.fill"
        case "person": return "person.fill"
        case "trip": return "airplane"
        case "system": return "gearshape.fill"
        default: return "questionmark.circle.fill"
        }
    }
}
