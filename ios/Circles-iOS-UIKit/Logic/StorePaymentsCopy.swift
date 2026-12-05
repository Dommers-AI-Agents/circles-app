import Foundation

/// The words on "Take payment online" (2026-12-05). Pure, so it's tested and
/// one place says how connecting works.
enum StorePaymentsCopy {
    /// How to connect Square, shown next to the Connect button
    static let connectSteps = [
        "1. Have your Square login handy. You need to be the account owner, with a location that takes card payments.",
        "2. Read the terms below and switch on \u{201C}I agree\u{201D}.",
        "3. Tap Connect Square, sign in, and tap Allow.",
        "4. Close the Square page to come back here, then turn on \u{201C}Customers pay when they order\u{201D} and set your sales tax."
    ].joined(separator: "\n")

    /// The server's terms as a bulleted list
    static func termsText(_ points: [String]) -> String {
        points.map { "\u{2022} \($0)" }.joined(separator: "\n\n")
    }
}
