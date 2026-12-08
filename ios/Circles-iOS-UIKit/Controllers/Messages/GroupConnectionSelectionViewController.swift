import UIKit

protocol GroupConnectionSelectionViewControllerDelegate: AnyObject {
    func didSelectConnections(_ connections: [Connection], groupName: String?)
}

/// New Group Message: name it, tick two or more connections. Each person is
/// a card with a check (Wes, 2026-12-08: "all screen views are pretty and
/// rich"): their city, places and when you last talked.
class GroupConnectionSelectionViewController: BaseViewController {

    // MARK: - UI Elements
    private let chrome = RichListChrome(compactTitle: "New Group Message", showsHero: false)

    private let groupNameContainer: UIView = {
        let view = UIView()
        view.backgroundColor = .clear
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let groupNameLabel: UILabel = {
        let label = UILabel()
        label.text = "Group Name"
        label.font = .systemFont(ofSize: 14, weight: .medium)
        label.textColor = .secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let groupNameTextField: UITextField = {
        let textField = UITextField()
        textField.placeholder = "Enter group name (optional)"
        textField.font = .systemFont(ofSize: 16)
        textField.borderStyle = .roundedRect
        textField.translatesAutoresizingMaskIntoConstraints = false
        return textField
    }()
    
    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.separatorStyle = .none
        table.backgroundColor = .systemBackground
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        return table
    }()
    
    private let searchController = UISearchController(searchResultsController: nil)
    
    private let bottomToolbar: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.92)
        view.layer.borderWidth = 0.5
        view.layer.borderColor = UIColor.separator.cgColor
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let selectedCountLabel: UILabel = {
        let label = UILabel()
        label.text = PeopleListCopy.groupSelection(0)
        label.font = .systemFont(ofSize: 16, weight: .medium)
        label.textColor = .label
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private lazy var createButton = UIButton.primaryButton(title: "Create Group")
    
    // MARK: - Properties
    weak var delegate: GroupConnectionSelectionViewControllerDelegate?
    private var connections: [Connection] = []
    private var filteredConnections: [Connection] = []
    private var selectedConnections: Set<String> = [] // Store connection IDs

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
        updateCreateButtonState()
    }
    
    // MARK: - Setup
    private func setupView() {
        setupNavigationBar(title: "New Group Message")
        
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )
        
        view.addSubview(groupNameContainer)
        groupNameContainer.addSubview(groupNameLabel)
        groupNameContainer.addSubview(groupNameTextField)
        view.addSubview(tableView)
        view.addSubview(bottomToolbar)
        bottomToolbar.addSubview(selectedCountLabel)
        bottomToolbar.addSubview(createButton)
        
        createButton.isEnabled = false
        createButton.addTarget(self, action: #selector(createButtonTapped), for: .touchUpInside)
        
        NSLayoutConstraint.activate([
            // Group name container
            groupNameContainer.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            groupNameContainer.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            groupNameContainer.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            
            // Group name label
            groupNameLabel.topAnchor.constraint(equalTo: groupNameContainer.topAnchor, constant: 12),
            groupNameLabel.leadingAnchor.constraint(equalTo: groupNameContainer.leadingAnchor, constant: 16),
            
            // Group name text field
            groupNameTextField.topAnchor.constraint(equalTo: groupNameLabel.bottomAnchor, constant: 8),
            groupNameTextField.leadingAnchor.constraint(equalTo: groupNameContainer.leadingAnchor, constant: 16),
            groupNameTextField.trailingAnchor.constraint(equalTo: groupNameContainer.trailingAnchor, constant: -16),
            groupNameTextField.bottomAnchor.constraint(equalTo: groupNameContainer.bottomAnchor, constant: -12),
            
            // Table view
            tableView.topAnchor.constraint(equalTo: groupNameContainer.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: bottomToolbar.topAnchor),
            
            // Bottom toolbar
            bottomToolbar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            bottomToolbar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            bottomToolbar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            bottomToolbar.heightAnchor.constraint(equalToConstant: 80),
            
            // Selected count label
            selectedCountLabel.leadingAnchor.constraint(equalTo: bottomToolbar.leadingAnchor, constant: 16),
            selectedCountLabel.centerYAnchor.constraint(equalTo: bottomToolbar.centerYAnchor),
            
            // Create button
            createButton.trailingAnchor.constraint(equalTo: bottomToolbar.trailingAnchor, constant: -16),
            createButton.centerYAnchor.constraint(equalTo: bottomToolbar.centerYAnchor),
            createButton.widthAnchor.constraint(equalToConstant: 120),
            createButton.heightAnchor.constraint(equalToConstant: 44)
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
    
    @objc private func createButtonTapped() {
        // Get selected connections
        let selected = connections.filter { connection in
            selectedConnections.contains(connection.id)
        }
        
        // Get group name
        let groupName = groupNameTextField.text?.trimmingCharacters(in: .whitespacesAndNewlines)
        
        // Dismiss and notify delegate
        dismissSheet { [weak self] in
            self?.delegate?.didSelectConnections(selected, groupName: groupName)
        }
    }
    
    // MARK: - Helper Methods
    private func filterConnections(with searchText: String) {
        if searchText.isEmpty {
            filteredConnections = connections
        } else {
            filteredConnections = connections.filter { connection in
                let displayName = connection.connectedUser?.displayName ?? ""
                return displayName.localizedCaseInsensitiveContains(searchText)
            }
        }
        tableView.reloadData()
    }
    
    private func updateCreateButtonState() {
        let selectedCount = selectedConnections.count
        selectedCountLabel.text = PeopleListCopy.groupSelection(selectedCount)
        createButton.isEnabled = selectedCount >= 2
    }
}

// MARK: - UITableViewDataSource
extension GroupConnectionSelectionViewController: UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return isSearching ? filteredConnections.count : connections.count
    }
    
    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let connection = isSearching ? filteredConnections[indexPath.row] : connections[indexPath.row]
        var card = self.card(for: connection)
        card.check = selectedConnections.contains(connection.id)
        cell.configure(card)
        return cell
    }
}

// MARK: - UITableViewDelegate
extension GroupConnectionSelectionViewController: UITableViewDelegate {
    /// A tap ticks or unticks the person
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: false)
        let connection = isSearching ? filteredConnections[indexPath.row] : connections[indexPath.row]
        if selectedConnections.contains(connection.id) {
            selectedConnections.remove(connection.id)
        } else {
            selectedConnections.insert(connection.id)
        }
        tableView.reloadRows(at: [indexPath], with: .none)
        updateCreateButtonState()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}

// MARK: - UISearchResultsUpdating
extension GroupConnectionSelectionViewController: UISearchResultsUpdating {
    func updateSearchResults(for searchController: UISearchController) {
        filterConnections(with: searchController.searchBar.text ?? "")
    }
}