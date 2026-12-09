import UIKit

class SuggestionsViewController: BaseViewController {

    // MARK: - Feed selection
    private enum Feed: Int {
        case network = 0   // broadcast suggestions from my network
        case received = 1  // suggestions sent directly to me
    }
    private var currentFeed: Feed = .network

    /// From a "suggested for you" notification: the list opens on For You,
    /// where that suggestion is (it opened on Network, which was empty)
    convenience init(openingForYou: Bool) {
        self.init()
        if openingForYou { currentFeed = .received }
    }

    // MARK: - Properties
    private var suggestions: [Suggestion] = []
    /// Your places and friends: what the screen offers when there's nothing
    /// to read yet (Wes, 2026-12-09: "we want to lead users to do things")
    private var myPlaces: [Place] = []
    private var friends: [User] = []
    private var hasLoaded = false

    private enum Row {
        case intro(SuggestionGuide.Intro)
        case example
        case compose
        case myPlace(Place)
        case addFirstPlace
        case friend(User)
        case findFriends
        case explore
        case suggestion(Suggestion)
    }
    private struct Section {
        var title: String?
        var symbol: String?
        var rows: [Row]
    }
    private var sections: [Section] = []
    private let chrome = RichListChrome(compactTitle: "Suggestions", showsHero: false)

    // MARK: - UI Elements
    private lazy var feedSegmentedControl: UISegmentedControl = {
        let control = UISegmentedControl(items: ["Network", "For You"])
        control.selectedSegmentIndex = currentFeed.rawValue
        control.translatesAutoresizingMaskIntoConstraints = false
        control.addTarget(self, action: #selector(feedChanged), for: .valueChanged)
        return control
    }()

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.separatorStyle = .none
        table.backgroundColor = .systemGroupedBackground
        table.contentInset = UIEdgeInsets(top: 0, left: 0, bottom: 16, right: 0)
        table.register(SuggestionTableViewCell.self, forCellReuseIdentifier: "SuggestionCell")
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        table.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
        return table
    }()

    // MARK: - BaseViewController Configuration
    override var enablesPullToRefresh: Bool { true }
    /// The screen draws its own way forward (your places, your friends), so
    /// the base empty message never shows
    override var emptyStateMessage: String? { nil }
    override var reloadsDataOnAppear: Bool { true }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupView()
        setupTableView()
        loadStarters()

        // Mark suggestions as viewed
        SuggestionService.shared.markSuggestionsAsViewed()

        // Clear badge
        NotificationCenter.default.post(name: .clearSuggestionsBadge, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    // MARK: - Setup
    private func setupView() {
        setupNavigationBar(title: "Suggestions")
        addNavigationBarButton(image: "plus", position: .right, action: #selector(createSuggestionTapped))

        view.addSubview(tableView)
        view.addSubview(feedSegmentedControl)

        NSLayoutConstraint.activate([
            feedSegmentedControl.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            feedSegmentedControl.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            feedSegmentedControl.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            tableView.topAnchor.constraint(equalTo: feedSegmentedControl.bottomAnchor, constant: 4),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
    }

    private func setupTableView() {
        tableView.delegate = self
        tableView.dataSource = self
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    /// Your best places and your friends, for the "suggest one" rows
    private func loadStarters() {
        PlaceService.shared.getMyPlacesForCheckIn { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if case .success(let places) = result {
                    let byId = Dictionary(places.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                    self.myPlaces = SuggestionGuide.quickPicks(places.map {
                        SuggestionGuide.Candidate(id: $0.id, name: $0.name, userRating: $0.userRating,
                                                  hasPhoto: !($0.photos ?? []).isEmpty, savedAt: $0.createdAt)
                    }, limit: 4).compactMap { byId[$0.id] }
                }
                self.rebuild()
            }
        }
        NetworkManager.shared.getConnections { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if case .success(let users) = result { self.friends = Array(users.prefix(3)) }
                self.rebuild()
            }
        }
    }

    /// The rows for the feed you're on: the list when there is one (with a
    /// "Suggest a place" card on top of Network), and when there isn't, what
    /// suggestions are for, an example, and the places and friends to start with
    private func rebuild() {
        var built: [Section] = []
        let feed: SuggestionGuide.Feed = currentFeed == .network ? .network : .forYou
        if !suggestions.isEmpty {
            if currentFeed == .network { built.append(Section(rows: [.compose])) }
            built.append(Section(rows: suggestions.map { .suggestion($0) }))
        } else if hasLoaded {
            built.append(Section(rows: [.intro(SuggestionGuide.intro(for: feed)), .example]))
            if currentFeed == .network {
                built.append(Section(title: "Suggest one of your favorites", symbol: "star.fill",
                                     rows: myPlaces.isEmpty ? [.addFirstPlace] : myPlaces.map { .myPlace($0) }))
            }
            built.append(Section(title: currentFeed == .network ? "Or send one to a friend" : "Send one to a friend first",
                                 symbol: "person.2.fill",
                                 rows: friends.isEmpty ? [.findFriends] : friends.map { .friend($0) }))
            built.append(Section(title: "Looking for ideas?", symbol: "map.fill", rows: [.explore]))
        }
        sections = built
        tableView.reloadData()
    }

    private func indexPath(ofSuggestion id: String) -> IndexPath? {
        for (s, section) in sections.enumerated() {
            for (r, row) in section.rows.enumerated() {
                if case .suggestion(let item) = row, item.id == id { return IndexPath(row: r, section: s) }
            }
        }
        return nil
    }

    // MARK: - Like Management
    private func handleLikeTap(for suggestion: Suggestion) {
        // Find the index of the suggestion
        guard let index = suggestions.firstIndex(where: { $0.id == suggestion.id }) else { return }
        
        // Get current user ID
        guard let currentUserId = AuthService.shared.getUserId() else { return }
        
        // Create an updated suggestion with new like state
        let updatedSuggestion: Suggestion
        
        // Optimistically update the UI
        if suggestion.isLikedByCurrentUser {
            // Unlike
            let newLikes = suggestion.likes?.filter { $0 != currentUserId } ?? []
            let newLikesCount = max(0, (suggestion.likesCount ?? 0) - 1)
            updatedSuggestion = suggestion.withUpdatedLikes(likes: newLikes, likesCount: newLikesCount)
        } else {
            // Like
            var newLikes = suggestion.likes ?? []
            newLikes.append(currentUserId)
            let newLikesCount = (suggestion.likesCount ?? 0) + 1
            updatedSuggestion = suggestion.withUpdatedLikes(likes: newLikes, likesCount: newLikesCount)
        }
        
        // Update the suggestions array
        suggestions[index] = updatedSuggestion
        
        // Reload the specific cell
        rebuild()
        
        // Make the API call
        if suggestion.isLikedByCurrentUser {
            SuggestionService.shared.unlikeSuggestion(suggestion.id) { [weak self] result in
                switch result {
                case .success:
                    Logger.debug("Successfully unliked suggestion")
                case .failure(let error):
                    Logger.debug("Error unliking suggestion: \(error)")
                    // Revert the optimistic update
                    DispatchQueue.main.async {
                        self?.suggestions[index] = suggestion
                        self?.rebuild()
                    }
                }
            }
        } else {
            SuggestionService.shared.likeSuggestion(suggestion.id) { [weak self] result in
                switch result {
                case .success:
                    Logger.debug("Successfully liked suggestion")
                case .failure(let error):
                    Logger.debug("Error liking suggestion: \(error)")
                    // Revert the optimistic update
                    DispatchQueue.main.async {
                        self?.suggestions[index] = suggestion
                        self?.rebuild()
                    }
                }
            }
        }
    }
    
    // MARK: - Data Loading (BaseViewController override)
    @objc private func feedChanged() {
        currentFeed = Feed(rawValue: feedSegmentedControl.selectedSegmentIndex) ?? .network
        suggestions = []
        hasLoaded = false
        rebuild()
        loadData()
    }

    override func loadData(completion: (() -> Void)? = nil) {
        let feed = currentFeed
        let handler: (Result<[Suggestion], Error>) -> Void = { [weak self] result in
            DispatchQueue.main.async {
                // A reply for the tab you've already left
                guard let self, self.currentFeed == feed else { completion?(); return }
                switch result {
                case .success(let suggestions):
                    self.suggestions = suggestions.filter { !$0.isExpired }
                    if let me = AuthService.shared.currentUser?.id,
                       let toMe = suggestions.first(where: { $0.recipientId == me && $0.userId != me }) {
                        NotificationScopeStore.shared.consider(.suggestion, name: toMe.userDetails?.displayName)
                    }
                    self.hasLoaded = true
                    self.updateEmptyState()
                case .failure(let error):
                    Logger.debug("Error loading suggestions: \(error)")
                    self.showErrorWithRetry(error) { [weak self] in
                        self?.loadData(completion: completion)
                    }
                }
                completion?()
            }
        }

        switch feed {
        case .network:
            SuggestionService.shared.fetchNetworkSuggestions(completion: handler)
        case .received:
            SuggestionService.shared.fetchReceivedSuggestions(completion: handler)
        }
    }

    private func updateEmptyState() {
        hideEmptyState()
        rebuild()
    }

    // MARK: - Actions
    @objc private func createSuggestionTapped() {
        openComposer()
    }

    /// The composer, optionally with a place or a friend already chosen
    private func openComposer(place: Place? = nil, recipient: User? = nil) {
        let createVC = CreateSuggestionViewController()
        createVC.delegate = self
        createVC.initialPlace = place
        createVC.recipientUser = recipient
        present(UINavigationController(rootViewController: createVC), animated: true)
    }

    private func explore() {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true) { NextStepNavigator.explore() }
        } else {
            NextStepNavigator.explore()
        }
    }

    private func deleteSuggestion(_ suggestion: Suggestion) {
        
        AlertPresenter.showConfirmation(
            title: "Delete Suggestion",
            message: "Are you sure you want to delete this suggestion?",
            confirmTitle: "Delete",
            isDestructive: true,
            from: self,
            onConfirm: { [weak self] in
                let loadingAlert = AlertPresenter.showLoading(message: "Deleting...", from: self!)
                
                SuggestionService.shared.deleteSuggestion(suggestion.id) { result in
                    DispatchQueue.main.async {
                        loadingAlert.dismiss(animated: true) {
                            switch result {
                            case .success:
                                self?.suggestions.removeAll { $0.id == suggestion.id }
                                self?.updateEmptyState()
                            case .failure(let error):
                                Logger.debug("Error deleting suggestion: \(error)")
                                self?.showErrorWithRetry(error) {
                                    self?.deleteSuggestion(suggestion)
                                }
                            }
                        }
                    }
                }
            }
        )
    }
    
}

// MARK: - UITableViewDataSource
extension SuggestionsViewController: UITableViewDataSource {
    func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        sections[section].rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        switch sections[indexPath.section].rows[indexPath.row] {
        case .suggestion(let suggestion):
            let cell = tableView.dequeueReusableCell(withIdentifier: "SuggestionCell", for: indexPath) as! SuggestionTableViewCell
            cell.configure(with: suggestion)
            cell.delegate = self
            return cell

        case .example:
            let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
            // Made up, marked, and not tappable (new users see the shape of it)
            var card = RichPersonCard(name: "Jordan", pictureURL: nil)
            card.badge = ("EXAMPLE", .systemGray)
            card.meta = currentFeed == .network ? "suggested a place to your network" : "suggested a place just for you"
            card.bio = "“Get the fried chicken and the deviled eggs. Sunday brunch is the move.”"
            card.chips = [RichChip("Haberdish", symbol: "fork.knife", tint: RichStyle.Tint.orange)]
            card.footnote = "Friends can like it, comment, and open the place"
            cell.configure(card)
            cell.selectionStyle = .none
            return cell

        case .friend(let user):
            let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
            var card = RichPersonCard.standard(for: user)
            card.bio = nil
            card.meta = "Send a place they'd love"
            card.action = RichPersonCard.Action(title: "Suggest", style: .primary)
            cell.configure(card)
            cell.onAction = { [weak self] in self?.openComposer(recipient: user) }
            return cell

        default:
            let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
            let row = sections[indexPath.section].rows[indexPath.row]
            cell.configure(rowCard(for: row))
            cell.onButton = { [weak self] in self?.perform(row) }
            return cell
        }
    }

    private func rowCard(for row: Row) -> RichRowCard {
        switch row {
        case .intro(let intro):
            var card = RichRowCard(title: intro.title)
            card.leading = .symbol("lightbulb.fill", RichStyle.Tint.orange)
            card.subtitle = intro.body
            card.trailing = .none
            return card
        case .compose:
            var card = RichRowCard(title: "Suggest a place")
            card.leading = .symbol("paperplane.fill", Constants.Colors.primary)
            card.subtitle = "A spot you love, and one line on why"
            card.trailing = .button(title: "Start", style: .primary)
            return card
        case .myPlace(let place):
            var card = RichRowCard(title: place.name)
            card.leading = .image(url: place.photos?.first, placeholder: place.category.symbolName,
                                  tint: RichStyle.Tint.forKey(place.id), round: false)
            card.subtitle = [place.userRating.map { "Your ★ \($0)/10" }, place.category.displayName]
                .compactMap { $0 }.joined(separator: " · ")
            card.trailing = .button(title: "Suggest", style: .primary)
            return card
        case .addFirstPlace:
            var card = RichRowCard(title: "Save a place you love")
            card.leading = .symbol("plus", Constants.Colors.primary)
            card.subtitle = "Once it's on your map, you can suggest it here in one tap"
            card.trailing = .button(title: "Add", style: .primary)
            return card
        case .findFriends:
            var card = RichRowCard(title: "Find your friends")
            card.leading = .symbol("person.badge.plus", RichStyle.Tint.teal)
            card.subtitle = "Connect with people you know, then send them places"
            card.trailing = .chevron
            return card
        case .explore:
            var card = RichRowCard(title: NextStep.explore.title)
            card.leading = .symbol("map.fill", RichStyle.Tint.green)
            card.subtitle = "See what's saved around you on the map"
            card.trailing = .chevron
            return card
        case .example, .friend, .suggestion:
            return RichRowCard(title: "")
        }
    }

    /// What a row's tap or button does
    private func perform(_ row: Row) {
        switch row {
        case .compose: openComposer()
        case .myPlace(let place): openComposer(place: place)
        case .friend(let user): openComposer(recipient: user)
        case .addFirstPlace:
            dismissThen { NextStepNavigator.addPlace() }
        case .findFriends:
            dismissThen { NextStepNavigator.findPeople() }
        case .explore: explore()
        case .suggestion(let suggestion):
            navigationController?.pushViewController(SuggestionDetailViewController(suggestion: suggestion), animated: true)
        case .intro, .example: break
        }
    }

    private func dismissThen(_ go: @escaping () -> Void) {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true, completion: go)
        } else {
            go()
        }
    }
}

// MARK: - UITableViewDelegate
extension SuggestionsViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        perform(sections[indexPath.section].rows[indexPath.row])
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let title = sections[section].title else { return nil }
        return RichSectionHeader(title: title, symbol: sections[section].symbol)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        sections[section].title == nil ? 8 : RichSectionHeader.height
    }

    func tableView(_ tableView: UITableView, heightForFooterInSection section: Int) -> CGFloat { 4 }
    func tableView(_ tableView: UITableView, viewForFooterInSection section: Int) -> UIView? { UIView() }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard case .suggestion(let suggestion) = sections[indexPath.section].rows[indexPath.row],
              suggestion.isCurrentUserSuggestion else { return nil }

        let deleteAction = UIContextualAction(style: .destructive, title: "Delete") { [weak self] _, _, completionHandler in
            self?.deleteSuggestion(suggestion)
            completionHandler(true)
        }
        deleteAction.image = UIImage(systemName: "trash")

        return UISwipeActionsConfiguration(actions: [deleteAction])
    }
}

// MARK: - CreateSuggestionViewControllerDelegate
extension SuggestionsViewController: CreateSuggestionViewControllerDelegate {
    func didCreateSuggestion(_ suggestion: Suggestion) {
        // A broadcast shows on Network; one sent to a friend isn't on either tab of yours
        guard suggestion.recipientId == nil, currentFeed == .network else { return }
        suggestions.insert(suggestion, at: 0)
        hasLoaded = true
        updateEmptyState()
    }
}

// MARK: - SuggestionTableViewCellDelegate
extension SuggestionsViewController: SuggestionTableViewCellDelegate {
    func suggestionTableViewCell(_ cell: SuggestionTableViewCell, didTapPlace place: Place) {
        // Navigate to place detail view
        let placeDetailVC = PlaceDetailViewController(place: place)
        navigationController?.pushViewController(placeDetailVC, animated: true)
    }
    
    func suggestionTableViewCell(_ cell: SuggestionTableViewCell, didTapPlaceId placeId: String) {
        // Fetch place details and navigate
        fetchPlaceAndNavigate(placeId: placeId)
    }
    
    func suggestionTableViewCell(_ cell: SuggestionTableViewCell, didTapComments suggestion: Suggestion) {
        // Navigate to suggestion detail view for comments
        let detailVC = SuggestionDetailViewController(suggestion: suggestion)
        navigationController?.pushViewController(detailVC, animated: true)
    }
    
    func suggestionTableViewCell(_ cell: SuggestionTableViewCell, didTapLike suggestion: Suggestion) {
        handleLikeTap(for: suggestion)
    }
    
    private func openPlaceInGoogleMaps(_ place: Place) {
        // Get coordinates from place location
        guard let location = place.location?.clLocation else {
            showError("Location not available for this place")
            return
        }
        
        let latitude = location.coordinate.latitude
        let longitude = location.coordinate.longitude
        
        // Open place in Google Maps
        let googleMapsURL = "comgooglemaps://?q=\(latitude),\(longitude)&center=\(latitude),\(longitude)&zoom=15"
        
        if let url = URL(string: googleMapsURL), UIApplication.shared.canOpenURL(url) {
            // Google Maps is installed, open it
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        } else {
            // Google Maps not installed, open in web browser
            let webURL = "https://www.google.com/maps/search/?api=1&query=\(latitude),\(longitude)&query_place_id=\(place.googlePlaceId ?? "")"
            if let url = URL(string: webURL) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
        }
    }
    
    private func fetchPlaceAndNavigate(placeId: String) {
        let loadingAlert = AlertPresenter.showLoading(message: "Fetching place details...", from: self)
        
        PlaceService.shared.fetchPlaceById(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success(let place):
                        let placeDetailVC = PlaceDetailViewController(place: place)
                        self?.navigationController?.pushViewController(placeDetailVC, animated: true)
                    case .failure(let error):
                        Logger.debug("Error fetching place: \(error)")
                        self?.showErrorWithRetry(error) {
                            self?.fetchPlaceAndNavigate(placeId: placeId)
                        }
                    }
                }
            }
        }
    }
}

