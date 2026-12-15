import UIKit

/// One YouTube Short in Reels for You: YouTube's player full-bleed, its
/// thumbnail on top until the clip is really playing (no black flash), the
/// title and channel at the bottom. Nothing sits over the player except
/// those gutters (YouTube's terms: no overlays on the video itself).
final class YouTubeReelCell: UICollectionViewCell {
    static let reuseId = "YouTubeReelCell"

    let player = YouTubeShortPlayerView()
    private let thumbnail = UIImageView()
    private let titleLabel = UILabel()
    private let channelLabel = UILabel()
    private let unavailableLabel = UILabel()
    private let shade = CAGradientLayer()
    private(set) var videoId: String?
    /// The watched clip reported a state (the screen tracks the current one)
    var onStateChange: ((YouTubeShortPlayerView.State) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = .black
        player.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(player)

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
        let text = UIStackView(arrangedSubviews: [titleLabel, channelLabel])
        text.axis = .vertical
        text.spacing = 3
        text.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(text)

        unavailableLabel.text = "This clip is unavailable"
        unavailableLabel.textColor = .white
        unavailableLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        unavailableLabel.isHidden = true
        unavailableLabel.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(unavailableLabel)

        NSLayoutConstraint.activate([
            player.topAnchor.constraint(equalTo: contentView.topAnchor),
            player.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            player.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            player.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            thumbnail.topAnchor.constraint(equalTo: contentView.topAnchor),
            thumbnail.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            thumbnail.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            thumbnail.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            text.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            text.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -70),
            text.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18),
            unavailableLabel.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            unavailableLabel.centerYAnchor.constraint(equalTo: contentView.centerYAnchor)
        ])

        player.onStateChange = { [weak self] state in
            guard let self else { return }
            if state == .playing {
                UIView.animate(withDuration: 0.15) { self.thumbnail.alpha = 0 }
            }
            if case .failed = state {
                self.unavailableLabel.isHidden = false
                self.thumbnail.alpha = 0.35
            }
            self.onStateChange?(state)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let h = contentView.bounds.height
        shade.frame = CGRect(x: 0, y: h * 0.6, width: contentView.bounds.width, height: h * 0.4)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        player.pause()
        onStateChange = nil
        thumbnail.alpha = 1
        unavailableLabel.isHidden = true
    }

    func configure(videoId: String, title: String, channel: String) {
        self.videoId = videoId
        titleLabel.text = title
        channelLabel.text = "\(channel) · on YouTube"
        thumbnail.alpha = 1
        thumbnail.image = nil
        let thumb = "https://img.youtube.com/vi/\(videoId)/hqdefault.jpg"
        ImageService.shared.loadImage(from: thumb) { [weak self] image in
            DispatchQueue.main.async {
                guard self?.videoId == videoId else { return }
                self?.thumbnail.image = image
            }
        }
        player.cue(videoId: videoId)
        accessibilityLabel = "\(title), by \(channel), on YouTube"
    }
}
