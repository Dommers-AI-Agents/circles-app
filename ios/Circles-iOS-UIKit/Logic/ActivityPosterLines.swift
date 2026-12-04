import CoreGraphics

/// How many of a poster card's lines fit above its title. The server sends
/// up to five exercises and a count of the rest; a small phone's card has
/// room for fewer, and the ones left out join the count. Pure.
enum ActivityPosterLines {
    static let rowHeight: CGFloat = 23

    struct Plan: Equatable {
        let shown: Int
        let more: Int
    }

    static func plan(lines: Int, more: Int, height: CGFloat) -> Plan {
        let rows = max(0, Int(height / rowHeight))
        guard lines > 0, rows > 0 else { return Plan(shown: 0, more: 0) }
        // Everything fits, with a row for the count when there is one
        if lines + (more > 0 ? 1 : 0) <= rows { return Plan(shown: lines, more: more) }
        // Otherwise the last row is the count
        let shown = max(0, rows - 1)
        return Plan(shown: shown, more: more + lines - shown)
    }
}
