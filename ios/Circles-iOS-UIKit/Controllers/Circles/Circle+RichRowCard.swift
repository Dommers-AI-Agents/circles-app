import UIKit

extension Circle {
    /// This circle as a card for pickers and lists: its cover photo, how
    /// many places, who can see it, and its description
    func richRowCard(trailing: RichRowCard.Trailing = .chevron) -> RichRowCard {
        var card = RichRowCard(title: name)
        let tint = RichStyle.Tint.forKey(name)
        card.leading = .image(url: coverImage, placeholder: "circle.grid.2x2.fill", tint: tint, round: false)
        card.subtitle = placesCount.map { BrowseCopy.places($0) }
        if let tier = privacy.tier {
            card.chips = [RichChip(tier.title, symbol: tier.systemIconName, tint: tier == .private ? RichStyle.Tint.gray : tint)]
        }
        let about = description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        card.footnote = about.isEmpty ? nil : about
        card.trailing = trailing
        return card
    }
}
