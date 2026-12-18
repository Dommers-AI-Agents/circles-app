import UIKit

/// "Welcome back to <store>": the card over a store's page when someone who
/// already saved it scans its code (Wes, 2026-12-18). What the store is
/// saying, then a few next steps to follow or leave, and Done. The plan and
/// the words are Logic/WelcomeBackPlan; same look as the App Clip welcome
/// (charcoal, serif hook, second line in gold).
final class WelcomeBackViewController: BaseViewController {

    private static let charcoal = UIColor(red: 0.18, green: 0.20, blue: 0.23, alpha: 1)
    private static let ink = UIColor(red: 0.07, green: 0.075, blue: 0.09, alpha: 1)
    private static let gold = UIColor(red: 0.965, green: 0.788, blue: 0.271, alpha: 1)

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    /// A step that leaves the card: called after the card has closed
    var onStep: ((WelcomeBackPlan.Step) -> Void)?
    /// The bell: stays on the card. Call back with whether it's on now.
    var onTurnOnAlerts: ((@escaping (Bool) -> Void) -> Void)?

    private let card: WelcomeBackPlan.Card
    private let gradient = CAGradientLayer()
    private let scrollView = UIScrollView()
    private let stack = UIStackView()

    init(card: WelcomeBackPlan.Card) {
        self.card = card
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// As a sheet over the store's page: half height, pulls up to full
    static func present(_ sheet: WelcomeBackViewController, from presenter: UIViewController) {
        if let controller = sheet.sheetPresentationController {
            controller.detents = [.medium(), .large()]
            controller.prefersGrabberVisible = true
            controller.preferredCornerRadius = 24
        }
        presenter.present(sheet, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        gradient.colors = [Self.charcoal.cgColor, Self.ink.cgColor]
        gradient.startPoint = CGPoint(x: 0, y: 0)
        gradient.endPoint = CGPoint(x: 1, y: 1)
        view.layer.insertSublayer(gradient, at: 0)
        setupUI()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        gradient.frame = view.bounds
    }

    private func setupUI() {
        // Done stays at the bottom while the rest scrolls
        let done = UIButton.primaryButton(title: WelcomeBackPlan.done)
        done.backgroundColor = Self.gold
        done.setTitleColor(Self.ink, for: .normal)
        done.layer.cornerRadius = 14
        done.addTarget(self, action: #selector(doneTapped), for: .touchUpInside)
        done.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(done)

        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        view.addSubview(scrollView)
        stack.axis = .vertical
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)

        NSLayoutConstraint.activate([
            done.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            done.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            done.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
            scrollView.topAnchor.constraint(equalTo: view.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: done.topAnchor, constant: -12),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 30),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -12),
            stack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -24)
        ])

        let hook = UILabel()
        hook.numberOfLines = 0
        hook.attributedText = Self.hook(card.title, card.storeName + ".")
        hook.accessibilityTraits = .header
        stack.addArrangedSubview(hook)
        stack.setCustomSpacing(12, after: hook)

        for (index, text) in card.lines.enumerated() {
            let line = Self.label(.systemFont(ofSize: 16, weight: index == 0 ? .medium : .regular),
                                  color: UIColor.white.withAlphaComponent(index == 0 ? 0.95 : 0.85))
            line.text = text
            stack.addArrangedSubview(line)
            if index == card.lines.count - 1 { stack.setCustomSpacing(22, after: line) }
        }

        guard !card.steps.isEmpty else { return }
        let heading = Self.label(.systemFont(ofSize: 13, weight: .bold), color: Self.gold)
        heading.text = WelcomeBackPlan.stepsHeading
        stack.addArrangedSubview(heading)
        for step in card.steps {
            let copy = WelcomeBackPlan.copy(step, storeName: card.storeName)
            let row = WelcomeBackStepRow(step: step, copy: copy, tint: Self.gold)
            row.addTarget(self, action: #selector(stepTapped(_:)), for: .touchUpInside)
            stack.addArrangedSubview(row)
        }
    }

    // MARK: - Actions

    @objc private func stepTapped(_ row: WelcomeBackStepRow) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        AnalyticsService.shared.logEvent("welcome_back_step", parameters: ["step": WelcomeBackPlan.name(row.step)])
        guard row.stepCopy.staysOnCard else {
            let onStep = onStep, step = row.step
            dismiss(animated: true) { onStep?(step) }
            return
        }
        guard !row.isDone, !row.isBusy else { return }
        row.isBusy = true
        let name = card.storeName
        onTurnOnAlerts? { [weak self, weak row] on in
            guard let row else { return }
            row.isBusy = false
            if on {
                row.markDone(title: WelcomeBackPlan.alertsOnTitle, detail: WelcomeBackPlan.alertsOnDetail(storeName: name))
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } else if let self {
                self.showError("Couldn\u{2019}t turn on alerts. Try the bell on \(name)\u{2019}s page.")
            }
        }
    }

    @objc private func doneTapped() {
        dismiss(animated: true)
    }

    // MARK: - Look

    private static func serif(_ size: CGFloat) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: .bold)
        guard let descriptor = base.fontDescriptor.withDesign(.serif) else { return base }
        return UIFont(descriptor: descriptor, size: size)
    }

    private static func hook(_ first: String, _ second: String) -> NSAttributedString {
        let text = NSMutableAttributedString(string: first + "\n", attributes: [.font: serif(28), .foregroundColor: UIColor.white])
        text.append(NSAttributedString(string: second, attributes: [.font: serif(28), .foregroundColor: gold]))
        return text
    }

    fileprivate static func label(_ font: UIFont, color: UIColor = .white) -> UILabel {
        let label = UILabel()
        label.font = font
        label.textColor = color
        label.numberOfLines = 0
        return label
    }
}

/// One next step: a round icon, what it is, one line on why, and a chevron
/// (a check once it's done). The whole row is the tap target.
final class WelcomeBackStepRow: UIControl {
    let step: WelcomeBackPlan.Step
    let stepCopy: WelcomeBackPlan.StepCopy
    private(set) var isDone = false
    var isBusy = false { didSet { alpha = isBusy ? 0.6 : 1 } }

    private let titleLabel = WelcomeBackViewController.label(.systemFont(ofSize: 16, weight: .semibold))
    private let detailLabel = WelcomeBackViewController.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.72))
    private let trailing = UIImageView()
    private let tint: UIColor

    init(step: WelcomeBackPlan.Step, copy: WelcomeBackPlan.StepCopy, tint: UIColor) {
        self.step = step
        self.stepCopy = copy
        self.tint = tint
        super.init(frame: .zero)
        backgroundColor = UIColor.white.withAlphaComponent(0.08)
        layer.cornerRadius = 14
        layer.borderWidth = 1
        layer.borderColor = UIColor.white.withAlphaComponent(0.12).cgColor

        let badge = UIView()
        badge.backgroundColor = tint.withAlphaComponent(0.18)
        badge.layer.cornerRadius = 19
        let icon = UIImageView(image: UIImage(systemName: copy.symbol,
                                              withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)))
        icon.tintColor = tint
        icon.contentMode = .center
        icon.translatesAutoresizingMaskIntoConstraints = false
        badge.addSubview(icon)

        titleLabel.text = copy.title
        detailLabel.text = copy.detail
        let words = UIStackView(arrangedSubviews: [titleLabel, detailLabel])
        words.axis = .vertical
        words.spacing = 2

        // A chevron goes somewhere; a plus happens right here
        trailing.image = UIImage(systemName: copy.staysOnCard ? "plus" : "chevron.right",
                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        trailing.tintColor = UIColor.white.withAlphaComponent(0.5)
        trailing.contentMode = .center
        trailing.setContentHuggingPriority(.required, for: .horizontal)

        let row = UIStackView(arrangedSubviews: [badge, words, trailing])
        row.alignment = .center
        row.spacing = 12
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            badge.widthAnchor.constraint(equalToConstant: 38),
            badge.heightAnchor.constraint(equalToConstant: 38),
            icon.centerXAnchor.constraint(equalTo: badge.centerXAnchor),
            icon.centerYAnchor.constraint(equalTo: badge.centerYAnchor),
            trailing.widthAnchor.constraint(equalToConstant: 22),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12)
        ])

        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = copy.title
        accessibilityHint = copy.detail
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isHighlighted: Bool {
        didSet { backgroundColor = UIColor.white.withAlphaComponent(isHighlighted ? 0.16 : 0.08) }
    }

    func markDone(title: String, detail: String) {
        isDone = true
        titleLabel.text = title
        detailLabel.text = detail
        trailing.image = UIImage(systemName: "checkmark.circle.fill",
                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))
        trailing.tintColor = tint
        accessibilityLabel = title
        accessibilityHint = detail
        accessibilityTraits = [.button, .notEnabled]
    }
}
