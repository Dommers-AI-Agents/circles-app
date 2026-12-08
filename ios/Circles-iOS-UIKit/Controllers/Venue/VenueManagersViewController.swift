import UIKit

/// Team management for a store: the billing owner plus the managers they've
/// invited. Every manager gets the full day-to-day owner surface (dashboard,
/// offers, announcements, QR codes); the Business subscription and ownership
/// itself stay with the single owner account. Owners add managers by the
/// email on the manager's FavCircles account; managers can remove themselves.
class VenueManagersViewController: BaseViewController {

    private let venueId: String
    private let venueName: String
    private var owner: VenueManager?
    private var managers: [VenueManager] = []
    private var canManage = false
    private var maxManagers = 10

    /// Lets the manage hub refresh its "Managers" row count on pop
    var onManagersChanged: ((Int) -> Void)?

    override var enablesPullToRefresh: Bool { true }

    private let chrome = RichListChrome(compactTitle: "Managers")

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.separatorStyle = .none
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        table.contentInset.bottom = 24
        return table
    }()

    init(venueId: String, venueName: String) {
        self.venueId = venueId
        self.venueName = venueName
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)

        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: venueName, subtitle: nil, symbol: "person.2.badge.gearshape.fill", tint: RichStyle.Tint.indigo)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    /// The store's name, its team's faces and how many there are
    private func renderHero() {
        let faces = ([owner].compactMap { $0 } + managers).map(\.profilePicture)
        chrome.hero.configure(title: venueName,
                              subtitle: VenueListCopy.teamSummary(hasOwner: owner != nil, managers: managers.count, max: maxManagers),
                              faces: faces)
        chrome.heroDidChange()
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    override func loadData(completion: (() -> Void)? = nil) {
        RewardsService.shared.getVenueManagers(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self = self else { return }
                switch result {
                case .success(let data):
                    self.owner = data.owner
                    self.managers = data.managers
                    self.canManage = data.canManage ?? false
                    self.maxManagers = data.maxManagers ?? 10
                    self.onManagersChanged?(self.managers.count)
                    self.navigationItem.rightBarButtonItem = self.canManage
                        ? UIBarButtonItem(barButtonSystemItem: .add, target: self, action: #selector(self.addManagerTapped))
                        : nil
                    self.tableView.reloadData()
                    self.renderHero()
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    // MARK: - Add / remove

    @objc private func addManagerTapped() {
        guard managers.count < maxManagers else {
            showError("A store can have at most \(maxManagers) managers")
            return
        }
        AlertPresenter.showTextInput(
            title: "Add a Manager",
            message: "They get the full store dashboard for \(venueName) — offers, announcements, QR codes, and stats. Enter the email on their FavCircles account.",
            placeholder: "manager@example.com",
            keyboardType: .emailAddress,
            from: self
        ) { [weak self] email in
            guard let self = self,
                  let email = email?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !email.isEmpty else { return }
            RewardsService.shared.addVenueManager(venueId: self.venueId, email: email) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let managers):
                        self.applyManagers(managers)
                        self.showSuccess("Manager added")
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func removeManager(_ manager: VenueManager) {
        let isSelf = AuthService.shared.isMe(manager.userId)
        showConfirmation(
            title: isSelf ? "Leave This Store?" : "Remove Manager?",
            message: isSelf
                ? "You'll lose access to the dashboard for \(venueName)."
                : "\(manager.displayName ?? manager.email ?? "This account") will no longer manage \(venueName).",
            confirmTitle: isSelf ? "Leave" : "Remove",
            isDestructive: true
        ) { [weak self] in
            guard let self = self else { return }
            RewardsService.shared.removeVenueManager(venueId: self.venueId, managerId: manager.userId) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let managers):
                        self.applyManagers(managers)
                        if isSelf { self.navigationController?.popToRootViewController(animated: true) }
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func applyManagers(_ managers: [VenueManager]) {
        self.managers = managers
        onManagersChanged?(managers.count)
        tableView.reloadData()
        renderHero()
    }

    private func canRemove(_ manager: VenueManager) -> Bool {
        canManage || AuthService.shared.isMe(manager.userId)
    }
}

// MARK: - Table

extension VenueManagersViewController: UITableViewDataSource, UITableViewDelegate {

    func numberOfSections(in tableView: UITableView) -> Int { 2 }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        section == 0
            ? RichSectionHeader(title: "Owner", symbol: "crown.fill", tint: RichStyle.Tint.orange)
            : RichSectionHeader(title: "Managers", symbol: "person.2.fill", tint: RichStyle.Tint.indigo)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 1 else { return nil }
        if !canManage {
            return "Only the store owner can add or remove managers. You can remove yourself by swiping your row."
        }
        return "Managers get every store tool. Billing and ownership stay with the owner's account."
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : max(managers.count, 1)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath.section == 1, managers.isEmpty {
            let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
            var card = RichRowCard(title: canManage ? "No managers yet" : "No other managers")
            card.subtitle = canManage ? "Tap + to invite someone you trust" : nil
            card.leading = .symbol("person.badge.plus", RichStyle.Tint.gray)
            card.trailing = .none
            cell.configure(card)
            cell.selectionStyle = .none
            return cell
        }
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        cell.selectionStyle = .none
        let person = indexPath.section == 0 ? owner : managers[indexPath.row]
        let name = person?.displayName ?? person?.email ?? (indexPath.section == 0 ? "Store owner" : person?.userId ?? "")
        var card = RichPersonCard(name: name, pictureURL: person?.profilePicture)
        // The email under a name; alone, it is the name
        card.meta = person?.displayName != nil ? person?.email : nil
        if indexPath.section == 0 {
            card.ring = .custom(RichStyle.Tint.orange)
            card.badge = ("OWNER", RichStyle.Tint.orange)
        } else {
            card.badge = AuthService.shared.isMe(person?.userId ?? "") ? ("YOU", RichStyle.Tint.teal) : ("MANAGER", RichStyle.Tint.indigo)
        }
        cell.configure(card)
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard indexPath.section == 1, indexPath.row < managers.count else { return nil }
        let manager = managers[indexPath.row]
        guard canRemove(manager) else { return nil }
        let isSelf = AuthService.shared.isMe(manager.userId)
        let remove = UIContextualAction(style: .destructive, title: isSelf ? "Leave" : "Remove") { [weak self] _, _, done in
            self?.removeManager(manager)
            done(true)
        }
        return UISwipeActionsConfiguration(actions: [remove])
    }
}
