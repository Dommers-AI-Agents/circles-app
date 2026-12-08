import UIKit

/// The ⓘ in a one-on-one chat (2026-10-30; it was an empty stub): the other
/// person (tap for their profile), muting the chat's notifications, and the
/// places, circles and locations shared in it, newest first. Their face and
/// name head the page over the wash, and every row is a card (Wes,
/// 2026-12-08: "all screen views are pretty and rich").
final class ConversationInfoViewController: BaseViewController {

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let conversation: Conversation
    private let shared: [MessageShareCard]
    private var notificationsOn: Bool
    /// Open a share card (the chat does it, so it pushes on the chat's stack)
    var onOpenShare: ((MessageShareCard) -> Void)?
    var onOpenProfile: ((String) -> Void)?
    /// The new setting, after the server took it
    var onNotificationsChanged: ((Bool) -> Void)?

    private enum Section: Int, CaseIterable { case person, notifications, shared }

    private let tableView = UITableView(frame: .zero, style: .grouped)
    private let chrome = RichListChrome(compactTitle: "Chat Info")

    init(conversation: Conversation, shared: [MessageShareCard]) {
        self.conversation = conversation
        self.shared = shared
        self.notificationsOn = conversation.notificationsEnabled
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Chat Info"
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.dataSource = self
        tableView.delegate = self
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 76
        tableView.contentInset.bottom = 24
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: conversation.displayName,
                              subtitle: PeopleListCopy.metaLine(city: otherPerson?.location, placesCount: otherPerson?.placesCount),
                              faces: [conversation.displayAvatar])
        chrome.heroDidChange()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    private var otherPerson: User? { conversation.participantDetails?.first }

    private var savingNotifications = false

    private func notificationsSwitched(_ enabled: Bool) {
        let row = IndexPath(row: 0, section: Section.notifications.rawValue)
        // One change at a time; a flick mid-save snaps back to what's saved
        guard !savingNotifications else {
            tableView.reloadRows(at: [row], with: .none)
            return
        }
        savingNotifications = true
        MessagingManager.shared.toggleNotifications(for: conversation.id, enabled: enabled) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.savingNotifications = false
                switch result {
                case .success:
                    self.notificationsOn = enabled
                    self.onNotificationsChanged?(enabled)
                case .failure(let error):
                    self.showError(error)
                }
                // The switch shows what the server has
                self.tableView.reloadRows(at: [row], with: .none)
            }
        }
    }
}

extension ConversationInfoViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { Section.allCases.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch Section(rawValue: section)! {
        case .person, .notifications: return 1
        case .shared: return max(shared.count, 1)
        }
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard Section(rawValue: section) == .shared else { return nil }
        return RichSectionHeader(title: "Shared in this chat", symbol: "square.and.arrow.up.fill", tint: RichStyle.Tint.teal)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        Section(rawValue: section) == .shared ? RichSectionHeader.height : 4
    }

    func tableView(_ tableView: UITableView, heightForFooterInSection section: Int) -> CGFloat { 4 }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        cell.selectionStyle = .default
        var card: RichRowCard
        switch Section(rawValue: indexPath.section)! {
        case .person:
            card = RichRowCard(title: otherPerson == nil ? conversation.displayName : "View profile")
            card.leading = .image(url: conversation.displayAvatar, placeholder: "person.fill",
                                  tint: RichStyle.Tint.blue, round: true)
            card.subtitle = otherPerson == nil ? nil : conversation.displayName
            card.trailing = otherPerson == nil ? .none : .chevron
        case .notifications:
            card = RichRowCard(title: "Notifications")
            card.leading = .symbol(notificationsOn ? "bell.fill" : "bell.slash.fill", RichStyle.Tint.orange)
            card.subtitle = notificationsOn ? nil : "Muted"
            card.trailing = .toggle(notificationsOn)
            cell.onToggle = { [weak self] on in self?.notificationsSwitched(on) }
            cell.selectionStyle = .none
        case .shared:
            guard indexPath.row < shared.count else {
                card = RichRowCard(title: "Places, circles and locations you share here show up in this list.")
                card.leading = .symbol("tray.fill", RichStyle.Tint.gray)
                card.trailing = .none
                card.muted = true
                cell.selectionStyle = .none
                break
            }
            let item = shared[indexPath.row]
            card = RichRowCard(title: item.title)
            card.subtitle = item.subtitle
            card.leading = .image(url: item.imageURL, placeholder: Self.symbol(for: item.target),
                                  tint: Self.tint(for: item.target), round: false)
            card.trailing = .chevron
        }
        cell.configure(card)
        return cell
    }

    /// A tile for what was shared when it has no photo
    private static func symbol(for target: MessageShareCard.Target) -> String {
        switch target {
        case .place: return "mappin.circle.fill"
        case .circle: return "circle.circle.fill"
        case .location: return "location.fill"
        }
    }

    private static func tint(for target: MessageShareCard.Target) -> UIColor {
        switch target {
        case .place: return RichStyle.Tint.orange
        case .circle: return RichStyle.Tint.blue
        case .location: return RichStyle.Tint.teal
        }
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch Section(rawValue: indexPath.section)! {
        case .person:
            if let id = otherPerson?.id { onOpenProfile?(id) }
        case .notifications:
            break
        case .shared:
            guard indexPath.row < shared.count else { return }
            onOpenShare?(shared[indexPath.row])
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}
