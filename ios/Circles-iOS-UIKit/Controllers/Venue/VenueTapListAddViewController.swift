import UIKit

/// Tap list → +: find the beer in the Brew Journal catalog, or type it in
/// (name, brewery, style, ABV). A typed beer the catalog doesn't know is
/// added to it; a blank brewery makes it the store's own beer.
final class VenueTapListAddViewController: BaseViewController {

    /// The list after the add, for the tap list screen
    var onAdded: ((TapListData) -> Void)?

    private let venueId: String
    private var results: [CatalogBeerRow] = []
    private var query = ""
    private var searchHandle: APIRequestHandle?
    private var debounce: DispatchWorkItem?

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let searchBar: UISearchBar = {
        let bar = UISearchBar()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.placeholder = "Beer, brewery or style"
        bar.searchBarStyle = .minimal
        bar.autocapitalizationType = .words
        bar.returnKeyType = .search
        return bar
    }()

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 56
        table.keyboardDismissMode = .onDrag
        return table
    }()

    init(venueId: String) {
        self.venueId = venueId
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Add a Beer"
        view.backgroundColor = .systemGroupedBackground
        searchBar.delegate = self
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "BeerCell")
        view.addSubview(searchBar)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            searchBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            searchBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            searchBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),
            tableView.topAnchor.constraint(equalTo: searchBar.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        searchBar.becomeFirstResponder()
    }

    // MARK: - Search

    private func search(_ text: String) {
        searchHandle?.cancel()
        debounce?.cancel()
        query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 2 else {
            results = []
            tableView.reloadData()
            return
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            let asked = self.query
            self.searchHandle = TapListService.shared.searchCatalog(asked) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self, asked == self.query else { return }
                    self.results = (try? result.get()) ?? []
                    self.tableView.reloadData()
                }
            }
        }
        debounce = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }

    // MARK: - Add

    private func typeItIn() {
        searchBar.resignFirstResponder()
        AlertPresenter.showMultiFieldInput(
            title: "Type it in",
            message: "Leave the brewery blank if you brew it yourself.",
            fields: [
                (placeholder: "Beer name", keyboardType: .default, initialText: query.isEmpty ? nil : query),
                (placeholder: "Brewery", keyboardType: .default, initialText: nil),
                (placeholder: "Style (e.g. Hazy IPA)", keyboardType: .default, initialText: nil),
                (placeholder: "ABV % (e.g. 6.5)", keyboardType: .decimalPad, initialText: nil)
            ],
            confirmTitle: "Add",
            from: self
        ) { [weak self] values in
            guard let self else { return }
            switch TapListEntry.typed(name: values[safe: 0] ?? nil, brewery: values[safe: 1] ?? nil,
                                      style: values[safe: 2] ?? nil, abv: values[safe: 3] ?? nil) {
            case .success(let beer):
                self.run { TapListService.shared.addTypedBeer(venueId: self.venueId, beer: beer, completion: $0) }
            case .failure(let problem):
                self.showError(problem)
            }
        }
    }

    private func run(_ call: (@escaping (Result<TapListData, Error>) -> Void) -> Void) {
        let loading = AlertPresenter.showLoading(message: "Adding...", from: self)
        call { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let data):
                        self.onAdded?(data)
                        self.navigationController?.popViewController(animated: true)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }
}

extension VenueTapListAddViewController: UISearchBarDelegate {
    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) { search(searchText) }
    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) { searchBar.resignFirstResponder() }
}

extension VenueTapListAddViewController: UITableViewDataSource, UITableViewDelegate {

    // 0: type it in; 1: catalog matches
    func numberOfSections(in tableView: UITableView) -> Int { 2 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : results.count
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        section == 1 && !results.isEmpty ? "In Brew Journal" : nil
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 1, query.count >= 2, results.isEmpty else { return nil }
        return "No match yet. Type it in and it joins Brew Journal."
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "BeerCell", for: indexPath)
        var config = UIListContentConfiguration.subtitleCell()
        if indexPath.section == 0 {
            config.text = "Type it in"
            config.secondaryText = "Name, brewery, style and ABV"
            config.image = UIImage(systemName: "square.and.pencil")
        } else {
            let beer = results[indexPath.row]
            config.text = beer.name
            config.secondaryText = [beer.brewery, TapListFormat.detail(style: beer.style, abv: beer.abv)]
                .compactMap { $0 }.joined(separator: " \u{00B7} ")
            config.image = UIImage(systemName: "mug")
        }
        config.secondaryTextProperties.color = .secondaryLabel
        cell.contentConfiguration = config
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        if indexPath.section == 0 { return typeItIn() }
        let beer = results[indexPath.row]
        run { TapListService.shared.addCatalogBeer(venueId: venueId, beerId: beer.id, completion: $0) }
    }
}
