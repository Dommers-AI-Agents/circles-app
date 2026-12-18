import UIKit

/// A dark pill at the bottom of a screen with a line and an Undo button
/// (the Activity card menu's "see less" choices, 2026-12-18). Goes away on
/// its own after a few seconds; one at a time per view.
enum UndoToast {
    private static let tag = 0x0DD_70A5

    static func show(_ text: String, in view: UIView, duration: TimeInterval = 5, onUndo: @escaping () -> Void) {
        view.viewWithTag(tag)?.removeFromSuperview()

        let pill = UIView()
        pill.tag = tag
        pill.backgroundColor = UIColor(red: 0.07, green: 0.075, blue: 0.09, alpha: 0.94)
        pill.layer.cornerRadius = 22
        pill.translatesAutoresizingMaskIntoConstraints = false

        let label = UILabel()
        label.text = text
        label.font = .systemFont(ofSize: 15, weight: .semibold)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = .white
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false

        let undo = UIButton.smallActionButton(title: "Undo", style: .primary)
        undo.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        undo.layer.cornerRadius = 14
        undo.setContentHuggingPriority(.required, for: .horizontal)
        undo.setContentCompressionResistancePriority(.required, for: .horizontal)
        undo.addAction(UIAction { [weak pill] _ in
            onUndo()
            dismiss(pill)
        }, for: .touchUpInside)

        pill.addSubview(label)
        pill.addSubview(undo)
        view.addSubview(pill)
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: pill.topAnchor, constant: 12),
            label.bottomAnchor.constraint(equalTo: pill.bottomAnchor, constant: -12),
            label.leadingAnchor.constraint(equalTo: pill.leadingAnchor, constant: 18),
            undo.leadingAnchor.constraint(equalTo: label.trailingAnchor, constant: 12),
            undo.trailingAnchor.constraint(equalTo: pill.trailingAnchor, constant: -16),
            undo.centerYAnchor.constraint(equalTo: pill.centerYAnchor),
            pill.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            pill.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            pill.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16)
        ])
        pill.alpha = 0
        pill.transform = CGAffineTransform(translationX: 0, y: 24)
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0.5) {
            pill.alpha = 1
            pill.transform = .identity
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + duration) { [weak pill] in dismiss(pill) }
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    private static func dismiss(_ pill: UIView?) {
        guard let pill, pill.superview != nil else { return }
        UIView.animate(withDuration: 0.25, animations: { pill.alpha = 0 }) { _ in pill.removeFromSuperview() }
    }
}
