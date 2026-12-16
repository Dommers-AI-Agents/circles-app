import UIKit

/// Liked reels (Wes, 2026-12-15: hearts are FavCircles hearts, so the clips
/// you hearted wait here). Each row is the clip's picture, title, channel and
/// its place; tapping one plays it first in Reels for You. Swipe to un-heart.
final class LikedReelsViewController: BaseViewController, UITableViewDataSource, UITableViewDelegate {

    /// A clip was tapped: the reels play it first
    var onOpen: ((ReelItem) -> Void)?
    /// A heart was taken back here (the reels un-heart it too)
    var onUnliked: ((ReelItem) -> Void)?
    /// Closed with Done (the reels carry on)
    var onClosed: (() -> Void)?

    private var items: [ReelItem] = []
    private var before: String?
    private var isLoadingMore = false

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        "Heart a reel and it waits here.\nTap ♡ on any clip in Reels for You to keep it."
    }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.register(LikedReelCell.self, forCellReuseIdentifier: LikedReelCell.reuseId)
        table.rowHeight = 112
        table.separatorStyle = .none
        table.backgroundColor = .clear
        table.translatesAutoresizingMaskIntoConstraints = false
        return table
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Liked reels"
        view.backgroundColor = Constants.Colors.background
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(doneTapped))
        tableView.dataSource = self
        tableView.delegate = self
        tableView.refreshControl = refreshControl
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
    }

    override func loadData(completion: (() -> Void)? = nil) {
        ReelsService.shared.fetchLiked(before: nil) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let page):
                    self.items = page.items
                    self.before = page.before
                    self.tableView.reloadData()
                    if self.items.isEmpty { self.showEmptyState() } else { self.hideEmptyState() }
                case .failure(let error):
                    if self.items.isEmpty { self.showEmptyState(message: FriendlyError.message(for: error)) }
                }
                completion?()
            }
        }
    }

    private func loadMore() {
        guard let before, !isLoadingMore else { return }
        isLoadingMore = true
        ReelsService.shared.fetchLiked(before: before) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.isLoadingMore = false
                guard case .success(let page) = result else { return }
                let fresh = page.items.filter { !self.items.contains($0) }
                self.before = page.before
                guard !fresh.isEmpty else { return }
                let start = self.items.count
                self.items.append(contentsOf: fresh)
                self.tableView.insertRows(at: (start..<self.items.count).map { IndexPath(row: $0, section: 0) }, with: .automatic)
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
        let cell = tableView.dequeueReusableCell(withIdentifier: LikedReelCell.reuseId, for: indexPath) as! LikedReelCell
        cell.configure(items[indexPath.row])
        return cell
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        if indexPath.row >= items.count - 4 { loadMore() }
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let item = items[indexPath.row]
        let open = onOpen
        dismiss(animated: true) { open?(item) }
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        let unlike = UIContextualAction(style: .destructive, title: "Unlike") { [weak self] _, _, done in
            guard let self, self.items.indices.contains(indexPath.row) else { return done(false) }
            let item = self.items.remove(at: indexPath.row)
            tableView.deleteRows(at: [indexPath], with: .automatic)
            if let videoId = item.videoId { ReelsService.shared.setLiked(videoId: videoId, liked: false) }
            self.onUnliked?(item)
            if self.items.isEmpty { self.showEmptyState() }
            done(true)
        }
        unlike.image = UIImage(systemName: "heart.slash")
        return UISwipeActionsConfiguration(actions: [unlike])
    }
}

/// One liked clip: its picture on the left, title, channel and place.
private final class LikedReelCell: UITableViewCell {
    static let reuseId = "LikedReelCell"

    private let card = UIView()
    private let thumb = UIImageView()
    private let playBadge = UIImageView(image: UIImage(systemName: "play.fill"))
    private let titleLabel = UILabel()
    private let channelLabel = UILabel()
    private let placeLabel = UILabel()
    private var videoId: String?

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
        playBadge.tintColor = .white
        playBadge.contentMode = .scaleAspectFit
        playBadge.translatesAutoresizingMaskIntoConstraints = false
        thumb.addSubview(playBadge)

        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        titleLabel.numberOfLines = 2
        channelLabel.font = .systemFont(ofSize: 13)
        channelLabel.textColor = .secondaryLabel
        placeLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        placeLabel.textColor = Constants.Colors.primary
        let text = UIStackView(arrangedSubviews: [titleLabel, channelLabel, placeLabel])
        text.axis = .vertical
        text.spacing = 3
        text.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(thumb)
        card.addSubview(text)

        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
            card.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
            card.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
            card.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),
            thumb.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            thumb.centerYAnchor.constraint(equalTo: card.centerYAnchor),
            thumb.heightAnchor.constraint(equalTo: card.heightAnchor, constant: -20),
            thumb.widthAnchor.constraint(equalTo: thumb.heightAnchor, multiplier: 0.75),
            playBadge.centerXAnchor.constraint(equalTo: thumb.centerXAnchor),
            playBadge.centerYAnchor.constraint(equalTo: thumb.centerYAnchor),
            playBadge.widthAnchor.constraint(equalToConstant: 18),
            playBadge.heightAnchor.constraint(equalToConstant: 18),
            text.leadingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: 12),
            text.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),
            text.centerYAnchor.constraint(equalTo: card.centerYAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func prepareForReuse() {
        super.prepareForReuse()
        thumb.image = nil
        videoId = nil
    }

    func configure(_ item: ReelItem) {
        titleLabel.text = ReelShareLink.title(for: item.title)
        channelLabel.text = "\(item.channel ?? "YouTube") · on YouTube"
        placeLabel.text = item.place.map { "📍 \($0.name)" }
        placeLabel.isHidden = item.place == nil
        accessibilityLabel = "\(titleLabel.text ?? ""), \(channelLabel.text ?? "")\(item.place.map { ", at \($0.name)" } ?? "")"
        guard let id = item.videoId else { return }
        videoId = id
        ImageService.shared.loadImage(from: "https://img.youtube.com/vi/\(id)/hqdefault.jpg") { [weak self] image in
            DispatchQueue.main.async { if self?.videoId == id { self?.thumb.image = image } }
        }
    }
}
