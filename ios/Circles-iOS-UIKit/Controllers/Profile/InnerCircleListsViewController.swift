import UIKit

/// The Inner Circle lists: family, the gym people, work.
///
/// One list was the original assumption and it was the wrong one — the people
/// you'd tell about a bar are not the people you'd tell about a hospital. A
/// list is picked wherever privacy is, so what is named here is what the rest
/// of the app offers.
///
/// Deleting a list is not a cosmetic act: anything set to it stops being
/// visible to those people immediately, because access is judged against the
/// lists as they are now, on every read. The confirmation says so.
///
/// List | Circles at the top (Wes, 2026-12-07): the list is the summary that
/// scans well when there are many; Circles is the same picture as My Network
/// → My People → Inner Circles (`InnerCirclesVisualViewController`, embedded
/// as is, so both places edit and draw the same way). The choice is kept on
/// the account (`InnerCirclesViewPreference`).
final class InnerCircleListsViewController: BaseViewController {

    override var showsLoadingIndicator: Bool { true }
    override var enablesPullToRefresh: Bool { true }
    /// The member editor pushed from here writes the list and comes back;
    /// this screen must show the new count, not the one it loaded with
    /// ("Nobody yet" on a list with three people — Wes, 2026-09-25).
    override var reloadsDataOnAppear: Bool { true }

    private var lists: [InnerCircleNamedList] = []
    private var maxLists: Int = 20
    private let tableView: UITableView = {
        let tableView = UITableView(frame: .zero, style: .grouped)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 84
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        return tableView
    }()
    /// The wash and cards (Wes, 2026-12-08: "all screen views are pretty and
    /// rich"); no big header, the List | Circles switch is on top
    private let chrome = RichListChrome(compactTitle: "Inner Circles", showsHero: false)
    private var changeObserver: NSObjectProtocol?

    private var mode: InnerCirclesViewMode = InnerCirclesViewPreference.cached ?? .standard
    /// Set once the person switches here, so a late answer from the account
    /// doesn't flip the view back under them
    private var modeChangedHere = false
    private lazy var modeControl: UISegmentedControl = {
        let control = UISegmentedControl(items: InnerCirclesViewMode.allCases.map(\.title))
        control.translatesAutoresizingMaskIntoConstraints = false
        control.accessibilityLabel = "Show inner circles as"
        control.addTarget(self, action: #selector(modeChanged), for: .valueChanged)
        return control
    }()
    /// Frosted strip behind the switch in Circles, so faces scrolling up
    /// don't pass straight under it
    private let switchBar: UIVisualEffectView = {
        let bar = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterial))
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.isHidden = true
        return bar
    }()
    private lazy var circlesVC = InnerCirclesVisualViewController()
    private let circlesContainer: UIView = {
        let view = UIView()
        view.translatesAutoresizingMaskIntoConstraints = false
        view.isHidden = true
        return view
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Inner Circles"
        view.backgroundColor = Constants.Colors.background

        tableView.dataSource = self
        tableView.delegate = self
        tableView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(modeControl)
        view.addSubview(tableView)
        view.addSubview(circlesContainer)
        NSLayoutConstraint.activate([
            modeControl.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            modeControl.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            modeControl.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            modeControl.heightAnchor.constraint(equalToConstant: 34),

            tableView.topAnchor.constraint(equalTo: modeControl.bottomAnchor, constant: 8),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            // Full height: the rings' backdrop runs under the switch, and the
            // child's safe area is pushed down below it (viewDidLayoutSubviews)
            circlesContainer.topAnchor.constraint(equalTo: view.topAnchor),
            circlesContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            circlesContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            circlesContainer.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        view.addSubview(switchBar)
        NSLayoutConstraint.activate([
            switchBar.topAnchor.constraint(equalTo: view.topAnchor),
            switchBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            switchBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            switchBar.bottomAnchor.constraint(equalTo: modeControl.bottomAnchor, constant: 8)
        ])
        view.bringSubviewToFront(modeControl)
        chrome.install(in: self, tableView: tableView)
        show(mode)
        InnerCirclesViewPreference.fetchAccount { [weak self] account in
            guard let self else { return }
            let resolved = InnerCirclesViewMode.resolved(account: account, phone: self.mode, changedHere: self.modeChangedHere)
            guard resolved != self.mode else { return }
            self.show(resolved)
            InnerCirclesViewPreference.cache(resolved)
        }
        // Every write anywhere (the member editor, a picker's Edit list)
        // lands in the manager; mirror it here at once, no round-trip.
        changeObserver = NotificationCenter.default.addObserver(forName: .innerCircleDidChange, object: nil, queue: .main) { [weak self] _ in
            guard let self, InnerCircleManager.shared.hasLoaded else { return }
            self.apply(InnerCircleManager.shared.list)
        }
    }

    deinit {
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    // MARK: - List | Circles

    @objc private func modeChanged() {
        let chosen = InnerCirclesViewMode.allCases[modeControl.selectedSegmentIndex]
        modeChangedHere = true
        show(chosen)
        InnerCirclesViewPreference.save(chosen)
    }

    private func show(_ newMode: InnerCirclesViewMode) {
        mode = newMode
        modeControl.selectedSegmentIndex = InnerCirclesViewMode.allCases.firstIndex(of: newMode) ?? 0
        let showsCircles = newMode == .circles
        if showsCircles && circlesVC.parent == nil {
            addChild(circlesVC)
            circlesVC.view.translatesAutoresizingMaskIntoConstraints = false
            circlesContainer.addSubview(circlesVC.view)
            NSLayoutConstraint.activate([
                circlesVC.view.topAnchor.constraint(equalTo: circlesContainer.topAnchor),
                circlesVC.view.leadingAnchor.constraint(equalTo: circlesContainer.leadingAnchor),
                circlesVC.view.trailingAnchor.constraint(equalTo: circlesContainer.trailingAnchor),
                circlesVC.view.bottomAnchor.constraint(equalTo: circlesContainer.bottomAnchor)
            ])
            circlesVC.didMove(toParent: self)
        }
        circlesContainer.isHidden = !showsCircles
        switchBar.isHidden = !showsCircles
        tableView.isHidden = showsCircles
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The rings scroll from just under the switch
        let below = modeControl.frame.maxY + 8 - view.safeAreaInsets.top
        if circlesVC.parent != nil, modeControl.frame.maxY > 0, abs(circlesVC.additionalSafeAreaInsets.top - below) > 0.5 {
            circlesVC.additionalSafeAreaInsets.top = below
        }
    }

    override func loadData(completion: (() -> Void)? = nil) {
        InnerCircleService.shared.getLists { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch result {
                case .success(let list):
                    self.apply(list)
                case .failure(let error):
                    self.showError(error)
                }
                completion?()
            }
        }
    }

    private func apply(_ list: InnerCircleList) {
        lists = list.lists ?? []
        maxLists = list.maxLists ?? maxLists
        tableView.reloadData()
    }

    // MARK: - Making and unmaking lists
    //
    // The prompts, warnings and writes live in InnerCircleEditing, shared
    // with the rings on My Network → My People → Inner Circles.

    private func newListTapped() {
        InnerCircleEditing.promptNewList(existingCount: lists.count, maxLists: maxLists, from: self) { [weak self] list, created in
            guard let self else { return }
            self.apply(list)
            // Straight into choosing who is on it: an empty list is the
            // same as Private, and nobody means to make one of those.
            self.navigationController?.pushViewController(InnerCircleListViewController(list: created, isNew: true), animated: true)
        }
    }

    private func renameTapped(_ list: InnerCircleNamedList) {
        InnerCircleEditing.promptRename(listId: list.id, currentName: list.name, from: self) { [weak self] list in
            self?.apply(list)
        }
    }

    private func confirmDelete(_ list: InnerCircleNamedList) {
        InnerCircleEditing.confirmDelete(list, from: self) { [weak self] list in
            self?.apply(list)
        }
    }
}

extension InnerCircleListsViewController: UITableViewDataSource, UITableViewDelegate {
    // 0: what a list is for. 1: the lists. 2: new list.
    func numberOfSections(in tableView: UITableView) -> Int { 3 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch section {
        case 0: return 0
        case 1: return lists.count
        default: return 1
        }
    }

    /// "3 LISTS · 12 PEOPLE" over the lists
    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard section == 1, !lists.isEmpty else { return nil }
        let people = Set(lists.flatMap(\.userIds)).count
        let title = PeopleListCopy.listsSummary(lists: lists.count, people: people) ?? "Your lists"
        return RichSectionHeader(title: title, symbol: "person.3.fill")
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        section == 1 && !lists.isEmpty ? RichSectionHeader.height : 4
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        switch section {
        case 0:
            return "A list is a set of people you can share with by name. Pick one wherever you choose who can see something, and change who is on it at any time — it applies everywhere, straight away, to things they can already see."
        case 1:
            return lists.isEmpty ? nil : "Tap a list to change who is on it or rename it. Swipe left to rename or delete."
        default:
            return nil
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        if indexPath.section == 2 {
            var card = RichRowCard(title: "New list")
            card.leading = .symbol("plus", RichStyle.Tint.blue)
            card.trailing = .none
            cell.configure(card)
            return cell
        }
        // Each list a card in its own steady color, with who is on it
        let list = lists[indexPath.row]
        let tint = RichStyle.Tint.forKey(list.name)
        let count = list.userIds.count
        var card = RichRowCard(title: list.name)
        card.leading = .symbol("person.2.fill", tint)
        card.subtitle = InnerCircleEditing.summary(memberCount: count)
        if count == 0 {
            card.badge = ("EMPTY", RichStyle.Tint.red)
        } else {
            card.chips = PeopleListCopy.memberChips(list.users.map(\.displayName)).map { RichChip($0, tint: tint) }
        }
        card.trailing = .chevron
        cell.configure(card)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        if indexPath.section == 2 {
            newListTapped()
        } else {
            navigationController?.pushViewController(InnerCircleListViewController(list: lists[indexPath.row]), animated: true)
        }
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath)
        -> UISwipeActionsConfiguration? {
        guard indexPath.section == 1 else { return nil }
        let list = lists[indexPath.row]
        let delete = UIContextualAction(style: .destructive, title: "Delete") { [weak self] _, _, done in
            self?.confirmDelete(list)
            done(true)
        }
        let rename = UIContextualAction(style: .normal, title: "Rename") { [weak self] _, _, done in
            self?.renameTapped(list)
            done(true)
        }
        rename.backgroundColor = Constants.Colors.primary
        return UISwipeActionsConfiguration(actions: [delete, rename])
    }
}
