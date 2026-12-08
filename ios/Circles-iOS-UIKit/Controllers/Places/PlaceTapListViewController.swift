import UIKit

/// Everything on tap at a place (Brew Journal, 2026-12-07), from the place
/// page's "On tap now" → See all. Grouped by the bar's menus when it has more
/// than one. Read-only; the store edits its list in Manage Store → Tap list.
final class PlaceTapListViewController: BaseViewController {

    private let globalPlaceId: String
    private let placeName: String
    /// The store's photo, across the top behind the header
    private let photoURL: String?
    private let chrome = RichListChrome(compactTitle: "On Tap")
    private var sections: [(title: String?, taps: [TapBeer])] = []

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? { "Nothing on tap right now." }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        table.separatorStyle = .none
        table.contentInset.bottom = 24
        table.allowsSelection = false
        return table
    }()

    /// `taps` = what the place page already read (shown at once, then refreshed)
    init(globalPlaceId: String, placeName: String, taps: [TapBeer], photoURL: String? = nil) {
        self.globalPlaceId = globalPlaceId
        self.placeName = placeName
        self.photoURL = photoURL
        self.sections = TapListFormat.sections(taps)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "On Tap"
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        if let photoURL, !photoURL.isEmpty {
            // Room for the store's photo above its name
            chrome.hero.topInset = 96
            chrome.backdrop.showPhoto(from: photoURL)
        }
        configureHero()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    /// The store's name and how many beers are pouring
    private func configureHero() {
        let count = sections.reduce(0) { $0 + $1.taps.count }
        chrome.hero.configure(title: placeName, subtitle: count > 0 ? TapListFormat.countLine(count) : nil,
                              symbol: photoURL == nil ? "mug.fill" : nil, tint: RichStyle.Tint.orange)
        chrome.heroDidChange()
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
                    self.configureHero()
                    data.taps.isEmpty ? self.showEmptyState() : self.hideEmptyState()
                case .failure(let error):
                    // Keep what the place page handed over
                    if self.sections.isEmpty { self.showError(error) }
                }
            }
        }
    }
}

extension PlaceTapListViewController: UITableViewDataSource, UITableViewDelegate {

    func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        sections[section].taps.count
    }

    /// The bar's menus ("Draft", "Rooftop") when it has more than one; the
    /// header already names the store and the count
    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard chrome.isRich, let title = sections[section].title else { return nil }
        return RichSectionHeader(title: title, symbol: "mug.fill", tint: RichStyle.Tint.orange)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        guard chrome.isRich else { return UITableView.automaticDimension }
        return sections[section].title == nil ? 4 : RichSectionHeader.height
    }

    /// Switched off: the plain headers, as before
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        guard !chrome.isRich else { return nil }
        if section == 0 && sections.count == 1 {
            return "\(placeName) \u{00B7} \(TapListFormat.countLine(sections[0].taps.count))"
        }
        return sections[section].title
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let beer = sections[indexPath.section].taps[indexPath.row]
        var card = RichRowCard(title: beer.name)
        card.leading = .symbol("mug.fill", RichStyle.Tint.forKey(beer.style ?? beer.name))
        card.subtitle = TapListFormat.subtitle(beer, showMenu: false)
        if beer.isLocal == true { card.chips.append(RichChip("Local", symbol: "house.fill", tint: RichStyle.Tint.green)) }
        if let city = beer.breweryCity, !city.isEmpty { card.chips.append(RichChip(city, symbol: "mappin", tint: RichStyle.Tint.teal)) }
        if let ibu = beer.ibu, ibu > 0 { card.chips.append(RichChip("\(TapListFormat.numberText(ibu)) IBU", tint: RichStyle.Tint.orange)) }
        card.footnote = TapListFormat.priceLine(beer.pours ?? [])
        card.trailing = .none
        cell.configure(card)
        cell.selectionStyle = .none
        return cell
    }
}
