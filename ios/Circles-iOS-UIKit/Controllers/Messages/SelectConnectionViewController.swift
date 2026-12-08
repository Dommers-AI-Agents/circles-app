import UIKit

protocol SelectConnectionViewControllerDelegate: AnyObject {
    func didSelectConnection(_ connection: Connection)
}

/// New Message: pick a connection. Each one is a card over the wash (Wes,
/// 2026-12-08: "all screen views are pretty and rich"): their city, places
/// and when you last talked.
class SelectConnectionViewController: BaseViewController {

    // MARK: - UI Elements
    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.separatorStyle = .none
        table.backgroundColor = .systemBackground
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        table.contentInset.bottom = 24
        return table
    }()
    private let chrome = RichListChrome(compactTitle: "New Message", showsHero: false)

    private let searchController = UISearchController(searchResultsController: nil)
    
    // MARK: - Properties
    weak var delegate: SelectConnectionViewControllerDelegate?
    private var connections: [Connection] = []
    private var filteredConnections: [Connection] = []

    private var isSearching: Bool {
        return searchController.isActive && !(searchController.searchBar.text?.isEmpty ?? true)
    }
    
    // MARK: - BaseViewController Configuration
    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { true }
    override var emptyStateMessage: String? { "No connections available" }

    /// The empty screen's way forward (2026-11-02: never a dead end)
    override var emptyStateActionTitle: String? { NextStep.findPeople.title }
    override func emptyStateActionTapped() {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true) { NextStepNavigator.findPeople() }
        } else {
            NextStepNavigator.findPeople()
        }
    }
    
    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupView()
        setupSearchController()
        setupTableView()
    }
    
    // MARK: - Setup
    private func setupView() {
        setupNavigationBar(title: "New Message")
        
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )
        
        view.addSubview(tableView)
        
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }
    
    private func setupSearchController() {
        searchController.searchResultsUpdater = self
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchBar.placeholder = "Search connections"
        navigationItem.searchController = searchController
        definesPresentationContext = true
    }
    
    private func setupTableView() {
        chrome.install(in: self, tableView: tableView)
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
    }

    /// A row without the person's details (shouldn't happen): their name only
    private func card(for connection: Connection) -> RichPersonCard {
        RichPersonCard.picker(for: connection) ?? RichPersonCard(name: "Unknown User", pictureURL: nil)
    }

    // MARK: - BaseViewController Implementation
    override func loadData(completion: (() -> Void)?) {
        // Get connections from NetworkManager
        connections = NetworkManager.shared.connections
        filteredConnections = connections
        
        // Update empty state
        if connections.isEmpty {
            showEmptyState()
        } else {
            hideEmptyState()
        }
        
        tableView.reloadData()
        completion?()
    }
    
    // MARK: - Actions
    @objc private func cancelTapped() {
        dismissSheet()
    }
    
    // MARK: - Helper Methods
    private func filterConnections(with searchText: String) {
        filteredConnections = connections.filter { connection in
            let displayName = connection.connectedUser?.displayName ?? ""
            let email = connection.connectedUser?.email ?? ""
            return displayName.lowercased().contains(searchText.lowercased()) ||
                   email.lowercased().contains(searchText.lowercased())
        }
        tableView.reloadData()
    }
}

// MARK: - UITableViewDataSource
extension SelectConnectionViewController: UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return isSearching ? filteredConnections.count : connections.count
    }
    
    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let connection = isSearching ? filteredConnections[indexPath.row] : connections[indexPath.row]
        cell.configure(card(for: connection))
        return cell
    }
}

// MARK: - UITableViewDelegate
extension SelectConnectionViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        
        let connection = isSearching ? filteredConnections[indexPath.row] : connections[indexPath.row]
        // Hand the person over only once the sheet (and an active search) is
        // gone, so the conversation the delegate opens has a clear screen
        dismissSheet { [weak self] in
            self?.delegate?.didSelectConnection(connection)
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}

// MARK: - UISearchResultsUpdating
extension SelectConnectionViewController: UISearchResultsUpdating {
    func updateSearchResults(for searchController: UISearchController) {
        if let searchText = searchController.searchBar.text {
            filterConnections(with: searchText)
        }
    }
}