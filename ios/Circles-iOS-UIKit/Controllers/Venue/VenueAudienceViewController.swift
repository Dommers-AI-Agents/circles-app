import UIKit

/// The people behind a dashboard number: who follows this venue, or who saved
/// it. Deliberately read-only — no message/connect buttons, so owner lists
/// can't become a DM harvesting tool. Owners broadcast via Announcements.
class VenueAudienceViewController: BaseViewController {

    enum Mode {
        case followers
        case savers

        var title: String {
            switch self {
            case .followers: return "Followers"
            case .savers: return "Saved By"
            }
        }
    }

    // MARK: - Properties

    private let venueId: String
    private let mode: Mode
    private var people: [VenueUserCard] = []
    private var headerText: String?

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        switch mode {
        case .followers: return "No followers yet. Your window QR and announcements are how people find you."
        case .savers: return "No visible saves yet."
        }
    }

    // MARK: - UI

    private lazy var chrome = RichListChrome(compactTitle: mode.title)

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.separatorStyle = .none
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        table.contentInset.bottom = 24
        return table
    }()

    // MARK: - Init

    init(venueId: String, mode: Mode) {
        self.venueId = venueId
        self.mode = mode
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()

        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: mode.title, subtitle: nil, symbol: heroSymbol, tint: heroTint)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    private var heroSymbol: String { mode == .followers ? "bell.fill" : "bookmark.fill" }
    private var heroTint: UIColor { mode == .followers ? RichStyle.Tint.blue : RichStyle.Tint.yellow }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    // MARK: - Data

    override func loadData(completion: (() -> Void)? = nil) {
        switch mode {
        case .followers:
            RewardsService.shared.getVenueFollowers(venueId: venueId) { [weak self] result in
                DispatchQueue.main.async {
                    completion?()
                    guard let self = self else { return }
                    switch result {
                    case .success(let data):
                        self.people = data.followers
                        self.headerText = data.count == 1
                            ? "1 person follows this place"
                            : "\(data.count) people follow this place"
                        self.reload()
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        case .savers:
            RewardsService.shared.getVenueSavers(venueId: venueId) { [weak self] result in
                DispatchQueue.main.async {
                    completion?()
                    guard let self = self else { return }
                    switch result {
                    case .success(let data):
                        self.people = data.savers
                        // Be explicit that privacy hides some savers — an
                        // owner comparing this list to the tile count would
                        // otherwise read the gap as a bug
                        let hidden = data.totalCount - data.count
                        var text = data.totalCount == 1
                            ? "1 person saved this place"
                            : "\(data.totalCount) people saved this place"
                        if hidden > 0 {
                            text += " · \(hidden) kept their save private"
                        }
                        self.headerText = text
                        self.reload()
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func reload() {
        // Their faces over the count (and how many kept their save private)
        let faces = people.prefix(6).map(\.profilePicture)
        chrome.hero.configure(title: mode.title, subtitle: headerText,
                              symbol: faces.isEmpty ? heroSymbol : nil, tint: heroTint, faces: faces)
        // The plain look (no header) keeps the count line over the list
        if !chrome.isRich, let text = headerText {
            let label = UILabel()
            label.text = text
            label.font = UIFont.systemFont(ofSize: 13)
            label.textColor = .secondaryLabel
            label.textAlignment = .center
            label.numberOfLines = 0
            label.frame = CGRect(x: 0, y: 0, width: tableView.bounds.width, height: 44)
            tableView.tableHeaderView = label
        }
        tableView.reloadData()
        chrome.heroDidChange()
        if people.isEmpty {
            showEmptyState()
        } else {
            hideEmptyState()
        }
    }
}

// MARK: - UITableViewDataSource / Delegate

extension VenueAudienceViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        people.count
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { 8 }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let person = people[indexPath.row]
        // Read-only on purpose: no message or connect buttons on an owner's list
        var card = RichPersonCard(name: person.displayName, pictureURL: person.profilePicture)
        card.meta = person.username.map { "@\($0)" }
        if mode == .savers, let savedAt = person.savedAt {
            card.footnote = "Saved \(Self.savedFormatter.string(from: savedAt))"
        }
        cell.configure(card)
        cell.selectionStyle = .none
        return cell
    }

    private static let savedFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        return formatter
    }()

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
    }
}
