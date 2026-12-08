import UIKit

extension RichRowCardCell {
    /// What VoiceOver says for the card's trailing button ("Add Latte to
    /// your order"), which otherwise reads only its title. Call after
    /// `configure`.
    func setButtonAccessibilityLabel(_ label: String) {
        Self.trailingButton(in: card)?.accessibilityLabel = label
    }

    private static func trailingButton(in view: UIView) -> UIButton? {
        for sub in view.subviews {
            if let button = sub as? UIButton, !button.isHidden { return button }
            if let found = trailingButton(in: sub) { return found }
        }
        return nil
    }
}
