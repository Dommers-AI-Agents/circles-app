import UIKit

/// Who saved a place (Wes, 2026-12-08: "make it pretty? Richer?"). The
/// place's photo fades into the brand wash behind a header with everyone's
/// faces; each saver is a card: their city and place count, the circles they
/// put it in, their rating, a photo they took and when they saved it.
class PlaceSaversViewController: BaseViewController {

    // MARK: - Properties
    var placeId: String?
    var placeName: String?

    /// One saver: who they are and what their saves say
    private struct Row {
        var user: User
        let story: PlaceSaverStory
    }

    private var sections: [(title: String?, symbol: String, rows: [Row])] = []

    // MARK: - UI Elements
    private let chrome = RichListChrome(compactTitle: "Saved by")

    private let tableView: UITableView = {
        let tableView = UITableView(frame: .zero, style: .grouped)
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.separatorStyle = .none
        tableView.backgroundColor = .clear
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 150
        tableView.sectionFooterHeight = 4
        tableView.contentInset.bottom = 24
        return tableView
    }()

    // MARK: - Configuration
    override var emptyStateMessage: String? { "No savers to show yet\n\nWhen people save this place to their circles, they'll appear here." }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    // MARK: - Setup
    private func setupUI() {
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        // Room for the place's photo above the name
        chrome.hero.topInset = 96
        chrome.hero.configure(title: placeName, subtitle: nil)

        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
    }

    // MARK: - Data Loading
    override func loadData(completion: (() -> Void)?) {
        guard let placeId = placeId else {
            completion?()
            return
        }

        PlaceService.shared.fetchPlaceSavers(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { completion?(); return }
                switch result {
                case .success(let response):
                    self.apply(response)
                case .failure(let error):
                    self.showError(error)
                    self.updateEmptyState()
                }
                completion?()
            }
        }
    }

    private func apply(_ response: PlaceSaversResponse) {
        let rows = zip(response.savers, response.stories).map { Row(user: $0, story: $1) }
        let isNetwork: (Row) -> Bool = { $0.user.connectionStatus == "accepted" || $0.user.connectionStatus == "self" }
        let inNetwork = rows.filter(isNetwork)
        let others = rows.filter { !isNetwork($0) }

        if inNetwork.isEmpty || others.isEmpty {
            sections = [(title: nil, symbol: "", rows: inNetwork + others)]
        } else {
            sections = [
                (title: "In your network", symbol: "person.2.fill", rows: inNetwork),
                (title: "Others who saved it", symbol: "sparkles", rows: others)
            ]
        }

        let friends = rows.filter { $0.user.connectionStatus == "accepted" }.count
        let includesYou = rows.contains { $0.user.connectionStatus == "self" }
        let summary = rows.isEmpty ? nil : PlaceSaverCopy.summary(total: rows.count, inNetwork: friends, includesYou: includesYou)
        chrome.hero.configure(title: response.place?.name ?? placeName,
                              subtitle: summary,
                              faces: rows.prefix(6).map(\.user.profilePicture))
        chrome.backdrop.showPhoto(from: response.place?.photoUrl)

        tableView.reloadData()
        chrome.heroDidChange()
        updateEmptyState()
    }

    private func updateEmptyState() {
        if sections.allSatisfy({ $0.rows.isEmpty }) {
            showEmptyState()
        } else {
            hideEmptyState()
        }
    }

    // MARK: - Actions
    private func sendConnectionRequest(to user: User, at indexPath: IndexPath) {
        NetworkManager.shared.sendConnectionRequest(to: user.id) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    guard let self = self,
                          indexPath.section < self.sections.count,
                          indexPath.row < self.sections[indexPath.section].rows.count else { return }
                    // Connecting implies following (the server auto-follows on connect)
                    self.sections[indexPath.section].rows[indexPath.row].user = user.copy(
                        connectionStatus: "pending",
                        isFollowing: true
                    )
                    self.tableView.reloadRows(at: [indexPath], with: .none)
                case .failure(let error):
                    self?.showError(error)
                }
            }
        }
    }
}

// MARK: - UITableViewDataSource
extension PlaceSaversViewController: UITableViewDataSource {
    func numberOfSections(in tableView: UITableView) -> Int {
        return sections.count
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return sections[section].rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let row = sections[indexPath.section].rows[indexPath.row]
        cell.configure(row.story.card(for: row.user))
        cell.onAction = { [weak self] in
            self?.sendConnectionRequest(to: row.user, at: indexPath)
        }
        return cell
    }
}

// MARK: - UITableViewDelegate
extension PlaceSaversViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let user = sections[indexPath.section].rows[indexPath.row].user

        let profileVC = ProfileViewController(user: user)
        navigationController?.pushViewController(profileVC, animated: true)
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let title = sections[section].title else { return nil }
        return RichSectionHeader(title: title, symbol: sections[section].symbol)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        sections[section].title == nil ? 4 : RichSectionHeader.height
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}

// MARK: - Card

extension PlaceSaverStory {
    /// This saver as a card: their city and place count, the circles they put
    /// it in, their rating, when they saved it and a photo they took
    func card(for user: User) -> RichPersonCard {
        var card = RichPersonCard.standard(for: user)
        card.meta = PlaceSaverCopy.metaLine(self)
        card.chips = PlaceSaverCopy.circleChips(self).map {
            $0.hasPrefix("+") ? RichChip($0) : RichChip($0, symbol: "circle.circle.fill")
        }
        if let rating = PlaceSaverCopy.ratingText(self) { card.pill = ("★ \(rating)", .systemYellow) }
        card.footnote = PlaceSaverCopy.savedLine(self)
        card.thumbnailURL = photoUrl
        card.action = RichPersonCard.connectAction(for: user.connectionStatus)
        return card
    }
}
