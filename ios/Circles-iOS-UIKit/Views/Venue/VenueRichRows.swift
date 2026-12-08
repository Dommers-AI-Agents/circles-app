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

    /// The same, keeping the glyph the row already has: its image goes white
    /// on a tile of its tint (the screen's primary when it set none), so a
    /// grey "neutral" row stays grey and a red one stays red
    static func styleKeepingImage(_ cell: UITableViewCell, _ config: inout UIListContentConfiguration,
                                  tint: UIColor? = nil) {
        guard RichScreensPreference.isOn else { return }
        if let image = config.image {
            let color = tint ?? config.imageProperties.tintColor ?? Constants.Colors.primary
            config.image = tile(image, tint: color)
            config.imageProperties.tintColor = nil
            config.imageToTextPadding = 12
        }
        cell.applyRichSettingsStyle(symbol: nil, tint: tint ?? Constants.Colors.primary)
    }

    /// A rounded, softly lit square of `tint` with `glyph` in white on it
    /// (RichStyle.iconTile's look, from an image rather than a symbol name)
    static func tile(_ glyph: UIImage, tint: UIColor, size: CGFloat = 30) -> UIImage {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
        let image = renderer.image { context in
            let rect = CGRect(x: 0, y: 0, width: size, height: size)
            let path = UIBezierPath(roundedRect: rect, cornerRadius: size * 0.27)
            let cg = context.cgContext
            cg.saveGState()
            path.addClip()
            let colors = [tint.lighter(by: 0.12).cgColor, tint.cgColor] as CFArray
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                cg.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size), options: [])
            } else {
                tint.setFill()
                path.fill()
            }
            cg.restoreGState()
            let white = glyph.applyingSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: size * 0.5, weight: .semibold)) ?? glyph
            let tinted = white.withTintColor(.white, renderingMode: .alwaysOriginal)
            let maxSide = size * 0.62
            var g = tinted.size
            if g.width > maxSide || g.height > maxSide {
                let scale = maxSide / max(g.width, g.height)
                g = CGSize(width: g.width * scale, height: g.height * scale)
            }
            tinted.draw(in: CGRect(x: (size - g.width) / 2, y: (size - g.height) / 2, width: g.width, height: g.height))
        }
        return image.withRenderingMode(.alwaysOriginal)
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

    /// A group of a form's fields as a card: a colored tile and a title over
    /// the fields (the fields themselves are the screen's own, unchanged)
    static func formCard(title: String, symbol: String, tint: UIColor, views: [UIView]) -> UIView {
        let tile = UIImageView(image: RichStyle.iconTile(symbol: symbol, tint: tint))
        tile.setContentHuggingPriority(.required, for: .horizontal)
        tile.setContentCompressionResistancePriority(.required, for: .horizontal)
        let label = UILabel()
        label.text = title
        label.font = RichStyle.roundedFont(size: 17, weight: .bold)
        label.textColor = Constants.Colors.label
        label.numberOfLines = 0
        let head = UIStackView(arrangedSubviews: [tile, label])
        head.spacing = 10
        head.alignment = .center

        let stack = UIStackView(arrangedSubviews: [head] + views)
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false

        let card = UIView()
        styleCard(card)
        card.layer.cornerRadius = 20
        card.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
        return card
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
