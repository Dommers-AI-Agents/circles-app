import UIKit

/// The drop-down notice on a widget's first open (WidgetPinTip): a pin, two
/// lines and "Pin it". Slides down under the navigation bar, goes by itself
/// after a few seconds, or with its X.
final class WidgetPinTipBanner: UIView {
    var onPin: (() -> Void)?
    private var hideWork: DispatchWorkItem?
    private var topConstraint: NSLayoutConstraint?

    private lazy var pinButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Pin it", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        button.addAction(UIAction { [weak self] _ in
            self?.onPin?()
            self?.dismiss()
        }, for: .touchUpInside)
        return button
    }()
    private lazy var closeButton: UIButton = {
        let button = UIButton.iconButton(systemName: "xmark", pointSize: 12)
        button.tintColor = .secondaryLabel
        button.accessibilityLabel = "Close"
        button.addAction(UIAction { [weak self] _ in self?.dismiss() }, for: .touchUpInside)
        return button
    }()

    init(title: String, message: String, accent: UIColor) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = Constants.Colors.secondaryBackground
        layer.cornerRadius = 16
        layer.cornerCurve = .continuous
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.18
        layer.shadowRadius = 12
        layer.shadowOffset = CGSize(width: 0, height: 4)

        let icon = UIImageView(image: UIImage(systemName: "pin.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)))
        icon.tintColor = .white
        icon.contentMode = .center
        icon.backgroundColor = accent
        icon.layer.cornerRadius = 18
        icon.translatesAutoresizingMaskIntoConstraints = false

        let titleLabel = UILabel()
        titleLabel.text = title
        titleLabel.font = .systemFont(ofSize: 15, weight: .bold)
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 1
        let messageLabel = UILabel()
        messageLabel.text = message
        messageLabel.font = .systemFont(ofSize: 13)
        messageLabel.textColor = .secondaryLabel
        messageLabel.numberOfLines = 0
        let text = UIStackView(arrangedSubviews: [titleLabel, messageLabel])
        text.axis = .vertical
        text.spacing = 2

        let row = UIStackView(arrangedSubviews: [icon, text, pinButton])
        row.alignment = .center
        row.spacing = 12
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        addSubview(closeButton)
        pinButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        pinButton.setContentHuggingPriority(.required, for: .horizontal)
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 36),
            icon.heightAnchor.constraint(equalToConstant: 36),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 14),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -22),
            closeButton.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            closeButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -2),
            closeButton.widthAnchor.constraint(equalToConstant: 28),
            closeButton.heightAnchor.constraint(equalToConstant: 28)
        ])
        isAccessibilityElement = false
        accessibilityElements = [titleLabel, messageLabel, pinButton, closeButton]
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Drops in from above the top of `host`'s safe area and stays `seconds`.
    func show(in host: UIView, seconds: TimeInterval = 8) {
        host.addSubview(self)
        let top = topAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor, constant: -160)
        topConstraint = top
        NSLayoutConstraint.activate([
            top,
            leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 12),
            trailingAnchor.constraint(equalTo: host.trailingAnchor, constant: -12)
        ])
        host.layoutIfNeeded()
        top.constant = 8
        UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.82, initialSpringVelocity: 0.4) {
            host.layoutIfNeeded()
        }
        UIAccessibility.post(notification: .announcement, argument: accessibilityElements?.compactMap { ($0 as? UILabel)?.text }.joined(separator: ". "))
        let work = DispatchWorkItem { [weak self] in self?.dismiss() }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    func dismiss() {
        hideWork?.cancel()
        guard let host = superview else { return }
        topConstraint?.constant = -160
        UIView.animate(withDuration: 0.3, animations: { host.layoutIfNeeded(); self.alpha = 0 }) { _ in
            self.removeFromSuperview()
        }
    }
}
