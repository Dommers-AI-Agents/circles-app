import UIKit

/// Settings → Admin → Friend Coins (Wes, 2026-12-05: "put it in my app to
/// write as the super user"). Every printed compass coin and whose it is:
/// make one for a person, write its link onto the coin's NFC sticker, check
/// what a coin's chip holds, switch a lost coin off. Super-users only (the
/// server refuses everyone else).
final class FriendCoinsViewController: BaseViewController {

    private var coins: [FriendCoin] = []

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        "No coins yet.\nTap + to make one for a person, then write its link onto the NFC sticker before you seal it into the print."
    }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 60
        return table
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Friend Coins"
        view.backgroundColor = .systemGroupedBackground
        let check = UIBarButtonItem(image: UIImage(systemName: "wave.3.right"), style: .plain, target: self, action: #selector(checkTapped))
        check.accessibilityLabel = "Check a coin"
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(barButtonSystemItem: .add, target: self, action: #selector(addTapped)),
            check
        ]
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "CoinCell")
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    override func loadData(completion: (() -> Void)? = nil) {
        FriendCoinService.shared.list { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self else { return }
                switch result {
                case .success(let coins):
                    self.coins = coins
                    self.tableView.reloadData()
                    coins.isEmpty ? self.showEmptyState() : self.hideEmptyState()
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    // MARK: - Make a coin

    @objc private func addTapped() {
        let picker = FriendCoinPersonPickerViewController { [weak self] user in
            self?.navigationController?.popViewController(animated: true)
            self?.confirmMake(for: user)
        }
        navigationController?.pushViewController(picker, animated: true)
    }

    private func confirmMake(for user: User) {
        AlertPresenter.showConfirmation(
            title: "Make a coin for \(user.displayName)?",
            message: "Scanning or tapping it connects the friend with \(user.displayName) and tours their profile, places and map. Next, write it onto a blank NFC sticker.",
            confirmTitle: "Make Coin",
            from: self
        ) { [weak self] in
            guard let self else { return }
            let loading = AlertPresenter.showLoading(from: self)
            FriendCoinService.shared.create(for: user.id) { result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        switch result {
                        case .success(let made):
                            self.loadData()
                            self.write(code: made.code, url: made.url, owner: user.displayName)
                        case .failure(let error):
                            self.showError(error)
                        }
                    }
                }
            }
        }
    }

    // MARK: - The chip

    private func write(code: String, url link: String, owner: String?) {
        guard let url = URL(string: link) else { return }
        NFCStickerSession.start(.write(url), prompt: FriendCoinCopy.writePrompt) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success:
                FriendCoinService.shared.markWritten(code: code) { _ in DispatchQueue.main.async { self.loadData() } }
                AlertPresenter.showSuccess(
                    title: "Chip written",
                    message: "Coin \(code)\(owner.map { " for \($0)" } ?? "") is on the sticker. Tap it with your iPhone to test it, then seal it into the print (print bambu-coin.sh \(code)).",
                    from: self)
            case .failure(.cancelled):
                break
            case .failure(let failure):
                self.showError(failure)
            }
        }
    }

    @objc private func checkTapped() {
        NFCStickerSession.start(.read, prompt: FriendCoinCopy.readPrompt) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(.read(let link)):
                self.explain(link)
            case .success, .failure(.cancelled):
                break
            case .failure(let failure):
                self.showError(failure)
            }
        }
    }

    private func explain(_ link: String?) {
        switch FriendCoinCopy.match(link, coins: coins) {
        case .blank:
            AlertPresenter.showInfo(title: "Blank chip", message: "Nothing is written on it yet. Tap a coin, then Write the NFC chip.", from: self)
        case .coin(let code):
            let coin = coins.first { $0.code == code }
            AlertPresenter.showInfo(
                title: "\(coin?.ownerName ?? "A") coin",
                message: "Coin \(code)\(coin?.active == false ? ", switched off" : ""). A scan or tap connects the friend with \(coin?.ownerName ?? "its owner").",
                from: self)
        case .unknownCoin(let code):
            AlertPresenter.showInfo(title: "A FavCircles code", message: "It holds /q/\(code), which isn't one of these coins.", from: self)
        case .other(let text):
            AlertPresenter.showInfo(title: "Not a coin", message: text, from: self)
        }
    }

    private func lock(_ coin: FriendCoin) {
        guard let url = URL(string: coin.url) else { return }
        AlertPresenter.showConfirmation(
            title: "Lock this chip for good?",
            message: "A locked chip can never be changed or erased. Only a chip that already holds coin \(coin.code)'s link gets locked. A lost coin can still be switched off here.",
            confirmTitle: "Lock",
            isDestructive: true,
            from: self
        ) { [weak self] in
            NFCStickerSession.start(.lock(expected: url), prompt: FriendCoinCopy.writePrompt) { result in
                guard let self else { return }
                switch result {
                case .success:
                    AlertPresenter.showSuccess(title: "Locked", message: "Coin \(coin.code)'s chip is permanent now.", from: self)
                case .failure(.cancelled):
                    break
                case .failure(let failure):
                    self.showError(failure)
                }
            }
        }
    }

    private func setActive(_ coin: FriendCoin, _ active: Bool) {
        FriendCoinService.shared.setActive(code: coin.code, active: active) { [weak self] result in
            DispatchQueue.main.async {
                if case .failure(let error) = result { self?.showError(error) }
                self?.loadData()
            }
        }
    }

    private func showActions(for coin: FriendCoin, from cell: UIView?) {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = [
            ("Write the NFC chip", .default, { [weak self] in self?.write(code: coin.code, url: coin.url, owner: coin.ownerName) })
        ]
        if coin.nfcWrittenAt != nil {
            actions.append(("Lock the chip\u{2026}", .default, { [weak self] in self?.lock(coin) }))
        }
        actions.append(("Copy link", .default, { UIPasteboard.general.string = coin.url }))
        if coin.active {
            actions.append(("Switch off (lost coin)", .destructive, { [weak self] in
                guard let self else { return }
                AlertPresenter.showConfirmation(
                    title: "Switch off coin \(coin.code)?",
                    message: "Whoever scans it can only send \(coin.ownerName ?? "its owner") a request; it no longer connects anyone at once. You can switch it back on.",
                    confirmTitle: "Switch Off", isDestructive: true, from: self) { self.setActive(coin, false) }
            }))
        } else {
            actions.append(("Switch back on", .default, { [weak self] in self?.setActive(coin, true) }))
        }
        AlertPresenter.showActionSheet(title: coin.ownerName ?? coin.code, message: coin.url, actions: actions, from: self, sourceView: cell)
    }
}

// MARK: - Table
extension FriendCoinsViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { coins.count }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard !coins.isEmpty else { return nil }
        let device = NFCStickerSession.isAvailable ? "" : " Writing needs an iPhone; this device has no NFC."
        return "Every coin is the same compass coin; only its code and chip are the owner's. Write the chip before the printer's pause, test it, then seal it in. Use 25 mm NTAG213/215/216 stickers.\(device)"
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "CoinCell", for: indexPath)
        let coin = coins[indexPath.row]
        var config = cell.defaultContentConfiguration()
        config.text = coin.ownerName ?? "Coin \(coin.code)"
        config.secondaryText = FriendCoinCopy.subtitle(coin, written: coin.nfcWrittenAt != nil)
        config.secondaryTextProperties.color = coin.active ? .secondaryLabel : .systemRed
        config.image = UIImage(systemName: coin.active ? (coin.nfcWrittenAt != nil ? "checkmark.seal" : "seal") : "xmark.seal")
        config.imageProperties.tintColor = coin.active ? Constants.Colors.primary : .systemRed
        cell.contentConfiguration = config
        cell.accessoryType = .disclosureIndicator
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        showActions(for: coins[indexPath.row], from: tableView.cellForRow(at: indexPath))
    }
}

/// Pick the person a coin is for: search by name
final class FriendCoinPersonPickerViewController: BaseViewController, UISearchBarDelegate {
    private let onPick: (User) -> Void
    private var results: [User] = []
    private var pending: APIRequestHandle?
    private var debounce: DispatchWorkItem?

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let searchBar = UISearchBar()
    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        return table
    }()

    init(onPick: @escaping (User) -> Void) {
        self.onPick = onPick
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Who's It For?"
        view.backgroundColor = .systemGroupedBackground
        searchBar.placeholder = "Search people by name"
        searchBar.delegate = self
        searchBar.searchBarStyle = .minimal
        searchBar.autocapitalizationType = .words
        searchBar.translatesAutoresizingMaskIntoConstraints = false
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "PersonCell")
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
        searchBar.becomeFirstResponder()
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        debounce?.cancel()
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 2 else {
            results = []
            tableView.reloadData()
            return
        }
        let work = DispatchWorkItem { [weak self] in self?.search(query) }
        debounce = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }

    private func search(_ query: String) {
        pending?.cancel()
        pending = UserService.shared.searchUsers(query: query) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let users) = result else { return }
                self.results = users
                self.tableView.reloadData()
            }
        }
    }
}

extension FriendCoinPersonPickerViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { results.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "PersonCell", for: indexPath)
        let user = results[indexPath.row]
        var config = cell.defaultContentConfiguration()
        config.text = user.displayName
        if let places = user.placesCount, places > 0 { config.secondaryText = "\(places) place\(places == 1 ? "" : "s")" }
        config.secondaryTextProperties.color = .secondaryLabel
        config.image = UIImage(systemName: "person.crop.circle")
        cell.contentConfiguration = config
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        onPick(results[indexPath.row])
    }
}
