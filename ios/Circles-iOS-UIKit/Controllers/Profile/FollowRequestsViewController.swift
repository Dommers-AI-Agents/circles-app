import UIKit

/// Settings → Privacy → Follow Requests, and where a `follow_request` push
/// lands: people asking to follow a private profile (Wes, 2026-11-02).
/// Accept lets them follow; Decline removes the ask without telling them.
/// Each asker is a card (Wes, 2026-12-08: "all screen views are pretty and
/// rich"): their city and place count, bio and when they asked.
final class FollowRequestsViewController: BaseTableViewController {

    private var requests: [FollowRequest] = []
    private let chrome = RichListChrome(compactTitle: "Follow Requests")

    override var emptyStateMessage: String? { "No one is waiting.\nWhen your profile is private, people who ask to follow you show up here." }
    override var reloadsDataOnAppear: Bool { true }

    init() {
        super.init(style: .grouped)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Follow Requests"
        navigationItem.largeTitleDisplayMode = .never
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 110
        tableView.sectionHeaderHeight = 4
        tableView.sectionFooterHeight = 4
        chrome.install(in: self, tableView: tableView)
        configureHero()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    private func configureHero() {
        let count = requests.count
        let subtitle: String? = count == 0 ? nil
            : (count == 1 ? "1 person is asking to follow you" : "\(count) people are asking to follow you")
        chrome.hero.configure(title: "Follow Requests", subtitle: subtitle,
                              symbol: count == 0 ? "person.badge.clock.fill" : nil,
                              tint: RichStyle.Tint.purple,
                              faces: requests.prefix(6).map(\.user.profilePicture))
        chrome.heroDidChange()
    }

    override func loadData(completion: (() -> Void)? = nil) {
        FollowRequestService.shared.fetchRequests { [weak self] result in
            guard let self = self else { completion?(); return }
            switch result {
            case .success(let requests):
                self.requests = requests
                self.tableView.reloadData()
                self.configureHero()
                requests.isEmpty ? self.showEmptyState() : self.hideEmptyState()
            case .failure(let error):
                // A failed load keeps whatever was showing
                AlertPresenter.showError(error, from: self)
            }
            completion?()
        }
    }

    // MARK: - Table

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        requests.count
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let request = requests[indexPath.row]
        var card = RichPersonCard.standard(for: request.user)
        card.meta = PeopleListCopy.metaLine(city: request.user.location, placesCount: request.user.placesCount)
        card.footnote = PeopleListCopy.askedLine(request.createdAt)
        card.action = .init(title: "Accept", style: .primary)
        card.secondaryAction = .init(title: "Decline", style: .secondary)
        cell.configure(card)
        cell.accessibilityLabel = "\(request.user.displayName) asked to follow you"
        cell.onAction = { [weak self] in self?.answer(request, accept: true) }
        cell.onSecondaryAction = { [weak self] in self?.answer(request, accept: false) }
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        navigationController?.pushViewController(ProfileViewController(user: requests[indexPath.row].user), animated: true)
    }

    private func answer(_ request: FollowRequest, accept: Bool) {
        let done: (Result<Void, APIError>) -> Void = { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success:
                if let index = self.requests.firstIndex(where: { $0.id == request.id }) {
                    self.requests.remove(at: index)
                    self.tableView.deleteRows(at: [IndexPath(row: index, section: 0)], with: .automatic)
                }
                self.configureHero()
                if self.requests.isEmpty { self.showEmptyState() }
                if accept { self.showSuccess("\(request.user.displayName) now follows you.") }
            case .failure(let error):
                AlertPresenter.showError(error, from: self)
            }
        }
        if accept {
            FollowRequestService.shared.accept(request.requesterId, completion: done)
        } else {
            FollowRequestService.shared.decline(request.requesterId, completion: done)
        }
    }
}
