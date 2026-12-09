import Foundation

/// The words on "Take payment online" (2026-12-05). Pure, so it's tested and
/// one place says how connecting works.
enum StorePaymentsCopy {
    /// How to connect Square, shown next to the Connect button
    static let connectSteps = [
        "1. Have your Square, Stripe or Clover login handy. You need to be the account owner, and the account needs to take card payments online.",
        "2. Read the terms below and switch on \u{201C}I agree\u{201D}.",
        "3. Tap Connect Square, Connect Stripe or Connect Clover, sign in, and approve FavCircles.",
        "4. Close the sign-in page to come back here, then turn on \u{201C}Customers pay when they order\u{201D} and set your sales tax."
    ].joined(separator: "\n")

    /// The server's terms as a bulleted list
    static func termsText(_ points: [String]) -> String {
        points.map { "\u{2022} \($0)" }.joined(separator: "\n\n")
    }
}
