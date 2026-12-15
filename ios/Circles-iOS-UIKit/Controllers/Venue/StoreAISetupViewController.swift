import UIKit

/// "Set up <store> by chatting" (Wes, 2026-12-15): Claude or ChatGPT, with the
/// FavCircles connector, sets up the menu, website and rewards with the owner.
/// Tapping an app copies a one-time code (the connector's sign-in page takes it
/// instead of a password) and opens the app with the first message ready.
/// Reached from the owner tour's outline and Manage Store → Set up with AI.
final class StoreAISetupViewController: BaseViewController {

    private let venue: AdminVenue
    private let goals: [StoreOwnerGoal]

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let codeLabel = UILabel()
    private let codeCaption = UILabel()
    private var buttons: [StoreAIApp: UIButton] = [:]

    init(venue: AdminVenue, goals: [StoreOwnerGoal]) {
        self.venue = venue
        self.goals = goals
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// As a sheet over `host`
    static func present(venue: AdminVenue, goals: [StoreOwnerGoal], from host: UIViewController) {
        let nav = UINavigationController(rootViewController: StoreAISetupViewController(venue: venue, goals: goals))
        nav.modalPresentationStyle = .pageSheet
        nav.sheetPresentationController?.detents = [.large()]
        nav.sheetPresentationController?.prefersGrabberVisible = true
        host.present(nav, animated: true)
        AnalyticsService.shared.logEvent("store_ai_setup_opened")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Constants.Colors.groupedBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(closeTapped))
        VenueRichRows.installBackdrop(in: view)

        let tile = UIImageView(image: RichStyle.iconTile(symbol: "bubble.left.and.text.bubble.right.fill", tint: RichStyle.Tint.purple, size: 56))
        tile.contentMode = .left
        let title = UILabel()
        title.text = StoreAISetupCopy.title(storeName: venue.venueName)
        title.font = RichStyle.roundedFont(size: 26, weight: .bold)
        title.textColor = Constants.Colors.label
        title.numberOfLines = 0
        let intro = UILabel()
        intro.text = StoreAISetupCopy.cardMessage(storeName: venue.venueName)
        intro.font = .preferredFont(forTextStyle: .body)
        intro.textColor = Constants.Colors.secondaryLabel
        intro.numberOfLines = 0

        let appButtons = StoreAIApp.allCases.map { app -> UIButton in
            let button = UIButton.primaryButton(title: "Set up with \(app.title)")
            button.addAction(UIAction { [weak self] _ in self?.start(app) }, for: .touchUpInside)
            buttons[app] = button
            return button
        }

        codeCaption.text = StoreAISetupCopy.codeLine
        codeCaption.font = .systemFont(ofSize: 13, weight: .semibold)
        codeCaption.textColor = Constants.Colors.secondaryLabel
        codeLabel.font = .monospacedSystemFont(ofSize: 34, weight: .bold)
        codeLabel.textColor = Constants.Colors.primary
        codeLabel.isUserInteractionEnabled = true
        codeLabel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(copyCodeAgain)))
        let codeStack = UIStackView(arrangedSubviews: [codeCaption, codeLabel])
        codeStack.axis = .vertical
        codeStack.spacing = 4
        codeStack.isHidden = true

        let steps = UIStackView()
        steps.axis = .vertical
        steps.spacing = 10
        let how = UILabel()
        how.text = "HOW IT WORKS"
        how.font = .systemFont(ofSize: 13, weight: .bold)
        how.textColor = Constants.Colors.secondaryLabel
        steps.addArrangedSubview(how)
        for (index, line) in StoreAISetupCopy.howItWorks.enumerated() {
            let label = UILabel()
            label.numberOfLines = 0
            label.font = .preferredFont(forTextStyle: .subheadline)
            label.textColor = Constants.Colors.label
            label.text = "\(index + 1).  \(line)"
            steps.addArrangedSubview(label)
        }
        let firstTime = UILabel()
        firstTime.numberOfLines = 0
        firstTime.font = .preferredFont(forTextStyle: .footnote)
        firstTime.textColor = Constants.Colors.secondaryLabel
        firstTime.text = StoreAIApp.allCases.map(\.connectSteps).joined(separator: "\n\n")
        steps.addArrangedSubview(firstTime)
        let stepsCard = VenueRichRows.formCard(title: "Good to know", symbol: "info.circle.fill", tint: RichStyle.Tint.purple, views: [steps])

        let page = UIStackView(arrangedSubviews: [tile, title, intro] + appButtons + [codeStack, stepsCard])
        page.axis = .vertical
        page.spacing = 14
        page.setCustomSpacing(20, after: intro)
        page.setCustomSpacing(22, after: codeStack)
        page.translatesAutoresizingMaskIntoConstraints = false
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        scroll.addSubview(page)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            page.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 16),
            page.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -28),
            page.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20),
            page.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20),
            tile.heightAnchor.constraint(equalToConstant: 56)
        ])
        self.codeStack = codeStack
    }

    private var codeStack: UIStackView?

    /// Copy a fresh code, show it, then open the app with the first message
    private func start(_ app: StoreAIApp) {
        AnalyticsService.shared.logEvent("store_ai_setup_app", parameters: ["app": app.rawValue])
        let prompt = StoreAISetupCopy.prompt(storeName: venue.venueName,
                                             city: StoreAISetupCopy.city(fromAddress: venue.placeAddress), goals: goals)
        buttons.values.forEach { $0.isEnabled = false }
        MCPConnectService.shared.mintCode(venueId: venue.venueId, app: app) { [weak self] result in
            guard let self else { return }
            buttons.values.forEach { $0.isEnabled = true }
            if case .success(let code) = result {
                UIPasteboard.general.string = code.code
                codeLabel.text = code.code
                codeStack?.isHidden = false
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            }
            // No code (offline, signed out): the app still opens; they sign in on the page
            guard let url = app.openURL(prompt: prompt) else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                UIApplication.shared.open(url)
            }
        }
    }

    @objc private func copyCodeAgain() {
        guard let code = codeLabel.text, !code.isEmpty else { return }
        UIPasteboard.general.string = code
        showSuccess("Code copied")
    }

    @objc private func closeTapped() { dismiss(animated: true) }
}
