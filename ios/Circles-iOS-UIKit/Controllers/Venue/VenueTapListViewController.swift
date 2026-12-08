import UIKit

/// Manage Store → Tap list (Brew Journal, 2026-12-07). The store keeps its own
/// "on tap now" list: add a beer (catalog search, or type it in), set its menu
/// and price, swipe to take it off tap. Shown on the place page's "On tap now"
/// and in the Brew Journal widget. A list read from the bar's Tapi page
/// becomes the store's own with the first change. Free for every store.
final class VenueTapListViewController: BaseViewController {

    private let venueId: String
    private let venueName: String
    private var taps: [TapBeer] = []
    private var source: String?

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        "Nothing on tap yet.\nTap + to add the beers you're pouring. They show on your place page."
    }

    private let chrome = RichListChrome(compactTitle: "Tap List")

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
        let add = UIBarButtonItem(barButtonSystemItem: .add, target: self, action: #selector(addTapped))
        add.accessibilityLabel = "Add a beer"
        navigationItem.rightBarButtonItem = add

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
        chrome.hero.configure(title: venueName, subtitle: nil, symbol: "mug.fill", tint: RichStyle.Tint.yellow)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    override func loadData(completion: (() -> Void)? = nil) {
        TapListService.shared.ownerList(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self else { return }
                switch result {
                case .success(let data): self.apply(data)
                case .failure(let error): self.showError(error)
                }
            }
        }
    }

    private func apply(_ data: TapListData) {
        taps = data.taps
        source = data.source
        tableView.reloadData()
        chrome.hero.configure(title: venueName, subtitle: taps.isEmpty ? nil : TapListFormat.countLine(taps.count),
                              symbol: "mug.fill", tint: RichStyle.Tint.yellow)
        chrome.heroDidChange()
        taps.isEmpty ? showEmptyState() : hideEmptyState()
    }

    // MARK: - Add

    @objc private func addTapped() {
        let picker = VenueTapListAddViewController(venueId: venueId)
        picker.onAdded = { [weak self] data in self?.apply(data) }
        navigationController?.pushViewController(picker, animated: true)
    }

    // MARK: - Edit + remove

    private func edit(_ beer: TapBeer) {
        let pours = beer.pours ?? []
        let first = pours.first
        AlertPresenter.showMultiFieldInput(
            title: beer.name,
            message: "The menu it's on and the price of a pour. Leave a field blank to clear it.",
            fields: [
                (placeholder: "Menu (e.g. Draft, Rooftop)", keyboardType: .default, initialText: beer.menu),
                (placeholder: "Pour (e.g. Pint, 10 oz)", keyboardType: .default, initialText: first?.label),
                (placeholder: "Price (e.g. 7.50)", keyboardType: .decimalPad, initialText: first?.price.map { String(format: "%.2f", $0) })
            ],
            confirmTitle: "Save",
            from: self
        ) { [weak self] values in
            guard let self else { return }
            let menu: String?
            switch TapListEntry.menu(values[safe: 0] ?? nil) {
            case .success(let value): menu = value
            case .failure(let problem): return self.showError(problem)
            }
            switch TapListEntry.editedPours(pours, label: values[safe: 1] ?? nil, price: values[safe: 2] ?? nil) {
            case .success(let newPours): self.save(beer, menu: menu, pours: newPours)
            case .failure(let problem): self.showError(problem)
            }
        }
    }

    private func save(_ beer: TapBeer, menu: String?, pours: [TapPour]) {
        let loading = AlertPresenter.showLoading(message: "Saving...", from: self)
        TapListService.shared.update(venueId: venueId, beerId: beer.beerId, menu: menu, pours: pours) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let data): self.apply(data)
                    case .failure(let error): self.showError(error)
                    }
                }
            }
        }
    }

    private func remove(_ beer: TapBeer, done: ((Bool) -> Void)? = nil) {
        TapListService.shared.remove(venueId: venueId, beerId: beer.beerId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let data):
                    done?(true)
                    self.apply(data)
                case .failure(let error):
                    done?(false)
                    self.showError(error)
                }
            }
        }
    }
}

// MARK: - Table

extension VenueTapListViewController: UITableViewDataSource, UITableViewDelegate {

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { taps.count }

    // The plain look (no header) keeps the count over the list
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        chrome.isRich || taps.isEmpty ? nil : TapListFormat.countLine(taps.count)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        chrome.isRich ? 8 : UITableView.automaticDimension
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard !taps.isEmpty else { return nil }
        if source == "tapi" {
            return "This list is read from your tap list page every Friday. Change anything here and it becomes yours: we stop reading the page and show what you keep here."
        }
        return "Tap a beer to set its menu and price. Swipe left to take it off tap; it stays in Brew Journal, ready to go back on."
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let beer = taps[indexPath.row]
        var card = RichRowCard(title: beer.name)
        // One color per style, so the IPAs read together down the list
        card.leading = .symbol("mug.fill", RichStyle.Tint.forKey(beer.style ?? beer.name))
        card.subtitle = [beer.brewery, beer.breweryCity].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " \u{00B7} ")
        var chips: [RichChip] = []
        if let style = beer.style, !style.isEmpty { chips.append(RichChip(style, tint: RichStyle.Tint.forKey(style))) }
        if let abv = beer.abv, abv > 0 { chips.append(RichChip(TapListFormat.abvText(abv), symbol: "drop.fill", tint: RichStyle.Tint.orange)) }
        card.chips = chips
        let pours = beer.pours ?? []
        // Its menu, local, then the pours and prices
        card.footnote = [beer.menu?.isEmpty == false ? beer.menu : nil, beer.isLocal == true ? "Local" : nil,
                         TapListFormat.priceLine(pours)].compactMap { $0 }.joined(separator: " \u{00B7} ")
        card.trailing = pours.compactMap(\.price).first.map { .value(TapListFormat.priceText($0), Constants.Colors.label) } ?? .chevron
        cell.configure(card)
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let beer = taps[indexPath.row]
        let cell = tableView.cellForRow(at: indexPath)
        AlertPresenter.showActionSheet(
            title: beer.name,
            actions: [
                ("Menu & price", .default, { [weak self] in self?.edit(beer) }),
                ("Take off tap", .destructive, { [weak self] in self?.remove(beer) })
            ],
            from: self,
            sourceView: cell)
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        let beer = taps[indexPath.row]
        let off = UIContextualAction(style: .destructive, title: "Off Tap") { [weak self] _, _, done in
            self?.remove(beer, done: done)
        }
        return UISwipeActionsConfiguration(actions: [off])
    }
}
