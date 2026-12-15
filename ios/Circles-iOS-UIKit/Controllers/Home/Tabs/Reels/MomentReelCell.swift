import UIKit
import AVFoundation

/// A friend's Moment in Reels for You: their video (or photo) full-bleed,
/// who posted it and where, the same buttons as a YouTube clip.
final class MomentReelCell: UICollectionViewCell {
    static let reuseId = "MomentReelCell"

    let rail = ReelRailView()
    let placeChip = ReelPlaceChip()
    private let imageView = UIImageView()
    private let playerLayer = AVPlayerLayer()
    private let avatar = UIImageView()
    private let nameLabel = UILabel()
    private let captionLabel = UILabel()
    private let shade = CAGradientLayer()
    private var endObserver: NSObjectProtocol?
    private var timeObserver: Any?
    private(set) var player: AVPlayer?
    private(set) var item: ReelItem?
    var onPlaying: (() -> Void)?
    var onEnded: (() -> Void)?
    var onProgress: ((Double, Double) -> Void)?

    var isPhoto: Bool { item?.moment?.contentType == "photo" || item?.moment?.videoUrl == nil }

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = .black
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(imageView)
        playerLayer.videoGravity = .resizeAspectFill
        contentView.layer.addSublayer(playerLayer)
        shade.colors = [UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.65).cgColor]
        contentView.layer.addSublayer(shade)

        avatar.layer.cornerRadius = 14
        avatar.clipsToBounds = true
        avatar.backgroundColor = .darkGray
        avatar.contentMode = .scaleAspectFill
        nameLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        nameLabel.textColor = .white
        captionLabel.font = .systemFont(ofSize: 13)
        captionLabel.textColor = UIColor.white.withAlphaComponent(0.85)
        captionLabel.numberOfLines = 2
        let who = UIStackView(arrangedSubviews: [avatar, nameLabel])
        who.spacing = 8
        who.alignment = .center
        let text = UIStackView(arrangedSubviews: [placeChip, who, captionLabel])
        text.axis = .vertical
        text.alignment = .leading
        text.spacing = 5
        text.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(text)
        contentView.addSubview(rail)

        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: contentView.topAnchor),
            imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            avatar.widthAnchor.constraint(equalToConstant: 28),
            avatar.heightAnchor.constraint(equalToConstant: 28),
            text.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            text.trailingAnchor.constraint(equalTo: rail.leadingAnchor, constant: -10),
            text.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18),
            rail.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -10),
            rail.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        playerLayer.frame = contentView.bounds
        let h = contentView.bounds.height
        shade.frame = CGRect(x: 0, y: h * 0.55, width: contentView.bounds.width, height: h * 0.45)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        tearDownPlayer()
        rail.onAction = nil
        placeChip.onTap = nil
        onPlaying = nil
        onEnded = nil
        onProgress = nil
        imageView.image = nil
        avatar.image = nil
        rail.setLiked(false)
    }

    func configure(_ item: ReelItem, muted: Bool) {
        guard let moment = item.moment else { return }
        self.item = item
        nameLabel.text = moment.user?.displayName ?? "A friend"
        captionLabel.text = moment.title.isEmpty ? moment.description : moment.title
        captionLabel.isHidden = (captionLabel.text ?? "").isEmpty
        placeChip.show(placeName: moment.placeName, detail: "Open place")
        rail.setLiked(moment.likedByCurrentUser == true)
        rail.setMuted(muted)
        if let picture = moment.user?.profilePicture {
            ImageService.shared.loadImage(from: picture) { [weak self] image in
                DispatchQueue.main.async { if self?.item?.key == item.key { self?.avatar.image = image } }
            }
        }
        let still = isPhoto ? (moment.videoUrl ?? moment.thumbnailUrl) : (moment.thumbnailUrl ?? moment.previewUrl)
        if let still {
            ImageService.shared.loadImage(from: still) { [weak self] image in
                DispatchQueue.main.async { if self?.item?.key == item.key { self?.imageView.image = image } }
            }
        }
        accessibilityLabel = "\(nameLabel.text ?? "A friend")'s moment at \(moment.placeName)"
    }

    // MARK: - Playback (videos; a photo just shows)

    func play(muted: Bool) {
        guard !isPhoto, let moment = item?.moment, let urlString = moment.videoUrl, let url = URL(string: urlString) else {
            onPlaying?()
            return
        }
        if player == nil {
            // Buffered ahead when the plan saw it coming (MomentPreloader)
            let player = MomentPreloader.shared.take(urlString) ?? AVPlayer(url: url)
            player.actionAtItemEnd = .none
            playerLayer.player = player
            self.player = player
            endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: player.currentItem, queue: .main) { [weak self] _ in
                self?.onEnded?()
                self?.player?.seek(to: .zero)
                self?.player?.play()
            }
            timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] time in
                guard let item = self?.player?.currentItem else { return }
                let duration = item.duration.seconds
                self?.onProgress?(time.seconds, duration.isFinite ? duration : 0)
            }
        }
        player?.isMuted = muted
        player?.play()
        onPlaying?()
    }

    func pause() { player?.pause() }

    func setMuted(_ muted: Bool) {
        player?.isMuted = muted
        rail.setMuted(muted)
    }

    private func tearDownPlayer() {
        player?.pause()
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        timeObserver = nil
        endObserver = nil
        playerLayer.player = nil
        player = nil
    }

    deinit { tearDownPlayer() }
}
