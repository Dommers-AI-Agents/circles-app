import UIKit

/// "Suggest a Widget", pushed from the Manage sheet (Wes, 2026-11-28): the
/// pitch for what makes a good one (an everyday task, one tap from the Home
/// Screen), example chips that fill the box, the box, Send. The words and
/// rules live in `WidgetSuggestionCatalog`; the send in
/// `WidgetSuggestionService`. A failed send keeps the text on screen.
final class WidgetSuggestionViewController: BaseViewController, UITextViewDelegate {
    private let enabledWidgetIds: [String]
    private let examples: [WidgetSuggestionExample]
    private var isSending = false

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    /// `allWidgetIds` is every widget that exists (the registry): an example
    /// one of them covers is not offered.
    init(enabledWidgetIds: [String], allWidgetIds: [String]) {
        self.enabledWidgetIds = enabledWidgetIds
        self.examples = WidgetSuggestionCatalog.examples(excludingWidgetIds: allWidgetIds)
        super.init(nibName: nil, bundle: nil)
        title = WidgetSuggestionCatalog.title
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: UI

    private let scrollView: UIScrollView = {
        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        return scroll
    }()

    private let stack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()

    private let introLabel: UILabel = {
        let label = UILabel()
        label.text = WidgetSuggestionCatalog.intro
        label.font = .systemFont(ofSize: 15)
        label.textColor = Constants.Colors.secondaryLabel
        label.numberOfLines = 0
        return label
    }()

    private let examplesLabel: UILabel = {
        let label = UILabel()
        label.text = WidgetSuggestionCatalog.examplesHeading.uppercased()
        label.font = .systemFont(ofSize: 12, weight: .semibold)
        label.textColor = Constants.Colors.secondaryLabel
        return label
    }()

    private let chipsScroll: UIScrollView = {
        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        return scroll
    }()

    private let chipsRow: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()

    private let textView: UITextView = {
        let text = UITextView()
        text.font = .systemFont(ofSize: 16)
        text.textColor = Constants.Colors.label
        text.backgroundColor = Constants.Colors.secondaryBackground
        text.layer.cornerRadius = 12
        text.textContainerInset = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
        text.translatesAutoresizingMaskIntoConstraints = false
        return text
    }()

    private let placeholderLabel: UILabel = {
        let label = UILabel()
        label.text = WidgetSuggestionCatalog.placeholder
        label.font = .systemFont(ofSize: 16)
        label.textColor = Constants.Colors.secondaryLabel
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let countLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12)
        label.textColor = Constants.Colors.secondaryLabel
        label.textAlignment = .right
        return label
    }()

    private lazy var sendButton: UIButton = {
        let button = UIButton.primaryButton(title: WidgetSuggestionCatalog.sendTitle)
        button.addTarget(self, action: #selector(sendTapped), for: .touchUpInside)
        return button
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Constants.Colors.background
        textView.delegate = self

        view.addSubview(scrollView)
        scrollView.addSubview(stack)
        for example in examples {
            let chip = UIButton.capsuleButton(title: example.title, systemName: example.symbolName, filled: false)
            chip.accessibilityHint = example.detail
            chip.addAction(UIAction { [weak self] _ in self?.tapped(example) }, for: .touchUpInside)
            chipsRow.addArrangedSubview(chip)
        }
        chipsScroll.addSubview(chipsRow)
        textView.addSubview(placeholderLabel)

        stack.addArrangedSubview(introLabel)
        if !examples.isEmpty {
            stack.addArrangedSubview(examplesLabel)
            stack.addArrangedSubview(chipsScroll)
            stack.setCustomSpacing(8, after: examplesLabel)
        }
        stack.addArrangedSubview(textView)
        stack.addArrangedSubview(countLabel)
        stack.addArrangedSubview(sendButton)
        stack.setCustomSpacing(4, after: textView)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),

            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -32),

            chipsScroll.heightAnchor.constraint(equalTo: chipsRow.heightAnchor),
            chipsRow.topAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.topAnchor),
            chipsRow.bottomAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.bottomAnchor),
            chipsRow.leadingAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.leadingAnchor),
            chipsRow.trailingAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.trailingAnchor),

            textView.heightAnchor.constraint(equalToConstant: 140),
            placeholderLabel.topAnchor.constraint(equalTo: textView.topAnchor, constant: 12),
            placeholderLabel.leadingAnchor.constraint(equalTo: textView.leadingAnchor, constant: 15),
            placeholderLabel.widthAnchor.constraint(equalTo: textView.widthAnchor, constant: -30)
        ])
        refreshState()
        AnalyticsService.shared.logEvent("widget_suggest_opened", parameters: ["examples": examples.count])
    }

    // MARK: Actions

    private func tapped(_ example: WidgetSuggestionExample) {
        textView.text = WidgetSuggestionCatalog.text(afterTapping: example, current: textView.text ?? "", examples: examples)
        refreshState()
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        AnalyticsService.shared.logEvent("widget_suggest_example_tapped", parameters: ["example": example.id])
    }

    func textViewDidChange(_ textView: UITextView) { refreshState() }

    private func refreshState() {
        let text = textView.text ?? ""
        placeholderLabel.isHidden = !text.isEmpty
        let count = text.trimmingCharacters(in: .whitespacesAndNewlines).count
        countLabel.text = "\(count)/\(WidgetSuggestionCatalog.maxLength)"
        countLabel.textColor = count > WidgetSuggestionCatalog.maxLength ? Constants.Colors.danger : Constants.Colors.secondaryLabel
        sendButton.isEnabled = !isSending
        sendButton.alpha = isSending ? 0.6 : 1
    }

    /// Back to Manage first, the thanks once the pop has landed: a message
    /// presented while a pop is in flight can swallow the pop, or stick.
    private func popThenThank() {
        guard let nav = navigationController else { return }
        let host: UIViewController = nav.viewControllers.dropLast().last ?? nav
        nav.popViewController(animated: true)
        let thank = { AlertPresenter.showBriefMessage(WidgetSuggestionCatalog.successMessage, from: host) }
        if let coordinator = nav.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { _ in thank() }
        } else {
            thank()
        }
    }

    @objc private func sendTapped() {
        guard !isSending else { return }
        let validation = WidgetSuggestionCatalog.validate(textView.text ?? "")
        guard case .ok(let text) = validation else {
            AlertPresenter.showBriefMessage(WidgetSuggestionCatalog.message(for: validation) ?? "", from: self)
            return
        }
        isSending = true
        refreshState()
        textView.resignFirstResponder()
        WidgetSuggestionService.shared.submit(text: text, enabledWidgetIds: enabledWidgetIds) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.isSending = false
                self.refreshState()
                switch result {
                case .success:
                    AnalyticsService.shared.logEvent("widget_suggestion_sent", parameters: ["length": text.count])
                    self.textView.text = ""
                    self.refreshState()
                    self.popThenThank()
                case .failure(let error):
                    // The text stays: they can try again
                    AnalyticsService.shared.logEvent("widget_suggestion_failed")
                    AlertPresenter.showError(error, from: self)
                }
            }
        }
    }
}
