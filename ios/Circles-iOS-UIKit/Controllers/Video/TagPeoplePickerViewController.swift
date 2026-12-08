import UIKit

/// Multi-select "Tag people" picker for a Moment upload — accepted
/// connections only (the backend re-validates; tagging is consent-scoped to
/// people who already accepted you). Returns denormalized TaggedMomentUser
/// values so the caller can show names immediately. Each person is a card
/// with a check (Wes, 2026-12-08: "all screen views are pretty and rich").
class TagPeoplePickerViewController: BaseViewController {

    static let maxTags = 10

    var initialSelection: [TaggedMomentUser] = []
    var onDone: (([TaggedMomentUser]) -> Void)?

    /// How many may be chosen, and what to say when they try one too many.
    /// Defaults to the moment-tagging cap; the Inner Circle screen reuses this
    /// picker with the server's own limit rather than hardcoding a second one.
    var selectionLimit: Int = TagPeoplePickerViewController.maxTags
    var limitMessage: String?

    /// Narrows the people offered. The moment composer uses it so an Inner
    /// Circle moment can't tag someone who wouldn't be able to open it.
    var eligibleUserIds: Set<String>?

    private var people: [User] = []
    private var selectedIds: Set<String> = []

    override var showsLoadingIndicator: Bool { true }
    /// Overridable so a caller that narrows `eligibleUserIds` can explain why
    /// the list looks empty.
    var emptyStateOverride: String?
    override var emptyStateMessage: String? {
        emptyStateOverride ?? "Connect with people to tag them in your Moments"
    }

    private let tableView: UITableView = {
        let tableView = UITableView(frame: .zero, style: .grouped)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 96
        tableView.sectionHeaderHeight = 4
        tableView.sectionFooterHeight = 4
        tableView.register(RichPersonCardCell.self, forCellReuseIdentifier: RichPersonCardCell.reuseId)
        return tableView
    }()
    /// Named once the caller's title is known (an Inner Circle list names it)
    private var chrome: RichListChrome?

    override func viewDidLoad() {
        super.viewDidLoad()
        // A caller reusing the picker (an Inner Circle list) names it itself
        if title == nil { title = "Tag People" }
        view.backgroundColor = Constants.Colors.background
        selectedIds = Set(initialSelection.map { $0.id })

        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel,
                                                           target: self, action: #selector(cancelTapped))
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Done", style: .done,
                                                            target: self, action: #selector(doneTapped))

        tableView.dataSource = self
        tableView.delegate = self
        tableView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        let chrome = RichListChrome(compactTitle: title, showsHero: false)
        chrome.install(in: self, tableView: tableView)
        self.chrome = chrome
    }

    override func loadData(completion: (() -> Void)? = nil) {
        NetworkManager.shared.fetchConnections { [weak self] connections, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.people = (connections ?? [])
                    .filter { $0.status == .accepted }
                    .compactMap { $0.connectedUser }
                    .filter { person in self.eligibleUserIds.map { $0.contains(person.id) } ?? true }
                    .sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
                self.tableView.reloadData()
                completion?()
            }
        }
    }

    @objc private func cancelTapped() { dismiss(animated: true) }

    @objc private func doneTapped() {
        let chosen = Self.chosen(
            loaded: people.map { TaggedMomentUser(id: $0.id, displayName: $0.displayName, profilePicture: $0.profilePicture) },
            initialSelection: initialSelection,
            selectedIds: selectedIds
        )
        // Closed first: the caller usually saves, and its "Saving…" alert
        // can't be presented while this picker is still on screen.
        let onDone = self.onDone
        dismiss(animated: true) { onDone?(chosen) }
    }

    /// What Done hands back: everyone still checked. People who came in
    /// already selected stay selected until they are unchecked, even if the
    /// connections haven't loaded (or failed to) — Done on a list that never
    /// appeared must not read as "nobody", because an Inner Circle save
    /// replaces the whole list with what comes back.
    static func chosen(loaded: [TaggedMomentUser],
                       initialSelection: [TaggedMomentUser],
                       selectedIds: Set<String>) -> [TaggedMomentUser] {
        let loadedIds = Set(loaded.map { $0.id })
        let kept = initialSelection.filter { selectedIds.contains($0.id) && !loadedIds.contains($0.id) }
        return loaded.filter { selectedIds.contains($0.id) } + kept
    }
}

extension TagPeoplePickerViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { people.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichPersonCardCell.reuseId, for: indexPath) as! RichPersonCardCell
        let person = people[indexPath.row]
        var card = RichPersonCard.picker(for: person)
        card.check = selectedIds.contains(person.id)
        cell.configure(card)
        cell.accessibilityLabel = person.displayName
        cell.accessibilityTraits = selectedIds.contains(person.id) ? [.button, .selected] : .button
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let id = people[indexPath.row].id
        if selectedIds.contains(id) {
            selectedIds.remove(id)
        } else {
            guard selectedIds.count < selectionLimit else {
                showError(limitMessage ?? "You can tag up to \(selectionLimit) people")
                return
            }
            selectedIds.insert(id)
        }
        tableView.reloadRows(at: [indexPath], with: .none)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome?.didScroll(scrollView)
    }
}
