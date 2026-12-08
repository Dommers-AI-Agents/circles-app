import UIKit

/// The host's waitlist (Business, 2026-11-09): the setting (on/off and the
/// quoted wait), then the line oldest first — Notify (pushes the guest),
/// Seated, Remove. Refreshed every 20 s and whenever a waitlist push lands.
final class VenueWaitlistViewController: BaseViewController {

    override var enablesPullToRefresh: Bool { true }
    override var reloadsDataOnAppear: Bool { true }

    private let venueId: String
    private var settings: StoreWaitlist
    private var line: [WaitlistEntry] = []
    private var poller: Timer?
    private var observer: NSObjectProtocol?
    /// The setting and how many wait, for Manage Store's row
    var onChanged: ((StoreWaitlist, Int) -> Void)?

    private let chrome = RichListChrome(compactTitle: "Waitlist")
    private var storeName: String?

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.separatorStyle = .none
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 76
        table.contentInset.bottom = 24
        return table
    }()

    init(venueId: String, settings: StoreWaitlist?) {
        self.venueId = venueId
        self.settings = settings ?? StoreWaitlist()
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func viewDidLoad() {
        super.viewDidLoad()
        if navigationController?.viewControllers.first === self {
            navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        }
        // A walk-in by name, no app needed (Wes, 2026-12-04)
        navigationItem.rightBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "person.badge.plus"),
                                                            primaryAction: UIAction { [weak self] _ in self?.addWalkIn() })
        navigationItem.rightBarButtonItem?.accessibilityLabel = WaitlistCopy.walkInTitle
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
        tableView.refreshControl = refreshControl
        chrome.install(in: self, tableView: tableView)
        renderHero()
        observer = NotificationCenter.default.addObserver(forName: .waitlistChanged, object: nil, queue: .main) { [weak self] _ in self?.loadData() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    /// The store's name and how long the line is
    private func renderHero() {
        // The name stays once seen, so the header doesn't flip when the line empties
        if let name = line.first?.venueName { storeName = name }
        chrome.hero.configure(title: storeName ?? "Waitlist",
                              subtitle: VenueListCopy.waitlistSummary(enabled: settings.enabled, waiting: line.count,
                                                                      quoteMinutes: settings.quoteMinutes),
                              symbol: "person.3.fill", tint: RichStyle.Tint.purple)
        chrome.heroDidChange()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        poller?.invalidate()
        poller = nil
    }

    override func loadData(completion: (() -> Void)? = nil) {
        WaitlistService.shared.storeLine(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { completion?(); return }
                switch result {
                case .success(let data):
                    self.settings = data.settings
                    self.line = data.line
                    self.tableView.reloadData()
                    self.renderHero()
                    self.onChanged?(self.settings, self.line.count)
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t load the waitlist.")
                }
                self.poller?.invalidate()
                self.poller = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
                    if self?.view.window != nil { self?.loadData() }
                }
                completion?()
            }
        }
    }

    // MARK: - Settings

    private func save(_ next: StoreWaitlist) {
        let previous = settings
        settings = next
        tableView.reloadData()
        WaitlistService.shared.saveSettings(venueId: venueId, settings: next) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let saved):
                    self.settings = saved
                    self.tableView.reloadData()
                    self.renderHero()
                    self.onChanged?(saved, self.line.count)
                case .failure(let error):
                    self.settings = previous
                    self.tableView.reloadData()
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t save.")
                }
            }
        }
    }

    /// The host adds a party at the stand: name and party size
    private func addWalkIn() {
        AlertPresenter.showMultiFieldInput(
            title: WaitlistCopy.walkInTitle,
            message: WaitlistCopy.walkInMessage,
            fields: [(placeholder: "Name", keyboardType: .default, initialText: nil),
                     (placeholder: "Party size (2)", keyboardType: .numberPad, initialText: nil)],
            confirmTitle: "Add",
            from: self
        ) { [weak self] values in
            guard let self else { return }
            let name = (values.first ?? nil)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !name.isEmpty else { return self.showError("Add the name the table is for.") }
            let party = WaitlistCopy.walkInPartySize(values.count > 1 ? values[1] : nil)
            WaitlistService.shared.addWalkIn(venueId: self.venueId, name: name, partySize: party) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success: self.loadData()
                    case .failure(let error): self.showError(error.serverMessage ?? "Couldn\u{2019}t add the walk-in.")
                    }
                }
            }
        }
    }

    private func setEnabled(_ isOn: Bool) {
        var next = settings
        next.enabled = isOn
        save(next)
    }

    private func pickQuote(from sourceView: UIView) {
        let actions = WaitlistCopy.quoteOptions.map { minutes in
            (title: "\(minutes) minutes", style: UIAlertAction.Style.default, handler: { [weak self] in
                guard let self else { return }
                var next = self.settings
                next.quoteMinutes = minutes
                self.save(next)
            })
        }
        AlertPresenter.showActionSheet(title: "Quoted wait per party ahead", actions: actions, from: self, sourceView: sourceView)
    }

    // MARK: - The line

    private func act(on entry: WaitlistEntry, sourceView: UIView) {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []
        if !entry.isCalled {
            actions.append((title: "Notify — table's ready", style: .default, handler: { [weak self] in self?.perform(.notify, on: entry) }))
        }
        actions.append((title: "Seated", style: .default, handler: { [weak self] in self?.perform(.seat, on: entry) }))
        actions.append((title: "Remove from the line", style: .destructive, handler: { [weak self] in self?.perform(.remove, on: entry) }))
        AlertPresenter.showActionSheet(title: WaitlistCopy.hostRow(entry), actions: actions, from: self, sourceView: sourceView)
    }

    private func perform(_ action: WaitlistService.HostAction, on entry: WaitlistEntry) {
        WaitlistService.shared.act(venueId: venueId, entryId: entry.entryId, action: action) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success:
                    self.loadData()
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t update the line.")
                    self.loadData()
                }
            }
        }
    }
}

extension VenueWaitlistViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { 2 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 2 : max(line.count, 1)
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        section == 0
            ? RichSectionHeader(title: "Waitlist", symbol: "gearshape.fill", tint: RichStyle.Tint.gray)
            : RichSectionHeader(title: WaitlistCopy.lineHeader(count: line.count), symbol: "person.3.fill", tint: RichStyle.Tint.purple)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        section == 0 ? WaitlistCopy.settingsFooter(enabled: settings.enabled, quoteMinutes: settings.quoteMinutes) : nil
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        cell.selectionStyle = .default
        var card: RichRowCard
        if indexPath.section == 0 {
            if indexPath.row == 0 {
                card = RichRowCard(title: "Taking a waitlist")
                card.leading = .symbol("power", settings.enabled ? RichStyle.Tint.green : RichStyle.Tint.gray)
                card.trailing = .toggle(settings.enabled)
                cell.selectionStyle = .none
            } else {
                card = RichRowCard(title: "Quoted wait")
                card.subtitle = "\(settings.quoteMinutes) minutes per party ahead"
                card.leading = .symbol("timer", RichStyle.Tint.teal)
                card.trailing = .chevron
            }
        } else if line.isEmpty {
            card = RichRowCard(title: settings.enabled ? "The line is empty" : "Turn the waitlist on to take parties")
            card.leading = .symbol(settings.enabled ? "checkmark.circle" : "moon.zzz.fill", RichStyle.Tint.gray)
            card.trailing = .none
            cell.selectionStyle = .none
        } else {
            let entry = line[indexPath.row]
            let position = entry.position ?? indexPath.row + 1
            card = RichRowCard(title: entry.name ?? "Guest")
            card.leading = .symbol(position <= 50 ? "\(position).circle.fill" : "person.fill",
                                   entry.isCalled ? RichStyle.Tint.blue : RichStyle.Tint.purple)
            card.badge = entry.isCalled ? ("CALLED", VenueListCopy.Tone.active.tint) : ("WAITING", VenueListCopy.Tone.new.tint)
            card.subtitle = WaitlistCopy.partyLine(entry.partySize) + (entry.walkIn == true ? " \u{00B7} walk-in" : "")
            // The one flag the host should see at a glance
            if entry.locationUnconfirmed == true {
                card.chips = [RichChip(WaitlistCopy.locationUnconfirmedTag, symbol: "location.slash", tint: RichStyle.Tint.orange)]
            }
            card.footnote = VenueListCopy.waitlistFootnote(entry)
            card.trailing = VenueListCopy.waited(entry).map { .value($0, entry.isCalled ? RichStyle.Tint.blue : Constants.Colors.label) } ?? .chevron
        }
        cell.configure(card)
        cell.onToggle = { [weak self] isOn in self?.setEnabled(isOn) }
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard let cell = tableView.cellForRow(at: indexPath) else { return }
        if indexPath.section == 0 {
            if indexPath.row == 1 { pickQuote(from: cell) }
            return
        }
        guard line.indices.contains(indexPath.row) else { return }
        act(on: line[indexPath.row], sourceView: cell)
    }
}
