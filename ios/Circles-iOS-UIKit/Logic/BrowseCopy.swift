import Foundation

/// The words on the Browse by Location screens, kept out of the views so
/// they're tested
enum BrowseCopy {
    /// "Charlotte, Asheville, Raleigh +2 more", biggest first
    static func citiesLine(_ cities: [BrowseCityNode], limit: Int = 3) -> String? {
        let names = cities.sorted { $0.count > $1.count }.map(\.city).filter { !$0.isEmpty }
        guard !names.isEmpty else { return nil }
        guard names.count > limit else { return names.joined(separator: ", ") }
        return names.prefix(limit).joined(separator: ", ") + " +\(names.count - limit) more"
    }

    /// "142 places in 6 states"; countries and states count as places
    static func summary(places: Int, regions: Int) -> String? {
        guard places > 0 else { return nil }
        let p = places == 1 ? "1 place" : "\(places.formatted()) places"
        let r = regions == 1 ? "1 region" : "\(regions) regions"
        return regions > 0 ? "\(p) across \(r)" : p
    }

    /// "12 places", "1 place"
    static func places(_ count: Int) -> String {
        count == 1 ? "1 place" : "\(count.formatted()) places"
    }
}
