import UIKit

extension UITableViewCell {
    /// A settings row's color tile and see-through card surface, for rows
    /// built with a content configuration as well as the textLabel kind
    /// (`applyRichSettingsStyle` sets imageView, which a configuration
    /// hides). `isRich` is the screen's chrome.isRich, fixed when the screen
    /// opened, so flipping "Colorful screens" never half-styles a screen.
    func applyRichTile(symbol: String?, tint: UIColor, isRich: Bool) {
        guard isRich else { return }
        backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
        guard let symbol else { return }
        let tile = RichStyle.iconTile(symbol: symbol, tint: tint)
        if var config = contentConfiguration as? UIListContentConfiguration {
            config.image = tile
            config.imageProperties.tintColor = nil
            contentConfiguration = config
        } else {
            imageView?.image = tile
        }
    }
}
