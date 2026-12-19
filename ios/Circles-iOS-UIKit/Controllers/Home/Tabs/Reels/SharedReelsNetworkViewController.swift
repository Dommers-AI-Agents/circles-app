import UIKit

/// Shared by your network (Wes, 2026-12-19: "for a user to click to see all
/// reels shared by their network that week"). The reels people you follow and
/// are connected to (and you) shared from Instagram, TikTok and YouTube, newest first,
/// each with who shared it and their note. Tapping one plays them all in
/// Reels for You, starting there. The weekly email's "Watch them all" opens
/// this screen (/app/reels/shared).
final class SharedReelsNetworkViewController: BaseViewController, UITableViewDataSource, UITableViewDelegate {

    /// A reel was tapped: the reels play the list from it
    var onOpen: (([SharedReel], Int) -> Void)?
    /// Closed with Done
    var onClosed: (() -> Void)?

    private var items: [SharedReel] = []
    private var days = 7

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        "No reels from your network this week.\nSaw a good one on Instagram or TikTok? Tap Share, then FavCircles, and the people who follow you see it here."
    }

    private lazy var rangeControl: UISegmentedControl = {
        let control = UISegmentedControl(items: ["This week", "Last 30 days"])
        control.selectedSegmentIndex = 0
        control.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.days = control.selectedSegmentIndex == 0 ? 7 : 30
            self.loadData()
        }, for: .valueChanged)
        control.translatesAutoresizingMaskIntoConstraints = false
        return control
    }()

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.register(SharedReelRowCell.self, forCellReuseIdentifier: SharedReelRowCell.reuseId)
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 140
        table.separatorStyle = .none
        table.backgroundColor = .clear
        table.translatesAutoresizingMaskIntoConstraints = false
        return table
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Shared by your network"
        view.backgroundColor = Constants.Colors.background
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(doneTapped))
        tableView.dataSource = self
        tableView.delegate = self
        tableView.refreshControl = refreshControl
        view.addSubview(rangeControl)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            rangeControl.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            rangeControl.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            rangeControl.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            tableView.topAnchor.constraint(equalTo: rangeControl.bottomAnchor, constant: 8),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        AnalyticsService.shared.logEvent("reels_shared_list_opened", parameters: [:])
    }

    override func loadData(completion: (() -> Void)? = nil) {
        ReelsService.shared.fetchNetworkShared(days: days) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let page):
                    self.items = page.items
                    self.tableView.reloadData()
                    if self.items.isEmpty { self.showEmptyState() } else { self.hideEmptyState() }
                case .failure(let error):
                    if self.items.isEmpty { self.showEmptyState(message: FriendlyError.message(for: error)) }
                }
                completion?()
            }
        }
    }

    @objc private func doneTapped() {
        let closed = onClosed
        dismiss(animated: true) { closed?() }
    }

    // MARK: - Table

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { items.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: SharedReelRowCell.reuseId, for: indexPath) as! SharedReelRowCell
        cell.configure(items[indexPath.row])
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let list = items
        let index = indexPath.row
        let open = onOpen
        dismiss(animated: true) { open?(list, index) }
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard items.indices.contains(indexPath.row) else { return nil }
        let reel = items[indexPath.row]
        let remove: (String) -> Void = { [weak self] _ in
            guard let self, let row = self.items.firstIndex(of: reel) else { return }
            self.items.remove(at: row)
            tableView.deleteRows(at: [IndexPath(row: row, section: 0)], with: .automatic)
            if self.items.isEmpty { self.showEmptyState() }
        }
        if reel.mine == true {
            // Others may have shared it too: the list reloads rather than dropping it
            let take = UIContextualAction(style: .destructive, title: "Remove my share") { [weak self] _, _, done in
                ReelsService.shared.removeShare(key: reel.key) { _ in DispatchQueue.main.async { self?.loadData() } }
                done(true)
            }
            return UISwipeActionsConfiguration(actions: [take])
        }
        let hide = UIContextualAction(style: .normal, title: "Hide") { _, _, done in
            ReelsService.shared.hideShared(key: reel.key)
            remove(reel.key)
            done(true)
        }
        hide.image = UIImage(systemName: "eye.slash")
        return UISwipeActionsConfiguration(actions: [hide])
    }
}

/// One shared reel: its cover on the left; who shared it, their note, and
/// where it's from on the right, as a card.
private final class SharedReelRowCell: UITableViewCell {
    static let reuseId = "SharedReelRowCell"

    private let card = UIView()
    private let thumb = UIImageView()
    private let badge = UIImageView()
    private let avatar = UIImageView()
    private let sharedByLabel = UILabel()
    private let noteLabel = UILabel()
    private let titleLabel = UILabel()
    private let sourceLabel = UILabel()
    private var key: String?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        selectionStyle = .none
        card.backgroundColor = Constants.Colors.secondaryBackground
        card.layer.cornerRadius = 14
        card.layer.cornerCurve = .continuous
        card.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(card)

        thumb.contentMode = .scaleAspectFill
        thumb.clipsToBounds = true
        thumb.layer.cornerRadius = 10
        thumb.backgroundColor = .black
        thumb.translatesAutoresizingMaskIntoConstraints = false
        badge.tintColor = .white
        badge.contentMode = .scaleAspectFit
        badge.translatesAutoresizingMaskIntoConstraints = false
        thumb.addSubview(badge)

        avatar.layer.cornerRadius = 11
        avatar.clipsToBounds = true
        avatar.backgroundColor = .systemGray4
        avatar.contentMode = .scaleAspectFill
        avatar.translatesAutoresizingMaskIntoConstraints = false
        sharedByLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        sharedByLabel.numberOfLines = 2
        let who = UIStackView(arrangedSubviews: [avatar, sharedByLabel])
        who.spacing = 6
        who.alignment = .center
        noteLabel.font = .italicSystemFont(ofSize: 14)
        noteLabel.numberOfLines = 3
        titleLabel.font = .systemFont(ofSize: 13)
        titleLabel.textColor = .secondaryLabel
        titleLabel.numberOfLines = 2
        sourceLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        sourceLabel.textColor = Constants.Colors.primary
        let text = UIStackView(arrangedSubviews: [who, noteLabel, titleLabel, sourceLabel])
        text.axis = .vertical
        text.alignment = .leading
        text.spacing = 4
        text.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(thumb)
        card.addSubview(text)

        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
            card.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
            card.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
            card.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),
            thumb.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            thumb.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
            thumb.bottomAnchor.constraint(lessThanOrEqualTo: card.bottomAnchor, constant: -10),
            thumb.widthAnchor.constraint(equalToConstant: 84),
            thumb.heightAnchor.constraint(equalToConstant: 112),
            badge.centerXAnchor.constraint(equalTo: thumb.centerXAnchor),
            badge.centerYAnchor.constraint(equalTo: thumb.centerYAnchor),
            badge.widthAnchor.constraint(equalToConstant: 22),
            badge.heightAnchor.constraint(equalToConstant: 22),
            avatar.widthAnchor.constraint(equalToConstant: 22),
            avatar.heightAnchor.constraint(equalToConstant: 22),
            text.leadingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: 12),
            text.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),
            text.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            text.bottomAnchor.constraint(lessThanOrEqualTo: card.bottomAnchor, constant: -12)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func prepareForReuse() {
        super.prepareForReuse()
        thumb.image = nil
        avatar.image = nil
        key = nil
    }

    func configure(_ reel: SharedReel) {
        key = reel.key
        sharedByLabel.text = reel.mine == true && reel.sharers.count == 1 ? "You shared" : "\(reel.sharedByText) shared"
        if let note = reel.note, !note.isEmpty {
            noteLabel.text = "“\(note)”"
            noteLabel.isHidden = false
        } else {
            noteLabel.isHidden = true
        }
        titleLabel.text = reel.title
        titleLabel.isHidden = (reel.title ?? "").isEmpty
        sourceLabel.text = [reel.platformName, reel.author].compactMap { $0 }.joined(separator: " · ")
        badge.image = UIImage(systemName: reel.playsHere == false ? "arrow.up.forward.app.fill" : "play.fill")
        let key = reel.key
        if let url = reel.coverUrl {
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async { if self?.key == key { self?.thumb.image = image } }
            }
        }
        if let picture = reel.sharers.first?.profilePicture {
            ImageService.shared.loadImage(from: picture) { [weak self] image in
                DispatchQueue.main.async { if self?.key == key { self?.avatar.image = image } }
            }
        }
        accessibilityLabel = "\(sharedByLabel.text ?? ""). \(reel.note ?? ""). \(reel.title ?? ""). From \(reel.platformName)"
    }
}
