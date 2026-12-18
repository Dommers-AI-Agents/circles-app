import Foundation

/// Past months in Profile › Activity (Wes, 2026-12-18). Pure: which number
/// the chart shows, its bars oldest → newest, and each month's line.
enum ActivityMonthHistory {
    enum Metric: String, CaseIterable {
        case checkins, places, moments, postcards

        var title: String {
            switch self {
            case .checkins: return "Check-ins"
            case .places: return "Places"
            case .moments: return "Moments"
            case .postcards: return "Postcards"
            }
        }

        func value(_ month: OwnActivityMonth) -> Int {
            switch self {
            case .checkins: return month.counts.checkins
            case .places: return month.counts.places
            case .moments: return month.counts.moments
            case .postcards: return month.counts.postcards
            }
        }
    }

    struct Bar: Equatable {
        let month: String
        /// "D" for December
        let label: String
        let value: Int
        /// 0…1 of the tallest bar
        let fraction: Double
    }

    /// The chart's bars, oldest first (the server sends newest first).
    static func bars(_ months: [OwnActivityMonth], metric: Metric) -> [Bar] {
        let ordered = months.sorted { $0.month < $1.month }
        let peak = max(1, ordered.map(metric.value).max() ?? 0)
        return ordered.map { m in
            let v = metric.value(m)
            return Bar(month: m.month, label: String(ProfileActivityTimeline.monthName(m.month).prefix(1)),
                       value: v, fraction: Double(v) / Double(peak))
        }
    }

    /// The busiest month for a metric ("Your busiest month: October, 31 check-ins").
    static func busiest(_ months: [OwnActivityMonth], metric: Metric) -> String? {
        guard let top = months.max(by: { metric.value($0) < metric.value($1) }), metric.value(top) > 0 else { return nil }
        let n = metric.value(top)
        return "Busiest: \(ProfileActivityTimeline.monthName(top.month)), \(n) \(metric.title.lowercased())"
    }

    /// Under a month's numbers: the streak and the most visited place.
    static func line(_ month: OwnActivityMonth) -> String {
        var parts: [String] = []
        if month.streakWeeks > 1 { parts.append("\(month.streakWeeks)-week check-in streak") }
        if let top = month.mostVisited { parts.append("most visited: \(top.name)") }
        if parts.isEmpty {
            let total = month.counts.checkins + month.counts.places + month.counts.moments + month.counts.postcards
            return total == 0 ? "A quiet month" : ""
        }
        let text = parts.joined(separator: " · ")
        return text.prefix(1).uppercased() + String(text.dropFirst())
    }
}
