import UIKit

/// Second level of the location lens: the cities within a state, with pin
/// counts. Data comes from the already-loaded state node (no extra fetch).
final class StateCitiesViewController: BaseTableViewController {

    private let stateNode: BrowseStateNode
    private lazy var chrome = RichListChrome(compactTitle: stateNode.state)

    override var loadsDataOnViewDidLoad: Bool { false }

    init(state: BrowseStateNode) {
        self.stateNode = state
        super.init(style: .plain)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 76
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: stateNode.state,
                              subtitle: BrowseCopy.summary(places: stateNode.count, regions: 0).map {
                                  "\($0) in \(stateNode.cities.count == 1 ? "1 city" : "\(stateNode.cities.count) cities")"
                              },
                              symbol: "building.2.fill", tint: RichStyle.Tint.forKey(stateNode.state))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    override func numberOfSections(in tableView: UITableView) -> Int { 1 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        stateNode.cities.count
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let city = stateNode.cities[indexPath.row]
        var card = RichRowCard(title: city.city)
        card.leading = .symbol("building.2.fill", RichStyle.Tint.forKey(city.city))
        card.subtitle = BrowseCopy.places(city.count)
        cell.configure(card)
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let city = stateNode.cities[indexPath.row]
        navigationController?.pushViewController(
            CityPlacesViewController(cityKey: city.cityKey, titleText: city.city),
            animated: true
        )
    }
}
