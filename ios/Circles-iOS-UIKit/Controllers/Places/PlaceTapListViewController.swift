import UIKit

/// Everything on tap at a place (Brew Journal, 2026-12-07), from the place
/// page's "On tap now" → See all. Grouped by the bar's menus when it has more
/// than one. Read-only; the store edits its list in Manage Store → Tap list.
final class PlaceTapListViewController: BaseViewController {

    private let globalPlaceId: String
    private let placeName: String
    private var sections: [(title: String?, taps: [TapBeer])] = []

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? { "Nothing on tap right now." }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 60
        table.allowsSelection = false
        return table
    }()

    /// `taps` = what the place page already read (shown at once, then refreshed)
    init(globalPlaceId: String, placeName: String, taps: [TapBeer]) {
        self.globalPlaceId = globalPlaceId
        self.placeName = placeName
        self.sections = TapListFormat.sections(taps)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "On Tap"
        view.backgroundColor = .systemGroupedBackground
        tableView.dataSource = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "TapCell")
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    override func loadData(completion: (() -> Void)? = nil) {
        TapListService.shared.placeTaps(globalPlaceId: globalPlaceId) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self else { return }
                switch result {
                case .success(let data):
                    self.sections = TapListFormat.sections(data.taps)
                    self.tableView.reloadData()
                    data.taps.isEmpty ? self.showEmptyState() : self.hideEmptyState()
                case .failure(let error):
                    // Keep what the place page handed over
                    if self.sections.isEmpty { self.showError(error) }
                }
            }
        }
    }
}

extension PlaceTapListViewController: UITableViewDataSource {

    func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        sections[section].taps.count
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        if section == 0 && sections.count == 1 {
            return "\(placeName) \u{00B7} \(TapListFormat.countLine(sections[0].taps.count))"
        }
        return sections[section].title
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "TapCell", for: indexPath)
        let beer = sections[indexPath.section].taps[indexPath.row]
        var config = UIListContentConfiguration.subtitleCell()
        config.text = beer.name
        config.textProperties.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        config.secondaryText = [TapListFormat.subtitle(beer, showMenu: false), TapListFormat.priceLine(beer.pours ?? [])]
            .compactMap { $0 }.joined(separator: "\n")
        config.secondaryTextProperties.color = .secondaryLabel
        config.secondaryTextProperties.numberOfLines = 0
        cell.contentConfiguration = config
        return cell
    }
}
