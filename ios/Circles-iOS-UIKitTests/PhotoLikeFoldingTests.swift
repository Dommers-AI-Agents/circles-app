import Testing
@testable import Circles_iOS

/// The same photo isn't shown twice: a like on a photo whose upload is on the
/// feed folds into the upload card (Wes, 2026-12-15).
struct PhotoLikeFoldingTests {
    private func row(_ id: String, _ kind: PhotoLikeFolding.Row.Kind, _ photo: String?, _ who: String) -> PhotoLikeFolding.Row {
        .init(id: id, kind: kind, photo: photo, actorName: who)
    }

    @Test func likesOfAnUploadOnTheFeedFoldIntoIt() {
        let rows = [
            row("l2", .like, "https://x/a.jpg?token=2", "Sal"),
            row("l1", .like, "https://x/a.jpg?token=1", "Wesley"),
            row("l0", .like, "https://x/a.jpg", "Wesley"),
            row("u", .upload, "https://x/a.jpg?alt=media", "Sal"),
            row("c", .other, "https://x/a.jpg", "Brit")
        ]
        let r = PhotoLikeFolding.fold(rows)
        #expect(r.hiddenIds == ["l2", "l1", "l0"])
        #expect(r.likers["u"] == ["Sal", "Wesley"])
    }

    @Test func aLikeWhoseUploadIsNotOnTheFeedKeepsItsCard() {
        let r = PhotoLikeFolding.fold([row("l", .like, "https://x/b.jpg", "Wesley"), row("u", .upload, "https://x/a.jpg", "Sal"),
                                       row("n", .like, nil, "Wesley")])
        #expect(r.hiddenIds.isEmpty)
        #expect(r.likers.isEmpty)
    }

    @Test func theLikedByLine() {
        #expect(PhotoLikeFolding.line([]) == nil)
        #expect(PhotoLikeFolding.line(["Wesley"]) == "Liked by Wesley")
        #expect(PhotoLikeFolding.line(["Wesley", "Sal"]) == "Liked by Wesley and Sal")
        #expect(PhotoLikeFolding.line(["Wesley", "Sal", "Brit"]) == "Liked by Wesley and 2 others")
    }
}
