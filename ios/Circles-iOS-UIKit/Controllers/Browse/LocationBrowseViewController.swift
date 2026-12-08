import UIKit

/// Location browse lens — the "where" way in. Lists the states the user has
/// saved places in (with pin counts), independent of how their circles are
/// organized. Drills State › City › places. Circles are never touched.
final class LocationBrowseViewController: BaseTableViewController {

    private var states: [BrowseStateNode] = []
    private var unplaced: BrowseUnplaced?
    private let chrome = RichListChrome(compactTitle: "Browse by Location")

    override var emptyStateMessage: String? {
        "No places to browse yet.\nAdd places to your circles and they'll show up here by location."
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 84
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: "Browse by Location", subtitle: nil, symbol: "map.fill")
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    override func loadData(completion: (() -> Void)? = nil) {
        BrowseService.shared.getLocations { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { completion?(); return }
                switch result {
                case .success(let resp):
                    self.states = resp.states
                    self.unplaced = resp.unplaced
                    self.hideEmptyState()
                    let total = resp.states.reduce(0) { $0 + $1.count } + (resp.unplaced?.count ?? 0)
                    self.chrome.hero.configure(title: "Browse by Location",
                                               subtitle: BrowseCopy.summary(places: total, regions: resp.states.count),
                                               symbol: "map.fill")
                    self.tableView.reloadData()
                    self.chrome.heroDidChange()
                    if self.states.isEmpty && self.unplaced == nil { self.showEmptyState() }
                case .failure(let error):
                    self.showError(error)
                }
                completion?()
            }
        }
    }

    // MARK: - Table

    private var hasUnplaced: Bool { (unplaced?.count ?? 0) > 0 }

    override func numberOfSections(in tableView: UITableView) -> Int { 1 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        states.count + (hasUnplaced ? 1 : 0)
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        var card: RichRowCard
        if isUnplacedRow(indexPath) {
            card = RichRowCard(title: "Unplaced")
            card.subtitle = "Saved without a city"
            card.leading = .symbol("mappin.slash", RichStyle.Tint.gray)
            card.trailing = .value("\(unplaced?.count ?? 0)", Constants.Colors.secondaryLabel)
        } else {
            let node = states[indexPath.row]
            card = RichRowCard(title: node.state)
            // A globe tells a whole country from a state at a glance
            card.leading = .symbol(node.isCountry == true ? "globe.americas.fill" : "mappin.and.ellipse",
                                   RichStyle.Tint.forKey(node.state))
            card.subtitle = BrowseCopy.citiesLine(node.cities)
            card.footnote = BrowseCopy.places(node.count)
            card.trailing = .chevron
        }
        cell.configure(card)
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)

        if isUnplacedRow(indexPath) {
            // Jump straight to the Unplaced list (no city breakdown).
            let vc = CityPlacesViewController(cityKey: unplaced?.cityKey ?? "__unplaced__", titleText: "Unplaced")
            navigationController?.pushViewController(vc, animated: true)
            return
        }

        let node = states[indexPath.row]
        if node.listsVenuesDirectly, let key = node.directRegionKey {
            // A country has no city tier to drill into — list its venues.
            let vc = CityPlacesViewController(cityKey: key, titleText: node.state)
            navigationController?.pushViewController(vc, animated: true)
        } else if node.cities.count == 1, let only = node.cities.first {
            // Only one city — skip the intermediate level (adaptive depth).
            let vc = CityPlacesViewController(cityKey: only.cityKey, titleText: only.city)
            navigationController?.pushViewController(vc, animated: true)
        } else {
            navigationController?.pushViewController(StateCitiesViewController(state: node), animated: true)
        }
    }

    private func isUnplacedRow(_ indexPath: IndexPath) -> Bool {
        hasUnplaced && indexPath.row == states.count
    }
}
