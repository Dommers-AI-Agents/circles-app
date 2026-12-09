import UIKit

// Shared semantic icons — one definition so every surface shows the same
// symbol and fallback behavior.
extension UIImage {

    /// Check-in: the walking figure with the bar at his right (CheckInSymbol)
    static var checkInIcon: UIImage? {
        appSymbol(CheckInSymbol.name) ?? UIImage(systemName: "checkmark.circle")
    }

    /// `UIImage(systemName:)` for symbol names the app passes around, with the
    /// check-in figure swapped for its mirrored custom symbol. `tint` is for an
    /// image drawn into pixels.
    static func appSymbol(_ name: String, withConfiguration configuration: UIImage.Configuration? = nil,
                          tint: UIColor? = nil) -> UIImage? {
        let image = name == CheckInSymbol.name
            ? UIImage(named: CheckInSymbol.symbolAssetName, in: nil, with: configuration)
                ?? UIImage(systemName: name, withConfiguration: configuration)
            : UIImage(systemName: name, withConfiguration: configuration)
        guard let tint else { return image }
        return image?.withTintColor(tint, renderingMode: .alwaysOriginal)
    }
}

extension UIApplicationShortcutIcon {
    /// A Home Screen menu icon for an app symbol name (the check-in figure is a
    /// mirrored asset, since the menu can't flip a system symbol)
    static func appSymbol(_ name: String) -> UIApplicationShortcutIcon {
        name == CheckInSymbol.name
            ? UIApplicationShortcutIcon(templateImageName: CheckInSymbol.shortcutAssetName)
            : UIApplicationShortcutIcon(systemImageName: name)
    }
}
