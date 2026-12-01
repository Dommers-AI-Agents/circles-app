import UIKit
import StoreKit

extension Notification.Name {
    /// A prompt closed: the screen under it may bring its App Store banner back
    static let clipPromptClosed = Notification.Name("clipPromptClosed")
    /// A notification reached the clip, or one was tapped: what it is about may have changed
    static let clipNotificationArrived = Notification.Name("clipNotificationArrived")
}

/// The App Clip's questions and notices, in its own look (Wes, 2026-11-28:
/// the system alerts "look like 20 year old dos prompts"): a dark sheet from
/// the bottom, sized to fit, with an icon, a serif title, the words, a gold
/// button and a quiet second choice. Replaces UIAlertController in the clip.
final class ClipPrompt: UIViewController {

    struct Choice {
        let title: String
        let action: (() -> Void)?
        init(_ title: String, action: (() -> Void)? = nil) {
            self.title = title
            self.action = action
        }
    }

    private let symbol: String
    private let tint: UIColor
    private let titleText: String
    private let message: String
    private let primary: Choice
    private let secondary: Choice?
    private let stack = UIStackView()

    private init(symbol: String, tint: UIColor, title: String, message: String, primary: Choice, secondary: Choice?) {
        self.symbol = symbol
        self.tint = tint
        self.titleText = title
        self.message = message
        self.primary = primary
        self.secondary = secondary
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - Showing one

    /// A question: `primary` is the gold button, `secondary` the quiet one
    /// (it just closes when it has no action)
    static func ask(on host: UIViewController, symbol: String, title: String, message: String,
                    primary: Choice, secondary: Choice? = Choice("Not now")) {
        present(ClipPrompt(symbol: symbol, tint: ClipTheme.gold, title: title, message: message,
                           primary: primary, secondary: secondary), on: host)
    }

    /// Something went wrong: what, and one way on
    static func problem(on host: UIViewController, title: String, message: String, button: Choice = Choice("OK")) {
        present(ClipPrompt(symbol: "exclamationmark.triangle.fill", tint: ClipTheme.pinRed, title: title, message: message,
                           primary: button, secondary: nil), on: host)
    }

    private static func present(_ prompt: ClipPrompt, on host: UIViewController) {
        var top = host
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        prompt.modalPresentationStyle = .pageSheet
        if let sheet = prompt.sheetPresentationController {
            sheet.detents = [.custom(identifier: .init("fit")) { [weak prompt] context in
                prompt?.fittingHeight(width: context.containerTraitCollection.horizontalSizeClass == .regular ? 500 : host.view.bounds.width)
                    ?? context.maximumDetentValue * 0.4
            }]
            sheet.prefersGrabberVisible = false
            sheet.preferredCornerRadius = 28
        }
        top.present(prompt, animated: true)
    }

    // MARK: - Layout

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ClipTheme.ink

        let badge = UIView()
        badge.backgroundColor = tint.withAlphaComponent(0.16)
        badge.layer.cornerRadius = 28
        badge.translatesAutoresizingMaskIntoConstraints = false
        let icon = UIImageView(image: UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 24, weight: .semibold)))
        icon.tintColor = tint
        icon.translatesAutoresizingMaskIntoConstraints = false
        badge.addSubview(icon)
        NSLayoutConstraint.activate([
            badge.widthAnchor.constraint(equalToConstant: 56),
            badge.heightAnchor.constraint(equalToConstant: 56),
            icon.centerXAnchor.constraint(equalTo: badge.centerXAnchor),
            icon.centerYAnchor.constraint(equalTo: badge.centerYAnchor)
        ])

        let title = ClipTheme.label(ClipTheme.serif(28))
        title.text = titleText
        title.textAlignment = .center
        let body = ClipTheme.label(.systemFont(ofSize: 17), color: UIColor.white.withAlphaComponent(0.85))
        body.text = message
        body.textAlignment = .center

        let primaryButton = ClipTheme.primaryButton(primary.title, arrow: false)
        primaryButton.addAction(UIAction { [weak self] _ in self?.close(then: self?.primary.action) }, for: .touchUpInside)

        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        let badgeRow = UIStackView(arrangedSubviews: [badge])
        badgeRow.alignment = .center
        badgeRow.axis = .vertical
        [badgeRow, title, body, primaryButton].forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(16, after: badgeRow)
        stack.setCustomSpacing(24, after: body)
        if let secondary {
            let second = ClipTheme.linkButton(secondary.title)
            second.addAction(UIAction { [weak self] _ in self?.close(then: secondary.action) }, for: .touchUpInside)
            stack.addArrangedSubview(second)
            stack.setCustomSpacing(6, after: primaryButton)
        }
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 28),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 26),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -26)
        ])
        accessibilityViewIsModal = true
    }

    /// The sheet's height for its words at this width
    private func fittingHeight(width: CGFloat) -> CGFloat {
        loadViewIfNeeded()
        let size = stack.systemLayoutSizeFitting(CGSize(width: width - 52, height: UIView.layoutFittingCompressedSize.height),
                                                 withHorizontalFittingPriority: .required,
                                                 verticalFittingPriority: .fittingSizeLevel)
        // The sheet adds the home-indicator space below this itself
        return size.height + 28 + 16
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The App Store banner sits over sheets and hid the buttons
        if let scene = view.window?.windowScene { SKOverlay.dismiss(in: scene) }
    }

    private func close(then action: (() -> Void)?) {
        dismiss(animated: true) {
            NotificationCenter.default.post(name: .clipPromptClosed, object: nil)
            action?()
        }
    }
}
