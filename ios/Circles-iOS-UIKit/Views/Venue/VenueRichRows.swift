import UIKit

/// The store tools' settings rows on the rich look (Wes, 2026-12-08: "all
/// screen views are pretty and rich"). Their cells draw through a content
/// configuration, which the cell's own imageView (what
/// `applyRichSettingsStyle` fills) doesn't show, so the tile goes into the
/// configuration here. Switched off (RichScreensPreference), rows keep the
/// image the screen gave them.
enum VenueRichRows {

    /// A colored icon tile on the row and the see-through card behind it
    static func style(_ cell: UITableViewCell, _ config: inout UIListContentConfiguration,
                      symbol: String?, tint: UIColor) {
        guard RichScreensPreference.isOn else { return }
        if let symbol {
            config.image = RichStyle.iconTile(symbol: symbol, tint: tint).withRenderingMode(.alwaysOriginal)
            config.imageProperties.tintColor = nil
            config.imageToTextPadding = 12
        }
        cell.applyRichSettingsStyle(symbol: nil, tint: tint)
    }

    /// The card surface alone, for custom cells (switches, steppers, pickers)
    static func card(_ cell: UITableViewCell) {
        cell.applyRichSettingsStyle(symbol: nil, tint: Constants.Colors.primary)
    }

    /// The wash behind a page that isn't a table (forms, scroll pages,
    /// grids): pinned to the edges, under everything. Nothing when switched off.
    @discardableResult
    static func installBackdrop(in view: UIView, photo: String? = nil) -> FirstRunBackdropView? {
        guard RichScreensPreference.isOn else { return nil }
        let backdrop = FirstRunBackdropView()
        backdrop.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(backdrop, at: 0)
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        backdrop.showPhoto(from: photo)
        return backdrop
    }

    /// A card on a rich page: translucent and rounded over the wash; off, the
    /// look the screen had (`fallback`)
    static func styleCard(_ view: UIView, fallback: UIColor = Constants.Colors.secondaryBackground) {
        guard RichScreensPreference.isOn else {
            view.backgroundColor = fallback
            return
        }
        view.backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
        view.layer.cornerCurve = .continuous
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor.white.withAlphaComponent(0.06).cgColor
    }
}
