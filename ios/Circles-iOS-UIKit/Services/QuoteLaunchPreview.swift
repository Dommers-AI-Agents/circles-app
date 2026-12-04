import Foundation

/// The quote a tapped push carried, held in memory until the reel opens so
/// it shows at once instead of after the feed loads. In memory is enough: a
/// cold launch's tap and the reel it opens happen in the same process.
enum QuoteLaunchPreview {
    struct Quote: Equatable {
        let text: String
        let author: String?
    }

    private static var held: (id: String, quote: Quote)?

    static func remember(id: String, text: String, author: String?) {
        guard !text.isEmpty else { return }
        held = (id, Quote(text: text, author: author))
    }

    /// The held quote for `id`, once; any other id gets nothing.
    static func take(id: String) -> Quote? {
        guard let held, held.id == id else { return nil }
        self.held = nil
        return held.quote
    }
}
