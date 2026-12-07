import Foundation

/// How Settings → Privacy → Inner Circles shows your lists: as a list (easy
/// to scan when there are many) or as circles (the rings from My Network,
/// easier to see who is in each). Wes, 2026-12-07.
///
/// Kept on the account (`documentId`) so a reinstall or a new phone comes
/// back to the view you chose; this phone's copy is only a cache.
enum InnerCirclesViewMode: String, Codable, CaseIterable, Equatable {
    case list
    case circles

    static let documentId = "inner_circles_view"
    /// What a new account sees: the summary list it has always had
    static let standard: InnerCirclesViewMode = .list

    var title: String {
        switch self {
        case .list: return "List"
        case .circles: return "Circles"
        }
    }

    struct Document: Codable, Equatable {
        var mode: InnerCirclesViewMode
    }

    /// A saved document, or nil when it is missing or unreadable (an
    /// unknown mode from a later version falls back rather than failing).
    static func decode(_ payload: Data?) -> InnerCirclesViewMode? {
        guard let payload else { return nil }
        return (try? JSONDecoder().decode(Document.self, from: payload))?.mode
    }

    /// The account's choice wins over this phone's, unless the person
    /// switched on this screen before the account answered.
    static func resolved(account: InnerCirclesViewMode?, phone: InnerCirclesViewMode?, changedHere: Bool) -> InnerCirclesViewMode {
        if changedHere { return phone ?? standard }
        return account ?? phone ?? standard
    }
}
