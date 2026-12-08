import Foundation

/// Postcard Specials' header line and each special's state (2026-12-08)
enum PostcardSpecialsCopy {

    enum State: Equatable { case running, upcoming, ended }

    static func state(startsAt: Date?, endsAt: Date?, now: Date = Date()) -> State {
        guard let endsAt, endsAt > now else { return .ended }
        if let startsAt, startsAt > now { return .upcoming }
        return .running
    }

    /// "1 running · 2 coming up · regular $3.99"
    static func summary(running: Int, upcoming: Int, regular: String) -> String {
        var parts: [String] = []
        if running > 0 { parts.append("\(running) running") }
        if upcoming > 0 { parts.append("\(upcoming) coming up") }
        if parts.isEmpty { parts.append("None running") }
        parts.append("regular \(regular)")
        return parts.joined(separator: " \u{00B7} ")
    }
}
