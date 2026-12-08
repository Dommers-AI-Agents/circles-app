import UIKit

class HelpViewController: BaseViewController {

    // MARK: - Properties
    /// The cards above the topics: start here, the video, the tour, show
    /// someone how, the daily summary
    private enum FeaturedRow: CaseIterable { case quickStart, tutorial, tour, showSomeone, dailySummary }
    private let featured = FeaturedRow.allCases
    private let chrome = RichListChrome(compactTitle: "Help & Support", showsHero: false)
    private var categories = HelpTopic.HelpCategory.allCases
    private var searchResults: [HelpTopic] = []
    private var isSearching = false

    // MARK: - UI Elements
    private lazy var searchController: UISearchController = {
        let controller = UISearchController(searchResultsController: nil)
        controller.searchResultsUpdater = self
        controller.obscuresBackgroundDuringPresentation = false
        controller.searchBar.placeholder = "Search help topics"
        controller.searchBar.delegate = self
        return controller
    }()

    private lazy var tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.delegate = self
        table.dataSource = self
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        table.backgroundColor = Constants.Colors.background
        table.separatorStyle = .none
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 80
        table.contentInset.bottom = 24
        table.translatesAutoresizingMaskIntoConstraints = false
        return table
    }()

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        configureNavigationBar()
    }

    // MARK: - Setup
    private func setupUI() {
        title = "Help & Support"
        view.backgroundColor = Constants.Colors.background

        // Add search controller
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        definesPresentationContext = true

        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
    }

    private func configureNavigationBar() {
        // Add close button if presented modally
        if presentingViewController != nil {
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .close,
                target: self,
                action: #selector(closeTapped)
            )
        }
    }

    // MARK: - Actions
    @objc private func closeTapped() {
        dismissSheet()
    }

    private func watchTutorialTapped() {
        let tutorialVC = TutorialViewController()
        let navController = UINavigationController(rootViewController: tutorialVC)
        navController.modalPresentationStyle = .fullScreen
        present(navController, animated: true)
    }

    private func relaunchOnboardingTapped() {
        AlertPresenter.showConfirmation(
            title: "Show Welcome Tour",
            message: "Would you like to see the welcome tour again? This will show you how to follow users and add your first place.",
            confirmTitle: "Show Tour",
            from: self
        ) { [weak self] in
            self?.launchOnboardingTour()
        }
    }

    private func viewDailySummaryTapped() {
        // Present the daily summary modal
        let summaryVC = DailySummaryViewController()
        present(summaryVC, animated: true)
    }

    private func launchOnboardingTour() {
        // Dismiss this view controller first
        dismissSheet {
            // Post notification to show onboarding overlays
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                // Reset the onboarding flags temporarily
                OnboardingManager.shared.enableSuggestedUsersOverlay()

                // Reset add place tutorial + map hint flags so the tour shows them again
                OnboardingManager.shared.resetAddPlaceHints()

                // Post notification to trigger the overlays
                NotificationCenter.default.post(
                    name: .showOnboardingTour,
                    object: nil,
                    userInfo: ["source": "help"]
                )

                // Show success message, from the topmost view controller
                if let window = UIApplication.shared.windows.first,
                   var topVC = window.rootViewController {
                    while let presented = topVC.presentedViewController {
                        topVC = presented
                    }
                    AlertPresenter.showInfo(title: "Welcome Tour Starting",
                                            message: "Navigate to the Home tab to begin the tour", from: topVC)
                }
            }
        }
    }

    // MARK: - Helper Methods
    private func showHelpTopic(_ topic: HelpTopic) {
        let detailVC = HelpTopicViewController(topic: topic)
        navigationController?.pushViewController(detailVC, animated: true)
    }

    private func showCategory(_ category: HelpTopic.HelpCategory) {
        let topics = HelpContentProvider.shared.topics(for: category)
        let categoryVC = HelpCategoryViewController(category: category, topics: topics)
        navigationController?.pushViewController(categoryVC, animated: true)
    }
}

// MARK: - UITableViewDataSource
extension HelpViewController: UITableViewDataSource {
    func numberOfSections(in tableView: UITableView) -> Int {
        return isSearching ? 1 : 2
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        if isSearching {
            return searchResults.count
        }

        switch section {
        case 0:
            return featured.count
        case 1:
            return categories.count
        default:
            return 0
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        var card: RichRowCard
        if isSearching {
            let topic = searchResults[indexPath.row]
            card = RichRowCard(title: topic.title)
            card.subtitle = topic.subtitle
            card.leading = .symbol(topic.category.icon, topic.category.color)
            card.chips = [RichChip(topic.category.rawValue, tint: topic.category.color)]
        } else if indexPath.section == 0 {
            card = Self.card(for: featured[indexPath.row])
        } else {
            let category = categories[indexPath.row]
            let count = HelpContentProvider.shared.topics(for: category).count
            card = RichRowCard(title: category.rawValue)
            card.subtitle = count == 1 ? "1 topic" : "\(count) topics"
            card.leading = .symbol(category.icon, category.color)
        }
        card.trailing = .chevron
        cell.configure(card)
        return cell
    }

    private static func card(for row: FeaturedRow) -> RichRowCard {
        var card: RichRowCard
        switch row {
        case .quickStart:
            card = RichRowCard(title: "Quick Start Guide")
            card.subtitle = "New to FavCircles? Start here"
            card.leading = .symbol("sparkles", RichStyle.Tint.yellow)
        case .tutorial:
            card = RichRowCard(title: "Watch Tutorial Video")
            card.subtitle = "See how FavCircles works"
            card.leading = .symbol("play.rectangle.fill", RichStyle.Tint.red)
        case .tour:
            card = RichRowCard(title: "Show Welcome Tour")
            card.subtitle = "How to follow people and add your first place"
            card.leading = .symbol("figure.walk", RichStyle.Tint.green)
        case .showSomeone:
            // "Show me how" QR guides (Scan Actions, 2026-11-11)
            card = RichRowCard(title: "Show Someone How")
            card.subtitle = "A QR that walks a friend through sharing, circles, widgets and more"
            card.leading = .symbol("qrcode", RichStyle.Tint.blue)
        case .dailySummary:
            card = RichRowCard(title: "View Daily Summary")
            card.subtitle = "Your week: new places and top contributors"
            card.leading = .symbol("calendar.badge.clock", RichStyle.Tint.purple)
        }
        return card
    }

    private func headerTitle(for section: Int) -> String? {
        if isSearching {
            return searchResults.isEmpty ? "No Results" : "Search Results"
        }
        return section == 0 ? "Featured" : "Help Topics"
    }
}

// MARK: - UITableViewDelegate
extension HelpViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let title = headerTitle(for: section) else { return nil }
        return RichSectionHeader(title: title, symbol: isSearching ? "magnifyingglass" : (section == 0 ? "star.fill" : "book.fill"),
                                 tint: section == 0 && !isSearching ? RichStyle.Tint.yellow : RichStyle.Tint.blue)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        RichSectionHeader.height
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)

        if isSearching {
            let topic = searchResults[indexPath.row]
            showHelpTopic(topic)
        } else if indexPath.section == 0 {
            switch featured[indexPath.row] {
            case .quickStart:
                // Show quick start guide
                if let topic = HelpContentProvider.shared.topic(withId: "app-overview") {
                    showHelpTopic(topic)
                }
            case .tutorial: watchTutorialTapped()
            case .tour: relaunchOnboardingTapped()
            case .showSomeone: navigationController?.pushViewController(ScanGuidesViewController(), animated: true)
            case .dailySummary: viewDailySummaryTapped()
            }
        } else {
            // Show category
            let category = categories[indexPath.row]
            showCategory(category)
        }
    }
}

// MARK: - UISearchResultsUpdating
extension HelpViewController: UISearchResultsUpdating {
    func updateSearchResults(for searchController: UISearchController) {
        guard let searchText = searchController.searchBar.text, !searchText.isEmpty else {
            isSearching = false
            searchResults = []
            tableView.reloadData()
            return
        }

        isSearching = true
        searchResults = HelpContentProvider.shared.search(query: searchText)
        tableView.reloadData()
    }
}

// MARK: - UISearchBarDelegate
extension HelpViewController: UISearchBarDelegate {
    func searchBarCancelButtonClicked(_ searchBar: UISearchBar) {
        isSearching = false
        searchResults = []
        tableView.reloadData()
    }
}

// MARK: - Help Category View Controller
class HelpCategoryViewController: BaseViewController {

    private let category: HelpTopic.HelpCategory
    private let topics: [HelpTopic]
    private lazy var chrome = RichListChrome(compactTitle: category.rawValue)

    private lazy var tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.delegate = self
        table.dataSource = self
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        table.backgroundColor = Constants.Colors.background
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 80
        table.contentInset.bottom = 24
        table.translatesAutoresizingMaskIntoConstraints = false
        return table
    }()

    init(category: HelpTopic.HelpCategory, topics: [HelpTopic]) {
        self.category = category
        self.topics = topics
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
    }

    private func setupUI() {
        title = category.rawValue
        view.backgroundColor = Constants.Colors.background

        view.addSubview(tableView)

        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: category.rawValue,
                              subtitle: topics.count == 1 ? "1 topic" : "\(topics.count) topics",
                              symbol: category.icon, tint: category.color)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }
}

// MARK: - Category TableView DataSource & Delegate
extension HelpCategoryViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return topics.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let topic = topics[indexPath.row]
        var card = RichRowCard(title: topic.title)
        card.subtitle = topic.subtitle
        // A video or a link says so before you open it
        if topic.externalURL != nil {
            card.chips = [RichChip(topic.externalURLTitle ?? "Video", symbol: "play.fill", tint: RichStyle.Tint.red)]
        }
        card.leading = .symbol(category.icon, category.color)
        card.trailing = .chevron
        cell.configure(card)
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let topic = topics[indexPath.row]
        let detailVC = HelpTopicViewController(topic: topic)
        navigationController?.pushViewController(detailVC, animated: true)
    }
}