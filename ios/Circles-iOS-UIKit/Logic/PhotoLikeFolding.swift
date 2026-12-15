import Foundation

/// A like on a photo that is already on the feed as an upload folds into that
/// upload's card instead of showing the same picture twice (Wes, 2026-12-15:
/// "it seems redundant to have the card of the same image twice. Once for the
/// upload and again for liking"). A like whose upload isn't on the feed keeps
/// its own card. Pure.
enum PhotoLikeFolding {
    struct Row: Equatable {
        enum Kind: Equatable { case upload, like, other }
        let id: String
        let kind: Kind
        /// The photo's address (any token/query is ignored)
        let photo: String?
        let actorName: String
    }

    struct Result: Equatable {
        /// Like rows that fold away
        var hiddenIds: Set<String> = []
        /// Upload row id → who liked it, newest first, each name once
        var likers: [String: [String]] = [:]
    }

    static func fold(_ rows: [Row]) -> Result {
        let key: (String?) -> String? = { $0.flatMap { $0.components(separatedBy: "?").first }.flatMap { $0.isEmpty ? nil : $0 } }
        var uploadByPhoto: [String: String] = [:]
        for row in rows where row.kind == .upload {
            if let photo = key(row.photo), uploadByPhoto[photo] == nil { uploadByPhoto[photo] = row.id }
        }
        var result = Result()
        for row in rows where row.kind == .like {
            guard let photo = key(row.photo), let uploadId = uploadByPhoto[photo] else { continue }
            result.hiddenIds.insert(row.id)
            var names = result.likers[uploadId] ?? []
            if !names.contains(row.actorName) { names.append(row.actorName) }
            result.likers[uploadId] = names
        }
        return result
    }

    /// "Liked by Wesley" / "Liked by Wesley and Sal" / "Liked by Wesley and 2 others".
    static func line(_ names: [String]) -> String? {
        switch names.count {
        case 0: return nil
        case 1: return "Liked by \(names[0])"
        case 2: return "Liked by \(names[0]) and \(names[1])"
        default: return "Liked by \(names[0]) and \(names.count - 1) others"
        }
    }
}
