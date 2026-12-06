import Foundation

/// The Friend Coins screen's words and the chip check (Wes, 2026-12-05:
/// "put it in my app to write as the super user"). Pure.
enum FriendCoinCopy {
    /// What a chip read back is, given the coins on the list
    enum ChipMatch: Equatable {
        case blank
        case coin(code: String)
        case unknownCoin(code: String)
        case other(String)
    }

    static func match(_ link: String?, coins: [FriendCoin]) -> ChipMatch {
        guard let link, !link.isEmpty else { return .blank }
        guard let url = URL(string: link), url.host?.lowercased() == "api.favcircles.com" else { return .other(link) }
        let parts = url.path.split(separator: "/").map(String.init)
        guard parts.count == 2, parts[0].lowercased() == "q" else { return .other(link) }
        let code = parts[1].uppercased()
        return coins.contains { $0.code == code } ? .coin(code: code) : .unknownCoin(code: code)
    }

    static func subtitle(_ coin: FriendCoin, written: Bool) -> String {
        var parts = [coin.code]
        if !coin.active { parts.append("Off") }
        parts.append(written ? "Chip written" : "Chip not written")
        let scans = coin.scans ?? 0
        parts.append(scans == 1 ? "1 scan" : "\(scans) scans")
        return parts.joined(separator: " \u{00B7} ")
    }

    static let writePrompt = "Hold the top of your iPhone to the coin's NFC sticker."
    static let readPrompt = "Hold your iPhone to a coin to see whose it is."
}
