import UIKit

/// Followers, Following and Connections from a profile. Each person is a
/// card (Wes, 2026-12-08: "all screen views are pretty and rich"): their
/// city and place count, CONNECTED or FOLLOWS YOU, their bio, and the
/// Follow / Following / View button.
class FollowersListViewController: BaseViewController {

    // MARK: - Properties
    var userId: String?
    var listType: FollowListType = .followers
    private var users: [User] = []
    private var filteredUsers: [User] = []
    private var isSearching = false

    // MARK: - UI Elements
    private lazy var chrome = RichListChrome(compactTitle: listType.title, showsHero: false)

    private let tableView: UITableView = {
        let tableView = UITableView()
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.separatorStyle = .none
        tableView.backgroundColor = Constants.Colors.background
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 110
        tableView.contentInset.bottom = 24
        return tableView
    }()
    
    private let searchController: UISearchController = {
        let searchController = UISearchController(searchResultsController: nil)
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchBar.placeholder = "Search users"
        return searchController
    }()
    
    // Loading indicator removed - using BaseViewController's built-in indicator
    
    // Empty state label removed - using BaseViewController's built-in empty state
    
    // MARK: - Helper Methods
    /// Helper function to create a type-safe completion handler for API requests
    private func createAPICompletion<T>(_ completion: @escaping (Result<T, Error>) -> Void) -> (Result<T, APIError>) -> Void {
        return { [weak self] result in
            guard let self = self else { return }
            
            switch result {
            case .success(let response):
                completion(.success(response))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    // MARK: - Lifecycle
    // MARK: - BaseViewController Configuration
    override var showsLoadingIndicator: Bool { true }
    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        switch listType {
        case .followers:
            return "No followers yet\n\nWhen people follow you, they'll appear here."
        case .following:
            return "Not following anyone\n\nFind people to follow and they'll appear here."
        case .connections:
            return "No connections yet\n\nConnect with people and they'll appear here."
        }
    }

    /// The empty screen's way forward (2026-11-02: never a dead end)
    override var emptyStateActionTitle: String? { NextStep.findPeople.title }
    override func emptyStateActionTapped() {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true) { NextStepNavigator.findPeople() }
        } else {
            NextStepNavigator.findPeople()
        }
    }
    
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        setupSearchController()
        setupSSEListener()
    }
    
    override func loadData(completion: (() -> Void)?) {
        loadUsers()
        completion?()
    }
    
    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }
    
    deinit {
        SSEService.shared.removeDelegate(self)
    }
    
    // MARK: - Setup
    private func setupUI() {
        setupNavigationBar(title: listType.title)
        
        view.addSubview(tableView)
        
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        
        chrome.install(in: self, tableView: tableView)
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
    }
    
    private func setupSearchController() {
        searchController.searchResultsUpdater = self
        searchController.delegate = self
        navigationItem.searchController = searchController
        definesPresentationContext = true
    }
    
    private func setupSSEListener() {
        SSEService.shared.addDelegate(self)
    }
    
    // MARK: - Data Loading
    private func loadUsers() {
        guard let userId = userId else { return }

        switch listType {
        case .followers:
            loadFollowers(userId: userId)
        case .following:
            loadFollowing(userId: userId)
        case .connections:
            loadConnections()
        }
    }
    
    private func loadFollowers(userId: String) {
        APIService.shared.request(
            endpoint: "users/\(userId)/followers",
            method: .get,
            requiresAuth: true
        ) { [weak self] (result: Result<FollowersResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else { return }
                
                switch result {
                case .success(let response):
                    self.users = response.followers
                    self.filteredUsers = response.followers
                    self.tableView.reloadData()
                    self.updateEmptyState()
                case .failure(let error):
                    self.showError(FriendlyError.message(for: error))
                    self.updateEmptyState()
                }
            }
        }
    }
    
    private func loadFollowing(userId: String) {
        APIService.shared.request(
            endpoint: "users/\(userId)/following",
            method: .get,
            requiresAuth: true
        ) { [weak self] (result: Result<FollowingResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else { return }
                
                switch result {
                case .success(let response):
                    self.users = response.following
                    self.filteredUsers = response.following
                    self.tableView.reloadData()
                    self.updateEmptyState()
                case .failure(let error):
                    self.showError(FriendlyError.message(for: error))
                    self.updateEmptyState()
                }
            }
        }
    }
    
    /// Accepted connections for the signed-in user. Unlike followers/following
    /// there's no `users/:id/connections` endpoint — `GET /connections` is
    /// always scoped to the caller — so this list is owner-only, which
    /// `showFollowersList` enforces before pushing.
    private func loadConnections() {
        NetworkManager.shared.fetchConnectionUsers { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }

                switch result {
                case .success(let users):
                    // The Connections stat counts accepted connections only;
                    // pending requests belong on the Network tab, not here.
                    let accepted = users.filter { $0.connectionStatus == "accepted" }
                    self.users = accepted
                    self.filteredUsers = accepted
                    self.tableView.reloadData()
                    self.updateEmptyState()
                case .failure(let error):
                    self.showError(FriendlyError.message(for: error))
                    self.updateEmptyState()
                }
            }
        }
    }

    private func updateEmptyState() {
        let isEmpty = isSearching ? filteredUsers.isEmpty : users.isEmpty
        
        if isEmpty {
            if isSearching {
                showEmptyState(message: "No users found")
            } else {
                showEmptyState()
            }
        } else {
            hideEmptyState()
        }
    }
    
    // Removed - using BaseViewController's showError method
}

// MARK: - UITableViewDataSource
extension FollowersListViewController: UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return isSearching ? filteredUsers.count : users.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let user = isSearching ? filteredUsers[indexPath.row] : users[indexPath.row]
        let action = followAction(for: user)
        cell.configure(card(for: user, action: action))
        cell.onAction = { [weak self] in
            switch action {
            case .follow: self?.toggleFollow(user, wasFollowing: false)
            case .following: self?.toggleFollow(user, wasFollowing: true)
            case .view: self?.openProfile(user)
            case .none: break
            }
        }
        return cell
    }

    private func followAction(for user: User) -> FollowListAction {
        FollowListAction.resolve(listType: listType,
                                 isFollowing: user.isFollowing ?? (listType == .following),
                                 isMe: AuthService.shared.isMe(user.id))
    }

    /// This person as a card: their city and place count, CONNECTED or
    /// FOLLOWS YOU, their bio and the row's button
    private func card(for user: User, action: FollowListAction) -> RichPersonCard {
        var card = RichPersonCard.standard(for: user)
        if AuthService.shared.isMe(user.id) {
            card.name = "You"
            card.ring = .you
        }
        card.meta = PeopleListCopy.metaLine(city: user.location, placesCount: user.placesCount)
        // Every row on Connections is one, and everyone on your own Followers
        // list follows you: the pill only says something elsewhere
        let ownFollowers = listType == .followers && userId.map { AuthService.shared.isMe($0) } == true
        if listType == .connections {
            card.badge = nil
        } else if card.badge == nil, user.followsYou == true, !ownFollowers {
            card.badge = ("FOLLOWS YOU", RichStyle.Tint.teal)
        }
        switch action {
        case .follow: card.action = .init(title: "Follow", style: .primary)
        case .following: card.action = .init(title: "Following", style: .secondary)
        case .view: card.action = .init(title: "View", style: .secondary)
        case .none: break
        }
        return card
    }
}

// MARK: - UITableViewDelegate
extension FollowersListViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let user = isSearching ? filteredUsers[indexPath.row] : users[indexPath.row]
        openProfile(user)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}

// MARK: - UISearchResultsUpdating
extension FollowersListViewController: UISearchResultsUpdating {
    func updateSearchResults(for searchController: UISearchController) {
        guard let searchText = searchController.searchBar.text?.lowercased(), !searchText.isEmpty else {
            isSearching = false
            filteredUsers = users
            tableView.reloadData()
            updateEmptyState()
            return
        }
        
        isSearching = true
        filteredUsers = users.filter { user in
            let displayName = user.displayName.lowercased()
            return displayName.contains(searchText)
        }
        tableView.reloadData()
        updateEmptyState()
    }
}

// MARK: - UISearchControllerDelegate
extension FollowersListViewController: UISearchControllerDelegate {
    func willDismissSearchController(_ searchController: UISearchController) {
        isSearching = false
        filteredUsers = users
        tableView.reloadData()
        updateEmptyState()
    }
}

// MARK: - SSEServiceDelegate
extension FollowersListViewController: SSEServiceDelegate {
    func sseService(_ service: SSEService, didReceiveEvent event: SSEEvent) {
        switch event.type {
        case .followerAdded, .followerRemoved:
            if listType == .followers {
                // Reload the followers list
                loadUsers()
            }
        case .followingAdded, .followingRemoved:
            if listType == .following {
                // Reload the following list
                loadUsers()
            }
        case .connectionAccepted, .connectionDeclined:
            if listType == .connections {
                // A connection was just accepted or removed elsewhere
                loadUsers()
            }
        default:
            break
        }
    }
    
    func sseServiceDidConnect(_ service: SSEService) {
        // Connection established
    }
    
    func sseServiceDidDisconnect(_ service: SSEService, error: Error?) {
        // Connection lost
    }
}

// MARK: - Follow / View
extension FollowersListViewController {
    /// Flips the button at once, then asks the server; a failure flips it back
    func toggleFollow(_ user: User, wasFollowing isFollowing: Bool) {
        let endpoint = isFollowing ? "users/\(user.id)/unfollow" : "users/\(user.id)/follow"
        replace(user.copy(isFollowing: !isFollowing))

        APIService.shared.request(
            endpoint: endpoint,
            method: .post,
            requiresAuth: true
        ) { [weak self] (result: Result<FollowResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else { return }

                switch result {
                case .success(let response):
                    AuthService.shared.recordFollowChange(userId: user.id, isFollowing: !isFollowing)
                    // First follow of this person earns a dime — play it
                    if !isFollowing {
                        PiggyBankDepositView.play(credit: response.piggyBank)
                    }
                    // Further updates arrive via SSE
                case .failure(let error):
                    // Put the button back
                    self.replace(user.copy(isFollowing: isFollowing))
                    self.showError(FriendlyError.message(for: error))
                }
            }
        }
    }

    /// Swaps this person into both lists and redraws their row
    private func replace(_ user: User) {
        if let index = users.firstIndex(where: { $0.id == user.id }) { users[index] = user }
        if let index = filteredUsers.firstIndex(where: { $0.id == user.id }) { filteredUsers[index] = user }
        let shown = isSearching ? filteredUsers : users
        if let row = shown.firstIndex(where: { $0.id == user.id }), row < tableView.numberOfRows(inSection: 0) {
            tableView.reloadRows(at: [IndexPath(row: row, section: 0)], with: .none)
        }
    }

    func openProfile(_ user: User) {
        let profileVC = ProfileViewController(user: user)
        navigationController?.pushViewController(profileVC, animated: true)
    }
}

// MARK: - Response Model
struct UsersListResponse: Codable {
    let success: Bool
    let users: [User]
}

struct FollowersResponse: Codable {
    let success: Bool
    let count: Int
    let followers: [User]
}

struct FollowingResponse: Codable {
    let success: Bool
    let count: Int
    let following: [User]
}

