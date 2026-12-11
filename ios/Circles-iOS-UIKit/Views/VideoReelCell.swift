import UIKit
import AVFoundation

protocol VideoReelCellDelegate: AnyObject {
    func videoReelCellDidTapLike(_ cell: VideoReelCell)
    func videoReelCellDidTapComment(_ cell: VideoReelCell)
    func videoReelCellDidTapShare(_ cell: VideoReelCell)
    /// Photo moments only: send this photo as a postcard.
    func videoReelCellDidTapPostcard(_ cell: VideoReelCell)
    func videoReelCellDidTapProfile(_ cell: VideoReelCell)
    func videoReelCellDidTapPlace(_ cell: VideoReelCell)
    func videoReelCellDidTapReaction(_ cell: VideoReelCell)
    func videoReelCellDidTapActivityEngagement(_ cell: VideoReelCell)
    func videoReelCellDidTapLikeCount(_ cell: VideoReelCell)
    /// Owner-only "..." menu (delete / change privacy)
    func videoReelCellDidTapMoreOptions(_ cell: VideoReelCell)
    func videoReelCellDidTapFollow(_ cell: VideoReelCell)
    /// Photo moments only: a tap on the photo opens it full screen to zoom
    func videoReelCellDidTapPhoto(_ cell: VideoReelCell)
}

extension VideoReelCellDelegate where Self: UIViewController {
    /// The full-screen viewer (pinch and double-tap zoom), from the photo
    /// already on screen or else its URL (Wes, 2026-12-10: "why can't you
    /// click on it so it opens to full screen and allows you to zoom in")
    func videoReelCellDidTapPhoto(_ cell: VideoReelCell) {
        if let photo = cell.currentPhoto {
            ImageViewerService.shared.presentImage(photo, from: self)
        } else if let url = cell.reel?.thumbnailUrl, !url.isEmpty {
            ImageViewerService.shared.presentImageFromURL(url, from: self)
        }
    }
}

class VideoReelCell: UICollectionViewCell {
    
    // MARK: - Properties
    weak var delegate: VideoReelCellDelegate?
    private var playerLayer: AVPlayerLayer?
    private var embeddedPlayerView: EmbeddedVideoPlayerView?
    private var isLiked = false
    private(set) var reel: PlaceVideo?
    private var playerItemObserver: NSKeyValueObservation?
    
    // MARK: - UI Elements
    private let videoContainerView: UIView = {
        let view = UIView()
        view.backgroundColor = .black // Black background for video
        view.clipsToBounds = true // Ensure video doesn't overflow
        view.translatesAutoresizingMaskIntoConstraints = false
        view.contentMode = .scaleAspectFill
        return view
    }()
    
    // Photos show the FULL frame (aspect-fit) — a landscape photo aspect-filled
    // into the portrait reel cell cropped ~60% of its width away. The blurred
    // copy behind it fills the letterbox bands so the cell still reads full.
    private let photoImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFit
        imageView.clipsToBounds = true
        imageView.backgroundColor = .clear
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.isHidden = true
        imageView.isUserInteractionEnabled = false
        return imageView
    }()

    private let photoBlurBackgroundView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.isHidden = true
        imageView.isUserInteractionEnabled = false
        let blur = UIVisualEffectView(effect: UIBlurEffect(style: .dark))
        blur.translatesAutoresizingMaskIntoConstraints = false
        imageView.addSubview(blur)
        NSLayoutConstraint.activate([
            blur.topAnchor.constraint(equalTo: imageView.topAnchor),
            blur.leadingAnchor.constraint(equalTo: imageView.leadingAnchor),
            blur.trailingAnchor.constraint(equalTo: imageView.trailingAnchor),
            blur.bottomAnchor.constraint(equalTo: imageView.bottomAnchor)
        ])
        return imageView
    }()
    
    private let gradientView: UIView = {
        let view = UIView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false // Don't block touches
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let profileImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.layer.cornerRadius = 20
        imageView.layer.borderWidth = 2
        imageView.layer.borderColor = UIColor.white.cgColor
        imageView.backgroundColor = .systemGray
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.isUserInteractionEnabled = true
        return imageView
    }()
    
    private let usernameLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 16, weight: .semibold)
        label.textColor = .white
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let followButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Follow", for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.primary
        button.layer.cornerRadius = 4
        button.contentEdgeInsets = UIEdgeInsets(top: 4, left: 12, bottom: 4, right: 12)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let placeNameLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 14, weight: .medium)
        label.textColor = .white
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let descriptionLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 14)
        label.textColor = .white
        label.numberOfLines = 3
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    /// How long ago the moment was posted ("2 hours ago", then the date)
    private let timestampLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12)
        label.textColor = UIColor.white.withAlphaComponent(0.7)
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let likeButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "heart"), for: .normal)
        button.tintColor = .white
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let likeCountLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12)
        label.textColor = .white
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let commentButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "message"), for: .normal)
        button.tintColor = .white
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let commentCountLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12)
        label.textColor = .white
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let shareButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "paperplane"), for: .normal)
        button.tintColor = .white
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    /// Photo moments only — opens the postcard composer with this photo.
    private let postcardButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "envelope"), for: .normal)
        button.tintColor = .white
        button.accessibilityLabel = "Send as postcard"
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    /// Collapsed to zero for videos so the action column closes up.
    private var postcardHeightConstraint: NSLayoutConstraint?
    private var postcardSpacingConstraint: NSLayoutConstraint?

    /// The photo currently on screen (photo moments), so a postcard can
    /// start from the already-loaded image.
    var currentPhoto: UIImage? { photoImageView.image }

    private let reactionButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "face.smiling"), for: .normal)
        button.tintColor = .white
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let reactionCountLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12)
        label.textColor = .white
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let reactionSummaryView: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 4
        stack.distribution = .fillProportionally
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.isUserInteractionEnabled = true
        return stack
    }()
    
    private let soundButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "speaker.wave.2"), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.3)
        button.layer.cornerRadius = 20
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()

    // Owner-only "..." menu (delete / change privacy). Shown only on your own moment.
    private let moreButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "ellipsis.circle.fill"), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.3)
        button.layer.cornerRadius = 20
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        return button
    }()
    
    private let watchOnPlatformButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Watch on Platform", for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor.black.withAlphaComponent(0.7)
        button.layer.cornerRadius = 8
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        return button
    }()
    
    private let playPauseButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "play.fill"), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.3)
        button.layer.cornerRadius = 30
        button.isHidden = true
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    // MARK: - Initialization
    override init(frame: CGRect) {
        super.init(frame: frame)
        setupUI()
        setupGestures()
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    // MARK: - Setup
    private func setupUI() {
        contentView.backgroundColor = .black
        backgroundColor = .black
        
        // Add subviews - video container fills the entire cell
        contentView.addSubview(videoContainerView)
        
        // Don't add photoImageView as a subview - we'll add it only when needed
        // Add gradient for text readability on top of video/photo
        videoContainerView.addSubview(gradientView)
        
        // Add all UI elements as overlays on the video container
        videoContainerView.addSubview(profileImageView)
        videoContainerView.addSubview(usernameLabel)
        videoContainerView.addSubview(followButton)
        videoContainerView.addSubview(placeNameLabel)
        videoContainerView.addSubview(descriptionLabel)
        videoContainerView.addSubview(timestampLabel)
        videoContainerView.addSubview(likeButton)
        videoContainerView.addSubview(likeCountLabel)
        videoContainerView.addSubview(commentButton)
        videoContainerView.addSubview(commentCountLabel)
        videoContainerView.addSubview(shareButton)
        videoContainerView.addSubview(postcardButton)
        videoContainerView.addSubview(reactionButton)
        videoContainerView.addSubview(reactionCountLabel)
        videoContainerView.addSubview(reactionSummaryView)
        videoContainerView.addSubview(soundButton)
        videoContainerView.addSubview(moreButton)
        videoContainerView.addSubview(watchOnPlatformButton)
        videoContainerView.addSubview(playPauseButton)
        
        // Setup gradient
        setupGradient()
        
        // Setup constraints
        NSLayoutConstraint.activate([
            // Video container
            videoContainerView.topAnchor.constraint(equalTo: contentView.topAnchor),
            videoContainerView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor),
            videoContainerView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor),
            videoContainerView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            
            
            // Gradient - proportional height
            gradientView.leadingAnchor.constraint(equalTo: videoContainerView.leadingAnchor),
            gradientView.trailingAnchor.constraint(equalTo: videoContainerView.trailingAnchor),
            gradientView.bottomAnchor.constraint(equalTo: videoContainerView.bottomAnchor),
            gradientView.heightAnchor.constraint(equalTo: videoContainerView.heightAnchor, multiplier: 0.5), // 50% of container height
            
            // Right side actions - Reaction button at bottom
            reactionButton.trailingAnchor.constraint(equalTo: videoContainerView.trailingAnchor, constant: -16),
            reactionButton.bottomAnchor.constraint(equalTo: videoContainerView.safeAreaLayoutGuide.bottomAnchor, constant: -80),
            reactionButton.widthAnchor.constraint(equalToConstant: 44),
            reactionButton.heightAnchor.constraint(equalToConstant: 44),
            
            reactionCountLabel.centerXAnchor.constraint(equalTo: reactionButton.centerXAnchor),
            reactionCountLabel.topAnchor.constraint(equalTo: reactionButton.bottomAnchor, constant: 4),
            
            reactionSummaryView.trailingAnchor.constraint(equalTo: reactionButton.leadingAnchor, constant: -8),
            reactionSummaryView.centerYAnchor.constraint(equalTo: reactionButton.centerYAnchor),
            reactionSummaryView.heightAnchor.constraint(equalToConstant: 24),
            
            shareButton.trailingAnchor.constraint(equalTo: reactionButton.trailingAnchor),
            shareButton.bottomAnchor.constraint(equalTo: reactionButton.topAnchor, constant: -20),
            shareButton.widthAnchor.constraint(equalToConstant: 44),
            shareButton.heightAnchor.constraint(equalToConstant: 44),
            
            postcardButton.trailingAnchor.constraint(equalTo: shareButton.trailingAnchor),
            postcardButton.bottomAnchor.constraint(equalTo: shareButton.topAnchor, constant: -20),
            postcardButton.widthAnchor.constraint(equalToConstant: 44),

            commentButton.trailingAnchor.constraint(equalTo: shareButton.trailingAnchor),
            commentButton.widthAnchor.constraint(equalToConstant: 44),
            commentButton.heightAnchor.constraint(equalToConstant: 44),
            
            commentCountLabel.centerXAnchor.constraint(equalTo: commentButton.centerXAnchor),
            commentCountLabel.topAnchor.constraint(equalTo: commentButton.bottomAnchor, constant: 4),
            
            likeButton.trailingAnchor.constraint(equalTo: commentButton.trailingAnchor),
            likeButton.bottomAnchor.constraint(equalTo: commentButton.topAnchor, constant: -20),
            likeButton.widthAnchor.constraint(equalToConstant: 44),
            likeButton.heightAnchor.constraint(equalToConstant: 44),
            
            likeCountLabel.centerXAnchor.constraint(equalTo: likeButton.centerXAnchor),
            likeCountLabel.topAnchor.constraint(equalTo: likeButton.bottomAnchor, constant: 4),
            
            profileImageView.trailingAnchor.constraint(equalTo: likeButton.trailingAnchor),
            profileImageView.bottomAnchor.constraint(equalTo: likeButton.topAnchor, constant: -20),
            profileImageView.widthAnchor.constraint(equalToConstant: 40),
            profileImageView.heightAnchor.constraint(equalToConstant: 40),
            
            // Bottom info
            descriptionLabel.leadingAnchor.constraint(equalTo: videoContainerView.leadingAnchor, constant: 16),
            descriptionLabel.trailingAnchor.constraint(equalTo: shareButton.leadingAnchor, constant: -16),
            descriptionLabel.bottomAnchor.constraint(equalTo: timestampLabel.topAnchor, constant: -6),
            
            timestampLabel.leadingAnchor.constraint(equalTo: descriptionLabel.leadingAnchor),
            timestampLabel.trailingAnchor.constraint(equalTo: descriptionLabel.trailingAnchor),
            timestampLabel.bottomAnchor.constraint(equalTo: videoContainerView.safeAreaLayoutGuide.bottomAnchor, constant: -20),
            
            placeNameLabel.leadingAnchor.constraint(equalTo: descriptionLabel.leadingAnchor),
            placeNameLabel.trailingAnchor.constraint(equalTo: descriptionLabel.trailingAnchor),
            placeNameLabel.bottomAnchor.constraint(equalTo: descriptionLabel.topAnchor, constant: -8),
            
            usernameLabel.leadingAnchor.constraint(equalTo: placeNameLabel.leadingAnchor),
            usernameLabel.bottomAnchor.constraint(equalTo: placeNameLabel.topAnchor, constant: -8),
            
            followButton.leadingAnchor.constraint(equalTo: usernameLabel.trailingAnchor, constant: 12),
            followButton.centerYAnchor.constraint(equalTo: usernameLabel.centerYAnchor),
            
            // Sound and "..." ride the right-hand rail ABOVE the avatar, so
            // they stack with it at any cell height. Pinned to the top they
            // overlapped the avatar in the shorter home Moments cell (Wes,
            // 2026-10-08).
            moreButton.centerXAnchor.constraint(equalTo: profileImageView.centerXAnchor),
            moreButton.bottomAnchor.constraint(equalTo: profileImageView.topAnchor, constant: -12),
            moreButton.widthAnchor.constraint(equalToConstant: 40),
            moreButton.heightAnchor.constraint(equalToConstant: 40),

            soundButton.centerXAnchor.constraint(equalTo: profileImageView.centerXAnchor),
            soundButton.bottomAnchor.constraint(equalTo: moreButton.topAnchor, constant: -8),
            soundButton.widthAnchor.constraint(equalToConstant: 40),
            soundButton.heightAnchor.constraint(equalToConstant: 40),

            // Watch on Platform button (centered at top)
            watchOnPlatformButton.topAnchor.constraint(equalTo: videoContainerView.safeAreaLayoutGuide.topAnchor, constant: 120),
            watchOnPlatformButton.centerXAnchor.constraint(equalTo: videoContainerView.centerXAnchor),
            
            // Play/Pause button (center)
            playPauseButton.centerXAnchor.constraint(equalTo: videoContainerView.centerXAnchor),
            playPauseButton.centerYAnchor.constraint(equalTo: videoContainerView.centerYAnchor),
            playPauseButton.widthAnchor.constraint(equalToConstant: 60),
            playPauseButton.heightAnchor.constraint(equalToConstant: 60)
        ])
        
        // Add button targets
        likeButton.addTarget(self, action: #selector(likeTapped), for: .touchUpInside)
        commentButton.addTarget(self, action: #selector(commentTapped), for: .touchUpInside)
        shareButton.addTarget(self, action: #selector(shareTapped), for: .touchUpInside)
        postcardButton.addTarget(self, action: #selector(postcardTapped), for: .touchUpInside)

        // Postcard slot: 44pt + 20pt gap for photos, collapsed for videos
        let postcardHeight = postcardButton.heightAnchor.constraint(equalToConstant: 44)
        let postcardSpacing = commentButton.bottomAnchor.constraint(equalTo: postcardButton.topAnchor, constant: -20)
        NSLayoutConstraint.activate([postcardHeight, postcardSpacing])
        postcardHeightConstraint = postcardHeight
        postcardSpacingConstraint = postcardSpacing
        reactionButton.addTarget(self, action: #selector(reactionTapped), for: .touchUpInside)
        soundButton.addTarget(self, action: #selector(soundTapped), for: .touchUpInside)
        moreButton.addTarget(self, action: #selector(moreTapped), for: .touchUpInside)
        followButton.addTarget(self, action: #selector(followTapped), for: .touchUpInside)
        watchOnPlatformButton.addTarget(self, action: #selector(watchOnPlatformTapped), for: .touchUpInside)
        playPauseButton.addTarget(self, action: #selector(playPauseTapped), for: .touchUpInside)
        
        // Add tap gesture to reaction summary
        let summaryTap = UITapGestureRecognizer(target: self, action: #selector(reactionSummaryTapped))
        reactionSummaryView.addGestureRecognizer(summaryTap)
    }
    
    private func setupGradient() {
        let gradientLayer = CAGradientLayer()
        gradientLayer.colors = [
            UIColor.clear.cgColor,
            UIColor.clear.cgColor,
            UIColor.black.withAlphaComponent(0.7).cgColor,
            UIColor.black.withAlphaComponent(0.9).cgColor
        ]
        gradientLayer.locations = [0.0, 0.3, 0.8, 1.0]  // Smooth gradient transition
        gradientView.layer.addSublayer(gradientLayer)
        
        // Frame will be updated in layoutSubviews
    }
    
    private func setupGestures() {
        // Double tap to like
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped))
        doubleTap.numberOfTapsRequired = 2
        videoContainerView.addGestureRecognizer(doubleTap)
        
        // Single tap to play/pause
        let singleTap = UITapGestureRecognizer(target: self, action: #selector(singleTapped))
        singleTap.numberOfTapsRequired = 1
        singleTap.require(toFail: doubleTap)
        videoContainerView.addGestureRecognizer(singleTap)
        
        // Profile tap
        let profileTap = UITapGestureRecognizer(target: self, action: #selector(profileTapped))
        profileImageView.addGestureRecognizer(profileTap)
        
        // Username tap
        let usernameTap = UITapGestureRecognizer(target: self, action: #selector(profileTapped))
        usernameLabel.isUserInteractionEnabled = true
        usernameLabel.addGestureRecognizer(usernameTap)
        
        // Place tap
        let placeTap = UITapGestureRecognizer(target: self, action: #selector(placeTapped))
        placeNameLabel.isUserInteractionEnabled = true
        placeNameLabel.addGestureRecognizer(placeTap)
        
        // Like count tap
        let likeCountTap = UITapGestureRecognizer(target: self, action: #selector(likeCountTapped))
        likeCountLabel.isUserInteractionEnabled = true
        likeCountLabel.addGestureRecognizer(likeCountTap)
    }
    
    // MARK: - Configuration
    func configure(with reel: PlaceVideo, player: AVPlayer? = nil) {
        self.reel = reel
        
        // Ensure layout is complete before configuring
        contentView.layoutIfNeeded()
        videoContainerView.layoutIfNeeded()
        
        Logger.debug("📹 VideoReelCell: Configuring cell for reel:")
        Logger.debug("   - ID: \(reel.id)")
        Logger.debug("   - Title: \(reel.title)")
        Logger.debug("   - Content Type: \(reel.contentType ?? "video")")
        Logger.debug("   - Video Type: \(reel.videoType ?? "nil")")
        Logger.debug("   - Is Embedded: \(reel.isEmbedded)")
        Logger.debug("   - Embed URL: \(reel.embedUrl ?? "nil")")
        Logger.debug("   - Embed Platform: \(reel.embedPlatform ?? "nil")")
        Logger.debug("   - Has Player: \(player != nil)")
        Logger.debug("   - Video URL: \(reel.videoUrl ?? "nil")")
        Logger.debug("   - Preview URL: \(reel.previewUrl ?? "nil")")
        
        // Set like state based on server data
        self.isLiked = reel.likedByCurrentUser ?? false
        updateLikeButton()
        
        // Clear previous video views
        playerLayer?.removeFromSuperlayer()
        playerLayer = nil
        embeddedPlayerView?.removeFromSuperview()
        embeddedPlayerView = nil
        photoImageView.image = nil
        photoImageView.isHidden = true
        photoImageView.removeFromSuperview()
        photoBlurBackgroundView.image = nil
        photoBlurBackgroundView.isHidden = true
        photoBlurBackgroundView.removeFromSuperview()
        
        // Configure watch on platform button for embedded videos
        if reel.isEmbedded, let platform = reel.embedPlatform {
            watchOnPlatformButton.isHidden = false
            let platformName = platform.capitalized
            watchOnPlatformButton.setTitle("Watch on \(platformName)", for: .normal)
        } else {
            watchOnPlatformButton.isHidden = true
        }
        
        // Setup display based on content type
        let isPhoto = reel.contentType == "photo"
        postcardButton.isHidden = !isPhoto
        postcardHeightConstraint?.constant = isPhoto ? 44 : 0
        postcardSpacingConstraint?.constant = isPhoto ? -20 : 0

        if reel.contentType == "photo" {
            // Display photo
            soundButton.isHidden = true // Hide sound button for photos
            
            // Add photo image views if not already added: blurred fill copy
            // behind, full aspect-fit photo on top
            if photoBlurBackgroundView.superview == nil {
                videoContainerView.insertSubview(photoBlurBackgroundView, at: 0)
                NSLayoutConstraint.activate([
                    photoBlurBackgroundView.topAnchor.constraint(equalTo: videoContainerView.topAnchor),
                    photoBlurBackgroundView.leadingAnchor.constraint(equalTo: videoContainerView.leadingAnchor),
                    photoBlurBackgroundView.trailingAnchor.constraint(equalTo: videoContainerView.trailingAnchor),
                    photoBlurBackgroundView.bottomAnchor.constraint(equalTo: videoContainerView.bottomAnchor)
                ])
            }
            if photoImageView.superview == nil {
                videoContainerView.insertSubview(photoImageView, at: 1)
                NSLayoutConstraint.activate([
                    photoImageView.topAnchor.constraint(equalTo: videoContainerView.topAnchor),
                    photoImageView.leadingAnchor.constraint(equalTo: videoContainerView.leadingAnchor),
                    photoImageView.trailingAnchor.constraint(equalTo: videoContainerView.trailingAnchor),
                    photoImageView.bottomAnchor.constraint(equalTo: videoContainerView.bottomAnchor)
                ])
            }
            photoImageView.isHidden = false
            photoBlurBackgroundView.isHidden = false

            // Load the photo from thumbnail URL
            if let thumbnailUrl = reel.thumbnailUrl {
                ImageService.shared.loadImage(from: thumbnailUrl) { [weak self] image in
                    self?.photoImageView.image = image
                    self?.photoBlurBackgroundView.image = image
                }
            }
        } else if reel.isEmbedded {
            // Create and configure embedded player view
            soundButton.isHidden = false
            let embedView = EmbeddedVideoPlayerView()
            embedView.translatesAutoresizingMaskIntoConstraints = false
            videoContainerView.addSubview(embedView)
            NSLayoutConstraint.activate([
                embedView.topAnchor.constraint(equalTo: videoContainerView.topAnchor),
                embedView.leadingAnchor.constraint(equalTo: videoContainerView.leadingAnchor),
                embedView.trailingAnchor.constraint(equalTo: videoContainerView.trailingAnchor),
                embedView.bottomAnchor.constraint(equalTo: videoContainerView.bottomAnchor)
            ])
            embedView.loadVideo(reel)
            embeddedPlayerView = embedView
        } else if let player = player {
            // Setup video player layer for uploaded videos
            soundButton.isHidden = false
            photoImageView.isHidden = true  // Ensure photo view is hidden for videos
            
            let newPlayerLayer = AVPlayerLayer(player: player)
            newPlayerLayer.videoGravity = .resizeAspectFill  // Fill the entire container, cropping if needed
            // Set frame after ensuring layout is complete
            videoContainerView.layoutIfNeeded()
            newPlayerLayer.frame = videoContainerView.bounds
            newPlayerLayer.backgroundColor = UIColor.black.cgColor  // Black background
            newPlayerLayer.opacity = 1.0
            newPlayerLayer.isHidden = false
            
            // Observe player item status
            playerItemObserver = player.currentItem?.observe(\.status, options: [.new]) { [weak self] item, _ in
                DispatchQueue.main.async {
                    Logger.debug("📹 VideoReelCell: Player item status changed: \(item.status.rawValue)")
                    if item.status == .readyToPlay {
                        Logger.debug("📹 VideoReelCell: Video ready to play!")
                        self?.playerLayer?.isHidden = false
                        // Don't auto-play here - let CirclesHomeViewController control playback
                    } else if item.status == .failed {
                        Logger.debug("❌ VideoReelCell: Player item failed: \(item.error?.localizedDescription ?? "Unknown error")")
                    }
                }
            }
            
            // Add observer for video end to loop playback
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(playerItemDidReachEnd(_:)),
                name: .AVPlayerItemDidPlayToEndTime,
                object: player.currentItem
            )
            
            // Remove any existing player layer first
            playerLayer?.removeFromSuperlayer()
            
            // Remove any existing video layers to ensure clean state
            videoContainerView.layer.sublayers?.forEach { layer in
                if layer is AVPlayerLayer {
                    layer.removeFromSuperlayer()
                }
            }
            
            // Insert the new player layer at the bottom (index 0) so UI elements appear on top
            videoContainerView.layer.insertSublayer(newPlayerLayer, at: 0)
            playerLayer = newPlayerLayer
            
            // Ensure video container has black background
            videoContainerView.backgroundColor = .black
            
            // Ensure video container is visible
            videoContainerView.isHidden = false
            videoContainerView.alpha = 1.0
            
            // Debug logging
            Logger.debug("📹 VideoReelCell: Added player layer with frame: \(newPlayerLayer.frame)")
            Logger.debug("📹 VideoReelCell: Video container bounds: \(videoContainerView.bounds)")
            Logger.debug("📹 VideoReelCell: Player status: \(player.status.rawValue)")
            if let currentItem = player.currentItem {
                Logger.debug("📹 VideoReelCell: Player item status: \(currentItem.status.rawValue)")
                Logger.debug("📹 VideoReelCell: Player item duration: \(currentItem.duration.seconds)")
            }
            Logger.debug("📹 VideoReelCell: Video container hidden: \(videoContainerView.isHidden)")
            Logger.debug("📹 VideoReelCell: Video container alpha: \(videoContainerView.alpha)")
            Logger.debug("📹 VideoReelCell: Number of sublayers: \(videoContainerView.layer.sublayers?.count ?? 0)")
            
            // Don't auto-play here - let CirclesHomeViewController control playback
            Logger.debug("📹 VideoReelCell: Player configured, waiting for playback command")
            
            // Force layout update
            videoContainerView.setNeedsLayout()
            videoContainerView.layoutIfNeeded()
            
            // Debug: Print view hierarchy
            debugPrintViewHierarchy()
        }
        
        // Configure UI
        if let taggedSummary = reel.taggedSummary {
            usernameLabel.text = "@\(reel.user?.displayName ?? "unknown") · \(taggedSummary)"
        } else {
            usernameLabel.text = "@\(reel.user?.displayName ?? "unknown")"
        }
        placeNameLabel.text = "📍 \(reel.placeName)"
        descriptionLabel.text = reel.description.isEmpty ? reel.title : reel.description
        // A disappearing moment says how long it has left: "2h ago · ⏱ 22h left"
        timestampLabel.text = [MomentTimestampFormatter.string(for: reel.createdAt), MomentExpiry.badge(reel.expiresAt)]
            .compactMap { $0 }.joined(separator: " \u{00B7} ")
        likeCountLabel.text = formatCount(reel.likeCount)
        commentCountLabel.text = formatCount(reel.commentCount)
        
        // Configure activity reaction UI
        configureReactionUI(for: reel)
        
        // Load profile image
        if let urlString = reel.user?.profilePicture {
            ImageService.shared.loadImage(from: urlString) { [weak self] image in
                self?.profileImageView.image = image
            }
        } else {
            profileImageView.image = UIImage(systemName: "person.circle.fill")
        }
        
        // Follow button: hidden on your own moment and when you already
        // follow the owner; reset to a tappable "Follow" on cell reuse
        let isOwnMoment = AuthService.shared.isMe(reel.userId)
        // The feed says so, or the phone's own follow list does (a moment
        // opened from Activity arrives without the feed's isFollowing)
        let currentUser = AuthService.shared.currentUser
        let alreadyFollowing = reel.user?.isFollowing == true
            || (currentUser?.following ?? []).contains { IDNormalizer.isSameUser($0, reel.userId) }
        followButton.isHidden = isOwnMoment || alreadyFollowing
        followButton.isEnabled = true
        followButton.alpha = 1.0
        followButton.setTitle("Follow", for: .normal)
        // The "..." menu shows on EVERY moment: owners get delete/privacy,
        // everyone else gets report/unfollow/block (App Review 1.2)
        moreButton.isHidden = false
    }
    
    override func layoutSubviews() {
        super.layoutSubviews()
        
        // Update player layer frame
        if let playerLayer = playerLayer {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            playerLayer.frame = videoContainerView.bounds
            CATransaction.commit()
            Logger.debug("📹 VideoReelCell: Updated player layer frame in layoutSubviews: \(playerLayer.frame)")
            Logger.debug("📹 VideoReelCell: Player layer bounds: \(playerLayer.bounds)")
            Logger.debug("📹 VideoReelCell: Player ready for display: \(playerLayer.isReadyForDisplay)")
            Logger.debug("📹 VideoReelCell: ContentView bounds: \(contentView.bounds)")
            Logger.debug("📹 VideoReelCell: VideoContainer bounds: \(videoContainerView.bounds)")
        }
        
        // Update gradient frame
        if let gradientLayer = gradientView.layer.sublayers?.first as? CAGradientLayer {
            gradientLayer.frame = gradientView.bounds
        }
    }
    
    // MARK: - Actions
    @objc private func likeTapped() {
        isLiked.toggle()
        updateLikeButton()
        delegate?.videoReelCellDidTapLike(self)
        
        // Haptic feedback
        let impact = UIImpactFeedbackGenerator(style: .light)
        impact.impactOccurred()
    }
    
    @objc private func commentTapped() {
        delegate?.videoReelCellDidTapComment(self)
    }
    
    @objc private func postcardTapped() {
        delegate?.videoReelCellDidTapPostcard(self)
    }

    @objc private func shareTapped() {
        delegate?.videoReelCellDidTapShare(self)
    }
    
    @objc private func reactionTapped() {
        delegate?.videoReelCellDidTapReaction(self)
        
        // Haptic feedback
        let impact = UIImpactFeedbackGenerator(style: .light)
        impact.impactOccurred()
    }
    
    @objc private func reactionSummaryTapped() {
        delegate?.videoReelCellDidTapActivityEngagement(self)
    }

    @objc private func moreTapped() {
        delegate?.videoReelCellDidTapMoreOptions(self)
    }

    @objc private func followTapped() {
        followButton.isEnabled = false // guard against double-taps while the request runs
        delegate?.videoReelCellDidTapFollow(self)
    }

    /// Flip the button to a confirmed "Following" state after a successful
    /// follow. It stays visible as feedback; the next configure hides it.
    func showFollowConfirmed() {
        followButton.setTitle("Following", for: .normal)
        followButton.isEnabled = false
        followButton.alpha = 0.7
    }

    /// Re-arm the button after a failed follow request.
    func resetFollowButton() {
        followButton.isEnabled = true
        followButton.alpha = 1.0
        followButton.setTitle("Follow", for: .normal)
    }
    
    @objc private func watchOnPlatformTapped() {
        guard let reel = reel,
              let embedUrl = reel.embedUrl,
              let url = URL(string: embedUrl) else { return }
        
        // Open the original platform URL in Safari
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }
    
    @objc private func soundTapped() {
        // Don't do anything for photos
        if reel?.contentType == "photo" { return }
        
        if let player = playerLayer?.player {
            player.isMuted.toggle()
            soundButton.setImage(UIImage(systemName: player.isMuted ? "speaker.slash" : "speaker.wave.2"), for: .normal)
        } else if embeddedPlayerView != nil {
            // Toggle mute for embedded video
            if soundButton.currentImage == UIImage(systemName: "speaker.wave.2") {
                embeddedPlayerView?.mute()
                soundButton.setImage(UIImage(systemName: "speaker.slash"), for: .normal)
            } else {
                embeddedPlayerView?.unmute()
                soundButton.setImage(UIImage(systemName: "speaker.wave.2"), for: .normal)
            }
        }
    }
    
    @objc private func playPauseTapped() {
        togglePlayPause()
    }
    
    @objc private func singleTapped() {
        if reel?.contentType == "photo" {
            delegate?.videoReelCellDidTapPhoto(self)
            return
        }
        togglePlayPause()
    }
    
    @objc private func playerItemDidReachEnd(_ notification: Notification) {
        // Loop the video by seeking to the beginning and playing again
        guard let playerItem = notification.object as? AVPlayerItem,
              let player = playerLayer?.player,
              player.currentItem == playerItem else { return }
        
        player.seek(to: .zero) { _ in
            player.play()
        }
    }
    
    @objc private func doubleTapped(gesture: UITapGestureRecognizer) {
        // Like animation
        isLiked = true
        updateLikeButton()
        delegate?.videoReelCellDidTapLike(self)
        
        // Show heart animation
        showHeartAnimation(at: gesture.location(in: videoContainerView))
        
        // Haptic feedback
        let impact = UIImpactFeedbackGenerator(style: .medium)
        impact.impactOccurred()
    }
    
    @objc private func profileTapped() {
        delegate?.videoReelCellDidTapProfile(self)
    }
    
    @objc private func placeTapped() {
        delegate?.videoReelCellDidTapPlace(self)
    }
    
    @objc private func likeCountTapped() {
        delegate?.videoReelCellDidTapLikeCount(self)
    }
    
    // MARK: - Helper Methods
    private func togglePlayPause() {
        // Don't show play/pause for photos
        if reel?.contentType == "photo" { return }
        
        if let player = playerLayer?.player {
            if player.rate == 0 {
                // Tapping play is the point where we take over the audio
                // session from whatever the user was listening to.
                AudioSessionManager.shared.beginPlayback()

                // Check if video has ended (at the end of playback)
                let currentTime = player.currentTime()
                let duration = player.currentItem?.duration ?? .zero

                if CMTimeCompare(currentTime, duration) >= 0 || currentTime.seconds > 0 {
                    // Video has ended or is paused mid-way, restart from beginning
                    player.seek(to: .zero) { _ in
                        player.play()
                    }
                } else {
                    // Just play from current position
                    player.play()
                }
                playPauseButton.isHidden = true
            } else {
                player.pause()
                // Explicit pause — release the session so music resumes.
                AudioSessionManager.shared.endPlayback()
                playPauseButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
                playPauseButton.isHidden = false
            }
        } else if let embedView = embeddedPlayerView {
            // Toggle play/pause for embedded video
            if playPauseButton.isHidden {
                embedView.pause()
                playPauseButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
                playPauseButton.isHidden = false
            } else {
                embedView.play()
                playPauseButton.isHidden = true
            }
        }
    }
    
    private func updateLikeButton() {
        let imageName = isLiked ? "heart.fill" : "heart"
        likeButton.setImage(UIImage(systemName: imageName), for: .normal)
        likeButton.tintColor = isLiked ? .systemRed : .white
        
        // Update count
        if let reel = reel {
            let newCount = isLiked ? reel.likeCount + 1 : max(0, reel.likeCount - 1)
            likeCountLabel.text = formatCount(newCount)
        }
    }
    
    private func showHeartAnimation(at point: CGPoint) {
        // The one heart burst, shared with the Activity feed (Views/Common/HeartBurstView)
        HeartBurstView.show(at: point, in: videoContainerView)
    }
    
    private func formatCount(_ count: Int) -> String {
        if count >= 1_000_000 {
            return String(format: "%.1fM", Double(count) / 1_000_000)
        } else if count >= 1_000 {
            return String(format: "%.1fK", Double(count) / 1_000)
        }
        return "\(count)"
    }
    
    private func configureReactionUI(for video: PlaceVideo) {
        // Update reaction count
        let reactionCount = video.activityReactionCount ?? 0
        reactionCountLabel.text = reactionCount > 0 ? formatCount(reactionCount) : ""
        
        // Update reaction button if user has reacted
        if let userReaction = video.userActivityReaction {
            reactionButton.setTitle(userReaction, for: .normal)
            reactionButton.setImage(nil, for: .normal)
            reactionButton.titleLabel?.font = UIFont.systemFont(ofSize: 24)
        } else {
            reactionButton.setTitle(nil, for: .normal)
            reactionButton.setImage(UIImage(systemName: "face.smiling"), for: .normal)
        }
        
        // Clear previous reaction summary
        reactionSummaryView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        
        // Add reaction summary if there's an activityId
        if video.activityId != nil && reactionCount > 0 {
            // For now, just show the total count
            // In a full implementation, we'd fetch the reaction summary
            let summaryLabel = UILabel()
            summaryLabel.text = "👀 \(formatCount(reactionCount))"
            summaryLabel.textColor = .white
            summaryLabel.font = UIFont.systemFont(ofSize: 12)
            summaryLabel.backgroundColor = UIColor.black.withAlphaComponent(0.3)
            summaryLabel.layer.cornerRadius = 10
            summaryLabel.textAlignment = .center
            summaryLabel.layer.masksToBounds = true
            reactionSummaryView.addArrangedSubview(summaryLabel)
            
            NSLayoutConstraint.activate([
                summaryLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 40),
                summaryLabel.heightAnchor.constraint(equalToConstant: 20)
            ])
        }
    }
    
    // MARK: - Debug
    private func debugPrintViewHierarchy() {
        Logger.debug("📹 VideoReelCell: View hierarchy:")
        Logger.debug("   - contentView frame: \(contentView.frame)")
        Logger.debug("   - videoContainerView frame: \(videoContainerView.frame)")
        Logger.debug("   - videoContainerView subviews: \(videoContainerView.subviews.count)")
        
        for (index, subview) in videoContainerView.subviews.enumerated() {
            Logger.debug("     Subview \(index): \(type(of: subview)) - frame: \(subview.frame), hidden: \(subview.isHidden), alpha: \(subview.alpha)")
        }
        
        if let sublayers = videoContainerView.layer.sublayers {
            Logger.debug("   - videoContainerView sublayers: \(sublayers.count)")
            for (index, layer) in sublayers.enumerated() {
                Logger.debug("     Layer \(index): \(type(of: layer)) - frame: \(layer.frame), hidden: \(layer.isHidden), opacity: \(layer.opacity)")
            }
        }
    }
    
    // MARK: - Reuse
    override func prepareForReuse() {
        super.prepareForReuse()
        
        // Clean up observer
        playerItemObserver?.invalidate()
        playerItemObserver = nil
        
        // Remove notification observer
        NotificationCenter.default.removeObserver(self, name: .AVPlayerItemDidPlayToEndTime, object: nil)
        
        // Remove video layers
        playerLayer?.removeFromSuperlayer()
        playerLayer = nil
        
        // Remove embedded video view
        embeddedPlayerView?.removeFromSuperview()
        embeddedPlayerView = nil
        
        // Clear image views completely
        photoImageView.image = nil
        photoImageView.isHidden = true
        profileImageView.image = UIImage(systemName: "person.circle.fill")
        profileImageView.tintColor = .systemGray
        
        // Reset UI elements
        soundButton.isHidden = false
        soundButton.setImage(UIImage(systemName: "speaker.wave.2"), for: .normal)
        moreButton.isHidden = true // re-gated per moment in configure(...)
        playPauseButton.isHidden = true
        playPauseButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
        
        // Reset state
        isLiked = false
        reel = nil
        
        // Clear labels
        usernameLabel.text = ""
        placeNameLabel.text = ""
        descriptionLabel.text = ""
        timestampLabel.text = ""
        likeCountLabel.text = "0"
        commentCountLabel.text = "0"
        reactionCountLabel.text = ""
        
        // Reset buttons
        likeButton.setImage(UIImage(systemName: "heart"), for: .normal)
        likeButton.tintColor = .white
        reactionButton.setTitle(nil, for: .normal)
        reactionButton.setImage(UIImage(systemName: "face.smiling"), for: .normal)
        
        // Clear reaction summary
        reactionSummaryView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        
        // Reset follow button
        followButton.isHidden = false
        resetFollowButton()
    }
}