import UIKit

/// Settings › Muted in Activity (Wes, 2026-12-18): the people, check-ins and
/// places you asked to see less of from a card's "•••", each with Unmute.
/// Muting never unfollowed anyone; nobody is told either way.
final class MutedInActivityViewController: BaseViewController {

    private struct Row {
        let person: FeedPreferencesService.Person
        let request: FeedMuteRequest
        let detail: String
    }

    private var sections: [(title: String, symbol: String, rows: [Row])] = []
    private var hiddenCount = 0

    private let chrome = RichListChrome(compactTitle: "Muted in Activity")

    private let tableView: UITableView = {
        let tableView = UITableView(frame: .zero, style: .grouped)
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.separatorStyle = .none
        tableView.backgroundColor = .clear
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 110
        tableView.sectionFooterHeight = 4
        tableView.contentInset.bottom = 24
        return tableView
    }()

    // An example, so the page is never bare (what this is and how to use it)
    override var emptyStateMessage: String? {
        "Nothing muted\n\nTap ••• on any Activity card to see less of someone — say, a friend's daily gym check-ins — without unfollowing them."
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Muted in Activity"
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: "Muted in Activity",
                              subtitle: "You still follow them and see their places on the map; only your Activity feed changes.",
                              symbol: "speaker.slash.fill")
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func loadData(completion: (() -> Void)? = nil) {
        FeedPreferencesService.shared.fetch { [weak self] result in
            guard let self else { completion?(); return }
            switch result {
            case .success(let prefs): self.apply(prefs)
            case .failure(let error): self.showError(error)
            }
            completion?()
        }
    }

    private func apply(_ prefs: FeedPreferencesService.Preferences) {
        hiddenCount = prefs.hiddenCount
        let people = prefs.mutedPeople.map {
            Row(person: $0, request: FeedMuteRequest(kind: .person, actorId: $0.actorId), detail: "All of their activity")
        }
        let checkIns = prefs.mutedCheckIns.map {
            Row(person: $0, request: FeedMuteRequest(kind: .checkIns, actorId: $0.actorId), detail: "Check-ins · new places still show")
        }
        let places = prefs.mutedVisits.map { person -> Row in
            let place = person.placeName ?? "one place"
            return Row(person: person,
                       request: FeedMuteRequest(kind: .visits, actorId: person.actorId, placeKey: person.placeKey),
                       detail: "Check-ins at \(place)")
        }
        sections = [
            (title: "People", symbol: "speaker.slash.fill", rows: people),
            (title: "Check-ins", symbol: "figure.walk", rows: checkIns),
            (title: "At one place", symbol: "mappin.slash", rows: places)
        ].filter { !$0.rows.isEmpty }
        let total = people.count + checkIns.count + places.count
        var subtitle = total == 0 ? "You haven't muted anyone." : (total == 1 ? "1 thing muted." : "\(total) things muted.")
        if hiddenCount > 0 { subtitle += hiddenCount == 1 ? " 1 card hidden." : " \(hiddenCount) cards hidden." }
        chrome.hero.configure(title: "Muted in Activity", subtitle: subtitle, symbol: "speaker.slash.fill")
        chrome.heroDidChange()
        tableView.reloadData()
        if total == 0 { showEmptyState() } else { hideEmptyState() }
    }

    private func unmute(_ row: Row) {
        FeedPreferencesService.shared.unmute(row.request) { [weak self] result in
            switch result {
            case .success(let prefs): self?.apply(prefs)
            case .failure(let error): self?.showError(error)
            }
        }
    }
}

extension MutedInActivityViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let row = sections[indexPath.section].rows[indexPath.row]
        var card = RichPersonCard(name: row.person.displayName ?? "Someone", pictureURL: row.person.profilePicture)
        card.meta = row.detail
        card.action = RichPersonCard.Action(title: "Unmute", style: .secondary)
        cell.configure(card)
        cell.onAction = { [weak self] in self?.unmute(row) }
        return cell
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        RichSectionHeader(title: sections[section].title, symbol: sections[section].symbol)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { chrome.didScroll(scrollView) }
}
