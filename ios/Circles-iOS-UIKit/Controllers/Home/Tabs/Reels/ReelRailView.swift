import UIKit

/// The buttons down the right side of a reel (Like, Not for me, Share, More)
/// and the place chip at the bottom (Reels for You, 2026-12-15). They sit
/// in the gutters, never over the middle of the video.
final class ReelRailView: UIStackView {
    enum Action { case like, notForMe, share, more, sound }

    var onAction: ((Action) -> Void)?

    private lazy var likeButton = makeButton("heart", title: "Like", action: .like)
    private lazy var notForMeButton = makeButton("hand.thumbsdown", title: "Not for me", action: .notForMe)
    private lazy var shareButton = makeButton("arrowshape.turn.up.right", title: "Share", action: .share)
    private lazy var soundButton = makeButton("speaker.wave.2", title: "Sound", action: .sound)
    private lazy var moreButton = makeButton("ellipsis", title: "More", action: .more)

    override init(frame: CGRect) {
        super.init(frame: frame)
        axis = .vertical
        spacing = 14
        alignment = .center
        [likeButton, notForMeButton, shareButton, soundButton, moreButton].forEach { addArrangedSubview($0) }
        translatesAutoresizingMaskIntoConstraints = false
    }

    required init(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func setLiked(_ liked: Bool) {
        likeButton.setImage(symbol(liked ? "heart.fill" : "heart"), for: .normal)
        likeButton.tintColor = liked ? .systemPink : .white
        likeButton.accessibilityValue = liked ? "Liked" : nil
    }

    /// A reel whose player has its own sound control (a shared reel's embed)
    func setSoundHidden(_ hidden: Bool) { soundButton.isHidden = hidden }

    /// A shared reel has no FavCircles heart (it's another app's video; the
    /// platform's own like is inside its player)
    func setLikeHidden(_ hidden: Bool) { likeButton.isHidden = hidden }

    /// A shared reel has no "Not for me": Hide is in More (it's a friend's pick)
    func setNotForMeHidden(_ hidden: Bool) { notForMeButton.isHidden = hidden }

    func setMuted(_ muted: Bool) {
        soundButton.setImage(symbol(muted ? "speaker.slash" : "speaker.wave.2"), for: .normal)
        soundButton.accessibilityLabel = muted ? "Turn sound on" : "Turn sound off"
    }

    private func symbol(_ name: String) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold))
    }

    private func makeButton(_ systemName: String, title: String, action: Action) -> UIButton {
        let button = UIButton.iconButton(systemName: systemName, pointSize: 20)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        button.layer.cornerRadius = 21
        button.accessibilityLabel = title
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([button.widthAnchor.constraint(equalToConstant: 42), button.heightAnchor.constraint(equalToConstant: 42)])
        button.addAction(UIAction { [weak self] _ in self?.onAction?(action) }, for: .touchUpInside)
        return button
    }
}

/// "📍 Not Just Coffee · Save to my map" under a reel tied to a place.
final class ReelPlaceChip: UIButton {
    var onTap: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        var config = UIButton.Configuration.filled()
        config.baseBackgroundColor = UIColor.white.withAlphaComponent(0.18)
        config.baseForegroundColor = .white
        config.cornerStyle = .capsule
        config.image = UIImage(systemName: "mappin.circle.fill")
        config.imagePadding = 6
        config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 12)
        configuration = config
        titleLabel?.lineBreakMode = .byTruncatingTail
        translatesAutoresizingMaskIntoConstraints = false
        addAction(UIAction { [weak self] _ in self?.onTap?() }, for: .touchUpInside)
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(placeName: String?, detail: String = "Save to my map") {
        guard let placeName, !placeName.isEmpty else { isHidden = true; return }
        var config = configuration
        var title = AttributedString("\(placeName) · \(detail)")
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        config?.attributedTitle = title
        configuration = config
        accessibilityLabel = "\(placeName). \(detail)"
        isHidden = false
    }
}
