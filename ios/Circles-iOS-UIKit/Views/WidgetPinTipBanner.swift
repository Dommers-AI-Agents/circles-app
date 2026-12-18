import UIKit

/// The notice on a widget's first open (WidgetPinTip): an overlay over the
/// dimmed page that drops down from the top, with "Pin it" and "Skip"
/// (Wes, 2026-12-18: "an overlay that user can click skip"). It stays until
/// one of them, or a tap on the dimmed page, is chosen.
final class WidgetPinTipBanner: UIView {
    var onPin: (() -> Void)?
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
    private lazy var skipButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Skip", style: .secondary)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        button.addAction(UIAction { [weak self] _ in
            self?.onSkip?()
            self?.dismiss()
        }, for: .touchUpInside)
        return button
    }()
    /// Skip, or a tap on the dimmed page
    var onSkip: (() -> Void)?
    private let backdrop = UIControl()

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
        icon.layer.cornerRadius = 20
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

        let top = UIStackView(arrangedSubviews: [icon, text])
        top.alignment = .center
        top.spacing = 12
        let buttons = UIStackView(arrangedSubviews: [skipButton, pinButton])
        buttons.spacing = 10
        buttons.distribution = .fillEqually
        let column = UIStackView(arrangedSubviews: [top, buttons])
        column.axis = .vertical
        column.spacing = 14
        column.translatesAutoresizingMaskIntoConstraints = false
        addSubview(column)
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 40),
            icon.heightAnchor.constraint(equalToConstant: 40),
            column.topAnchor.constraint(equalTo: topAnchor, constant: 16),
            column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -16),
            column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            pinButton.heightAnchor.constraint(equalToConstant: 42)
        ])
        isAccessibilityElement = false
        accessibilityElements = [titleLabel, messageLabel, pinButton, skipButton]
        accessibilityViewIsModal = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Dims `host` and drops in from above the top of its safe area. Stays
    /// until Pin it, Skip or a tap on the dimmed page.
    func show(in host: UIView) {
        backdrop.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        backdrop.alpha = 0
        backdrop.translatesAutoresizingMaskIntoConstraints = false
        backdrop.addAction(UIAction { [weak self] _ in
            self?.onSkip?()
            self?.dismiss()
        }, for: .touchUpInside)
        host.addSubview(backdrop)
        host.addSubview(self)
        let top = topAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor, constant: -240)
        topConstraint = top
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: host.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: host.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            top,
            leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 12),
            trailingAnchor.constraint(equalTo: host.trailingAnchor, constant: -12)
        ])
        host.layoutIfNeeded()
        top.constant = 10
        UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.82, initialSpringVelocity: 0.4) {
            self.backdrop.alpha = 1
            host.layoutIfNeeded()
        }
        UIAccessibility.post(notification: .screenChanged, argument: self)
    }

    func dismiss() {
        guard let host = superview else { return }
        topConstraint?.constant = -240
        UIView.animate(withDuration: 0.3, animations: {
            host.layoutIfNeeded()
            self.alpha = 0
            self.backdrop.alpha = 0
        }) { _ in
            self.backdrop.removeFromSuperview()
            self.removeFromSuperview()
        }
    }
}
