import Foundation

/// A store row in Store Rewards whose store has no page anymore (Wes,
/// 2026-12-05: tapping Fresh Monkee said "not found", then did nothing).
/// The tap always answers. Pure.
enum StoreRowCopy {
    static func goneTitle(storeName: String) -> String {
        "\(storeName) isn\u{2019}t on FavCircles anymore"
    }

    static let goneMessage = "Its page and rewards were removed, so there\u{2019}s nothing to open. If you think that\u{2019}s a mistake, ask at the store."
}
