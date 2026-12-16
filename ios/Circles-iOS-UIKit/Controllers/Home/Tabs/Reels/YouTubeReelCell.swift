import UIKit

/// One YouTube Short in Reels for You: YouTube's player full-bleed, its
/// thumbnail on top until the clip is really playing (no black flash), the
/// title, channel and place chip at the bottom, the buttons down the right.
/// Nothing sits over the middle of the video (YouTube's terms: no overlays).
final class YouTubeReelCell: UICollectionViewCell, ReelPlayerHost {
    static let reuseId = "YouTubeReelCell"

    /// Borrowed from the reels' pool (ReelPlayerPool): already holding this
    /// clip cued when the plan saw it coming, so a swipe just plays.
    private(set) var player: YouTubeShortPlayerView?
    /// Where the player goes back when this cell is reused
    weak var pool: ReelPlayerPool?
    let rail = ReelRailView()
    let placeChip = ReelPlaceChip()
    private let thumbnail = UIImageView()
    private let titleLabel = UILabel()
    private let channelLabel = UILabel()
    private let unavailableLabel = UILabel()
    private let shade = CAGradientLayer()
    private(set) var item: ReelItem?
    /// The clip's state reached the screen (it tracks the current one)
    var onStateChange: ((YouTubeShortPlayerView.State) -> Void)?
    var onProgress: ((Double, Double) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = .black

        thumbnail.contentMode = .scaleAspectFill
        thumbnail.clipsToBounds = true
        thumbnail.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(thumbnail)

        shade.colors = [UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.65).cgColor]
        contentView.layer.addSublayer(shade)

        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = .white
        titleLabel.numberOfLines = 2
        channelLabel.font = .systemFont(ofSize: 12)
        channelLabel.textColor = UIColor.white.withAlphaComponent(0.8)
        let text = UIStackView(arrangedSubviews: [placeChip, titleLabel, channelLabel])
        text.axis = .vertical
        text.alignment = .leading
        text.spacing = 4
        text.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(text)
        contentView.addSubview(rail)

        unavailableLabel.text = "This clip is unavailable"
        unavailableLabel.textColor = .white
        unavailableLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        unavailableLabel.isHidden = true
        unavailableLabel.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(unavailableLabel)

        NSLayoutConstraint.activate([
            thumbnail.topAnchor.constraint(equalTo: contentView.topAnchor),
            thumbnail.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            thumbnail.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            thumbnail.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            text.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            text.trailingAnchor.constraint(equalTo: rail.leadingAnchor, constant: -10),
            text.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18),
            placeChip.trailingAnchor.constraint(lessThanOrEqualTo: text.trailingAnchor),
            rail.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -10),
            rail.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18),
            unavailableLabel.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            unavailableLabel.centerYAnchor.constraint(equalTo: contentView.centerYAnchor)
        ])

    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let h = contentView.bounds.height
        shade.frame = CGRect(x: 0, y: h * 0.55, width: contentView.bounds.width, height: h * 0.45)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        returnPlayer()
        onStateChange = nil
        onProgress = nil
        rail.onAction = nil
        placeChip.onTap = nil
        thumbnail.alpha = 1
        unavailableLabel.isHidden = true
        rail.setLiked(false)
    }

    func configure(_ item: ReelItem, muted: Bool) {
        guard let videoId = item.videoId else { return }
        self.item = item
        titleLabel.text = item.title
        channelLabel.text = "\(item.channel ?? "YouTube") · on YouTube"
        placeChip.show(placeName: item.place?.name)
        rail.setMuted(muted)
        thumbnail.alpha = 1
        unavailableLabel.isHidden = true
        thumbnail.image = nil
        ImageService.shared.loadImage(from: "https://img.youtube.com/vi/\(videoId)/hqdefault.jpg") { [weak self] image in
            DispatchQueue.main.async {
                guard self?.item?.videoId == videoId else { return }
                self?.thumbnail.image = image
            }
        }
        accessibilityLabel = "\(item.title ?? "Clip"), by \(item.channel ?? "YouTube"), on YouTube"
    }

    /// The clip's thumbnail (the share card's picture)
    var thumbnailImage: UIImage? { thumbnail.image }

    /// Puts a pooled player (holding this cell's clip) under the thumbnail.
    func attach(_ next: YouTubeShortPlayerView) {
        if player === next, next.superview === contentView { return }
        if let current = player, current !== next { returnPlayer() }
        next.host?.playerWasTaken()
        next.removeFromSuperview()
        next.translatesAutoresizingMaskIntoConstraints = true
        next.frame = contentView.bounds
        next.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        contentView.insertSubview(next, at: 0)
        next.host = self
        player = next
        next.onStateChange = { [weak self] state in self?.playerStateChanged(state) }
        next.onProgress = { [weak self] time, duration in self?.onProgress?(time, duration) }
        thumbnail.alpha = next.state == .playing ? 0 : 1
    }

    /// The pool gave this cell's player to another reel
    func playerWasTaken() {
        player?.onStateChange = nil
        player?.onProgress = nil
        player?.host = nil
        player = nil
        thumbnail.alpha = 1
    }

    private func returnPlayer() {
        guard let player else { return }
        playerWasTaken()
        if let pool { pool.park(player) } else { player.pause(); player.removeFromSuperview() }
    }

    private func playerStateChanged(_ state: YouTubeShortPlayerView.State) {
        if state == .playing {
            // YouTube sometimes reports an error and then plays anyway
            // (Wes, 2026-12-15): playing always wins
            unavailableLabel.isHidden = true
            UIView.animate(withDuration: 0.15) { self.thumbnail.alpha = 0 }
        }
        onStateChange?(state)
    }

    /// Several clips in a row wouldn't play: say so on this one (the reels
    /// skip a single bad clip silently; ReelSkipPolicy).
    func showUnavailable() {
        unavailableLabel.isHidden = false
        thumbnail.alpha = 0.35
    }
}
