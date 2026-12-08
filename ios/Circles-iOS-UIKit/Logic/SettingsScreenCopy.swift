import Foundation

/// The summary lines on the settings-style screens' headers (Wes,
/// 2026-12-08: "all screen views are pretty and rich"). A missing or zero
/// count folds away rather than reading "0 places".
enum SettingsScreenCopy {

    /// Settings: "Premium · 142 places · 8 circles"
    static func accountLine(plan: String?, places: Int?, circles: Int?) -> String? {
        var parts: [String] = []
        if let plan, !plan.isEmpty { parts.append(plan) }
        if let places, places > 0 { parts.append(places == 1 ? "1 place" : "\(places) places") }
        if let circles, circles > 0 { parts.append(circles == 1 ? "1 circle" : "\(circles) circles") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Subscriptions: "2 subscriptions · 1 payment problem"
    static func subscriptionsLine(count: Int, paymentIssues: Int, loaded: Bool) -> String? {
        guard loaded else { return nil }
        guard count > 0 else { return "Nothing you pay for right now" }
        var line = count == 1 ? "1 subscription" : "\(count) subscriptions"
        if paymentIssues == 1 { line += " · 1 payment problem" }
        if paymentIssues > 1 { line += " · \(paymentIssues) payment problems" }
        return line
    }

    /// Visit Tracking: "On · stays of 5+ minutes count" or "Off"
    static func visitTrackingLine(enabled: Bool, minutes: Int) -> String {
        guard enabled else { return "Off" }
        return "On · stays of \(minutes)+ \(minutes == 1 ? "minute" : "minutes") count"
    }

    /// Home & Work: "Home and work skipped", "Home skipped", or nil
    static func exclusionLine(excludeHome: Bool, excludeWork: Bool) -> String? {
        switch (excludeHome, excludeWork) {
        case (true, true): return "Home and work skipped"
        case (true, false): return "Home skipped"
        case (false, true): return "Work skipped"
        case (false, false): return nil
        }
    }

    /// Home Screen Shortcuts: "2 of 4 chosen"
    static func shortcutsLine(chosen: Int, max: Int) -> String {
        "\(chosen) of \(max) chosen"
    }
}
