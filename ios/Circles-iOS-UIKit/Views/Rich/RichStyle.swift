import UIKit

/// The small pieces rich screens are made of: the rounded display font,
/// colored icon tiles, tinted chips and pills, and the card surface.
enum RichStyle {

    /// The palette icon tiles and chips pick from, so a list of settings or
    /// tools reads as color instead of a column of grey glyphs
    enum Tint {
        static let blue = Constants.Colors.primary
        static let teal = Constants.Colors.accent
        static let orange = UIColor.systemOrange
        static let pink = UIColor.systemPink
        static let purple = UIColor.systemPurple
        static let green = UIColor.systemGreen
        static let yellow = UIColor.systemYellow
        static let red = UIColor.systemRed
        static let indigo = UIColor.systemIndigo
        static let mint = UIColor.systemMint
        static let gray = UIColor.systemGray

        /// A steady color for a name (the same store always gets the same one)
        static func forKey(_ key: String) -> UIColor {
            let palette: [UIColor] = [blue, teal, orange, pink, purple, green, indigo, mint]
            let sum = key.unicodeScalars.reduce(0) { ($0 &* 31) &+ Int($1.value) }
            return palette[abs(sum) % palette.count]
        }
    }

    static func roundedFont(size: CGFloat, weight: UIFont.Weight) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: weight)
        guard let rounded = base.fontDescriptor.withDesign(.rounded) else { return base }
        return UIFont(descriptor: rounded, size: size)
    }

    /// A rounded square of `tint` with a white symbol in it, as an image, so
    /// it drops into a stock cell's imageView as easily as into a card
    static func iconTile(symbol: String, tint: UIColor, size: CGFloat = 30) -> UIImage {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
        return renderer.image { _ in
            let rect = CGRect(x: 0, y: 0, width: size, height: size)
            let path = UIBezierPath(roundedRect: rect, cornerRadius: size * 0.27)
            // A soft top-to-bottom shade makes the tile look lit, not flat
            let context = UIGraphicsGetCurrentContext()
            context?.saveGState()
            path.addClip()
            let top = tint.lighter(by: 0.12).cgColor
            let bottom = tint.cgColor
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [top, bottom] as CFArray, locations: [0, 1]) {
                context?.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size), options: [])
            } else {
                tint.setFill()
                path.fill()
            }
            context?.restoreGState()

            let config = UIImage.SymbolConfiguration(pointSize: size * 0.5, weight: .semibold)
            if let glyph = UIImage(systemName: symbol, withConfiguration: config)?.withTintColor(.white, renderingMode: .alwaysOriginal)
                ?? UIImage(systemName: "circle.fill", withConfiguration: config)?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                let g = glyph.size
                glyph.draw(in: CGRect(x: (size - g.width) / 2, y: (size - g.height) / 2, width: g.width, height: g.height))
            }
        }
    }

    /// The card a row sits on: a lifted, slightly see-through surface so the
    /// wash behind shows at its edges
    static func styleCard(_ view: UIView, cornerRadius: CGFloat = 20) {
        guard RichScreensPreference.isOn else {
            // Switched off: a plain row on the page
            view.backgroundColor = Constants.Colors.background
            view.layer.cornerRadius = 0
            view.layer.borderWidth = 0
            return
        }
        view.backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
        view.layer.cornerRadius = cornerRadius
        view.layer.cornerCurve = .continuous
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor.white.withAlphaComponent(0.06).cgColor
    }

    /// A tinted capsule: a circle's name, a status, a count
    static func chip(_ text: String, symbol: String? = nil, tint: UIColor = Constants.Colors.primary,
                     filled: Bool = false) -> PaddedPillLabel {
        let label = PaddedPillLabel()
        label.insets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
        label.font = UIFont.systemFont(ofSize: 12, weight: .semibold)
        label.lineBreakMode = .byTruncatingTail
        let textColor: UIColor = filled ? .white : Constants.Colors.label
        let content = NSMutableAttributedString()
        if let symbol, let icon = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .bold)) {
            content.append(NSAttributedString(attachment: NSTextAttachment(image: icon.withTintColor(filled ? .white : tint, renderingMode: .alwaysOriginal))))
            content.append(NSAttributedString(string: " "))
        }
        content.append(NSAttributedString(string: text))
        label.attributedText = content
        label.textColor = textColor
        label.backgroundColor = filled ? tint : tint.withAlphaComponent(0.14)
        return label
    }

    /// "+3" after the chips that fit
    static func moreChip(_ text: String) -> PaddedPillLabel {
        let label = PaddedPillLabel()
        label.insets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
        label.font = UIFont.systemFont(ofSize: 12, weight: .semibold)
        label.text = text
        label.textColor = Constants.Colors.secondaryLabel
        label.backgroundColor = Constants.Colors.tertiaryBackground
        label.setContentCompressionResistancePriority(.required, for: .horizontal)
        return label
    }

    /// A small bold status pill ("CONNECTED", "★ 9/10", "3 NEW")
    static func stylePill(_ label: PaddedPillLabel, text: String, tint: UIColor, size: CGFloat = 11) {
        label.font = UIFont.systemFont(ofSize: size, weight: .heavy)
        label.insets = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)
        label.text = text
        label.textColor = tint
        label.backgroundColor = tint.withAlphaComponent(0.16)
        label.setContentHuggingPriority(.required, for: .horizontal)
        label.setContentCompressionResistancePriority(.required, for: .horizontal)
    }
}

/// One chip on a card
struct RichChip: Equatable {
    var text: String
    var symbol: String?
    var tint: UIColor

    init(_ text: String, symbol: String? = nil, tint: UIColor = Constants.Colors.primary) {
        self.text = text
        self.symbol = symbol
        self.tint = tint
    }
}

extension UIColor {
    /// The same hue, a little brighter
    func lighter(by amount: CGFloat) -> UIColor {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getHue(&h, saturation: &s, brightness: &b, alpha: &a) else { return self }
        return UIColor(hue: h, saturation: max(0, s - amount * 0.5), brightness: min(1, b + amount), alpha: a)
    }
}

// MARK: - Grouped (settings-style) tables

extension UITableViewCell {
    /// A stock settings row, made rich: a colored icon tile, the card surface
    /// that lets the wash show through, and room to breathe
    func applyRichSettingsStyle(symbol: String?, tint: UIColor) {
        guard RichScreensPreference.isOn else { return }
        if let symbol {
            imageView?.image = RichStyle.iconTile(symbol: symbol, tint: tint)
        }
        backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
    }
}
