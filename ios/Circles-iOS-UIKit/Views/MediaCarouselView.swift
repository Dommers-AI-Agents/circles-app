import UIKit
import AVKit

protocol MediaCarouselViewDelegate: AnyObject {
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapVideoAt index: Int, url: String)
    /// Fired after the carousel optimistically toggles the heart — the delegate
    /// persists the change (and refreshes on failure).
    func mediaCarouselView(_ carouselView: MediaCarouselView, didSetPhotoLiked liked: Bool, photo: AttributedPhoto)
    /// A photo was tapped: the host opens it full screen.
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapPhotoAt index: Int, items: [MediaItem])
    /// A clip (a Moment at the place) was tapped: the host opens it full screen.
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapMoment moment: PlaceVideo)
}

extension MediaCarouselViewDelegate {
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapPhotoAt index: Int, items: [MediaItem]) {}
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapMoment moment: PlaceVideo) {}
}

class MediaCarouselView: UIView {
    
    // MARK: - Properties
    
    weak var delegate: MediaCarouselViewDelegate?
    
    private var mediaItems: [MediaItem] = []
    private var currentIndex = 0
    /// Clip pages by carousel index; only the one on screen plays
    private var clipViews: [Int: CarouselClipView] = [:]
    /// The host turns this off while its screen isn't showing (pushed over,
    /// dismissed), so no clip keeps playing behind another screen
    var isPlaybackActive = true {
        didSet { updateClipPlayback() }
    }
    
    // MARK: - UI Elements
    
    private let scrollView: UIScrollView = {
        let scrollView = UIScrollView()
        scrollView.isPagingEnabled = true
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.bounces = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        return scrollView
    }()
    
    private let pageControl: UIPageControl = {
        let control = UIPageControl()
        control.currentPageIndicatorTintColor = .white
        control.pageIndicatorTintColor = UIColor.white.withAlphaComponent(0.5)
        control.translatesAutoresizingMaskIntoConstraints = false
        return control
    }()
    
    private let previousButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "chevron.left.circle.fill"), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        button.layer.cornerRadius = 20
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        return button
    }()
    
    private let nextButton: UIButton = {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "chevron.right.circle.fill"), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        button.layer.cornerRadius = 20
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        return button
    }()
    
    private let contentStackView: UIStackView = {
        let stackView = UIStackView()
        stackView.axis = .horizontal
        stackView.distribution = .fillEqually
        stackView.spacing = 0
        stackView.translatesAutoresizingMaskIntoConstraints = false
        return stackView
    }()
    
    // MARK: - Initialization
    
    override init(frame: CGRect) {
        super.init(frame: frame)
        setupUI()
    }
    
    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setupUI()
    }
    
    // MARK: - Setup
    
    private func setupUI() {
        backgroundColor = Constants.Colors.lightGray
        
        // Add subviews
        addSubview(scrollView)
        scrollView.addSubview(contentStackView)
        addSubview(pageControl)
        addSubview(previousButton)
        addSubview(nextButton)
        
        // Setup constraints
        NSLayoutConstraint.activate([
            // Scroll view
            scrollView.topAnchor.constraint(equalTo: topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),
            
            // Content stack view
            contentStackView.topAnchor.constraint(equalTo: scrollView.topAnchor),
            contentStackView.leadingAnchor.constraint(equalTo: scrollView.leadingAnchor),
            contentStackView.trailingAnchor.constraint(equalTo: scrollView.trailingAnchor),
            contentStackView.bottomAnchor.constraint(equalTo: scrollView.bottomAnchor),
            contentStackView.heightAnchor.constraint(equalTo: scrollView.heightAnchor),
            
            // Page control
            pageControl.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -20),
            pageControl.centerXAnchor.constraint(equalTo: centerXAnchor),
            pageControl.heightAnchor.constraint(equalToConstant: 20),
            
            // Previous button
            previousButton.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            previousButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            previousButton.widthAnchor.constraint(equalToConstant: 40),
            previousButton.heightAnchor.constraint(equalToConstant: 40),
            
            // Next button
            nextButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            nextButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            nextButton.widthAnchor.constraint(equalToConstant: 40),
            nextButton.heightAnchor.constraint(equalToConstant: 40)
        ])
        
        // Setup actions
        scrollView.delegate = self
        previousButton.addTarget(self, action: #selector(previousButtonTapped), for: .touchUpInside)
        nextButton.addTarget(self, action: #selector(nextButtonTapped), for: .touchUpInside)
        pageControl.addTarget(self, action: #selector(pageControlChanged), for: .valueChanged)
        
        // Add hover gesture for showing/hiding navigation buttons
        let hoverGesture = UIHoverGestureRecognizer(target: self, action: #selector(handleHover(_:)))
        addGestureRecognizer(hoverGesture)
        
        // Add tap gesture to show/hide controls
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        tapGesture.delegate = self
        addGestureRecognizer(tapGesture)
    }
    
    // MARK: - Public Methods
    
    func configure(with mediaItems: [MediaItem]) {
        Logger.debug("📸 MediaCarouselView: configure() called with \(mediaItems.count) items")
        for (index, item) in mediaItems.enumerated() {
            switch item {
            case .photo(let url):
                Logger.debug("  Item \(index + 1): Photo URL - \(url ?? "nil")")
            case .photoImage(_):
                Logger.debug("  Item \(index + 1): Photo UIImage")
            case .video(let thumbnailUrl, let videoUrl):
                Logger.debug("  Item \(index + 1): Video - thumb: \(thumbnailUrl ?? "nil"), video: \(videoUrl ?? "nil")")
            case .attributedPhoto(let photo):
                Logger.debug("  Item \(index + 1): Attributed Photo - URL: \(photo.url), by: \(photo.uploadedByName ?? "Unknown"), likes: \(photo.likesCount ?? 0)")
            case .moment(let moment):
                Logger.debug("  Item \(index + 1): Clip - moment \(moment.id)")
            }
        }
        
        self.mediaItems = mediaItems
        currentIndex = 0

        // Reconfiguring means fresh server data — drop optimistic like state
        likeButtons.removeAll()
        photoLikeState.removeAll()

        // Clear existing views (and let go of any clip players)
        clipViews.values.forEach { $0.tearDown() }
        clipViews.removeAll()
        contentStackView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        
        // Add media views
        var mediaViews: [UIView] = []
        for (index, item) in mediaItems.enumerated() {
            let mediaView = createMediaView(for: item, at: index)
            contentStackView.addArrangedSubview(mediaView)
            mediaViews.append(mediaView)
        }
        
        // Now that views are in the hierarchy, add width constraints
        for mediaView in mediaViews {
            NSLayoutConstraint.activate([
                mediaView.widthAnchor.constraint(equalTo: widthAnchor)
            ])
        }
        
        // Update page control
        pageControl.numberOfPages = mediaItems.count
        pageControl.currentPage = 0
        pageControl.isHidden = mediaItems.count <= 1
        Logger.debug("📸 MediaCarouselView: Page control - pages: \(pageControl.numberOfPages), hidden: \(pageControl.isHidden)")
        
        // Update navigation buttons
        updateNavigationButtons()
        // Reconfiguring returns to page 1 — reset the scroll to match, then
        // start the clip if that page is one. Opened for one photo: straight
        // to it, never through page 1 first (Wes, 2026-12-15: "I watch the
        // image … flutter through the images to the correct one")
        // (Fading in is the place page's call: it knows when the library is in.)
        if let target = landOnPhotoURL, show(photoURL: target) {
            // landed; no trip through page 1
        } else {
            scrollView.setContentOffset(.zero, animated: false)
            updateClipPlayback()
        }
        Logger.debug("📸 MediaCarouselView: Configuration complete - \(contentStackView.arrangedSubviews.count) views in stack")
    }
    
    // MARK: - Private Methods
    
    private func createMediaView(for item: MediaItem, at index: Int) -> UIView {
        if case .moment(let moment) = item {
            let clip = CarouselClipView(moment: moment)
            clipViews[index] = clip
            return clip
        }
        let containerView = UIView()
        containerView.translatesAutoresizingMaskIntoConstraints = false
        
        switch item {
        case .photo(let url):
            let imageView: UIImageView = FittedImageView()   // whole photo, never cropped (2026-12-15)
            imageView.contentMode = .scaleAspectFill
            imageView.clipsToBounds = true
            imageView.backgroundColor = Constants.Colors.lightGray
            imageView.translatesAutoresizingMaskIntoConstraints = false
            
            // Load image (already cached: at once, so a rebuild never flashes gray)
            if let imageUrl = url {
                if let cached = ImageService.shared.cachedImage(forKey: imageUrl) {
                    imageView.image = cached
                } else {
                    ImageService.shared.loadImage(from: imageUrl) { image in
                        DispatchQueue.main.async {
                            imageView.image = image
                        }
                    }
                }
            }
            
            containerView.addSubview(imageView)
            NSLayoutConstraint.activate([
                imageView.topAnchor.constraint(equalTo: containerView.topAnchor),
                imageView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
                imageView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
                imageView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor)
            ])
            
        case .photoImage(let image):
            let imageView: UIImageView = FittedImageView()   // whole photo, never cropped (2026-12-15)
            imageView.contentMode = .scaleAspectFill
            imageView.clipsToBounds = true
            imageView.backgroundColor = Constants.Colors.lightGray
            imageView.translatesAutoresizingMaskIntoConstraints = false
            imageView.image = image
            
            containerView.addSubview(imageView)
            NSLayoutConstraint.activate([
                imageView.topAnchor.constraint(equalTo: containerView.topAnchor),
                imageView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
                imageView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
                imageView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor)
            ])
            
        case .video(let thumbnailUrl, let videoUrl):
            let imageView = UIImageView()
            imageView.contentMode = .scaleAspectFill
            imageView.clipsToBounds = true
            imageView.backgroundColor = Constants.Colors.lightGray
            imageView.translatesAutoresizingMaskIntoConstraints = false
            imageView.isUserInteractionEnabled = true
            
            // Load thumbnail
            if let thumbnailUrl = thumbnailUrl {
                ImageService.shared.loadImage(from: thumbnailUrl) { image in
                    DispatchQueue.main.async {
                        imageView.image = image
                    }
                }
            }
            
            // Add play button overlay
            let playButton = UIButton(type: .system)
            playButton.setImage(UIImage(systemName: "play.circle.fill"), for: .normal)
            playButton.tintColor = .white
            playButton.translatesAutoresizingMaskIntoConstraints = false
            playButton.tag = index
            playButton.addTarget(self, action: #selector(playButtonTapped(_:)), for: .touchUpInside)
            
            containerView.addSubview(imageView)
            containerView.addSubview(playButton)
            
            NSLayoutConstraint.activate([
                imageView.topAnchor.constraint(equalTo: containerView.topAnchor),
                imageView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
                imageView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
                imageView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor),
                
                playButton.centerXAnchor.constraint(equalTo: containerView.centerXAnchor),
                playButton.centerYAnchor.constraint(equalTo: containerView.centerYAnchor),
                playButton.widthAnchor.constraint(equalToConstant: 80),
                playButton.heightAnchor.constraint(equalToConstant: 80)
            ])
            
        case .moment:
            break // made above, as its own view

        case .attributedPhoto(let photo):
            let imageView: UIImageView = FittedImageView()   // whole photo, never cropped (2026-12-15)
            imageView.contentMode = .scaleAspectFill
            imageView.clipsToBounds = true
            imageView.backgroundColor = Constants.Colors.lightGray
            imageView.translatesAutoresizingMaskIntoConstraints = false

            // Load image (already cached: at once, so a rebuild never flashes gray)
            if let cached = ImageService.shared.cachedImage(forKey: photo.url) {
                imageView.image = cached
            } else {
                ImageService.shared.loadImage(from: photo.url) { image in
                    DispatchQueue.main.async {
                        imageView.image = image
                    }
                }
            }

            containerView.addSubview(imageView)

            NSLayoutConstraint.activate([
                // Image constraints
                imageView.topAnchor.constraint(equalTo: containerView.topAnchor),
                imageView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
                imageView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor),
                imageView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor)
            ])

            // Attribution chip - only when a real person uploaded the photo.
            // Google/legacy-imported photos have no uploader name and get no chip.
            if let uploaderName = photo.uploadedByName, !uploaderName.isEmpty {
                let attributionLabel = UILabel()
                attributionLabel.text = "Photo by \(uploaderName)"
                attributionLabel.font = UIFont.systemFont(ofSize: 12, weight: .medium)
                attributionLabel.textColor = .white
                attributionLabel.backgroundColor = UIColor.black.withAlphaComponent(0.7)
                attributionLabel.layer.cornerRadius = 4
                attributionLabel.clipsToBounds = true
                attributionLabel.textAlignment = .center
                attributionLabel.translatesAutoresizingMaskIntoConstraints = false

                // Add padding to the label
                let paddingView = UIView()
                paddingView.backgroundColor = UIColor.black.withAlphaComponent(0.7)
                paddingView.layer.cornerRadius = 4
                paddingView.clipsToBounds = true
                paddingView.translatesAutoresizingMaskIntoConstraints = false

                paddingView.addSubview(attributionLabel)
                containerView.addSubview(paddingView)

                NSLayoutConstraint.activate([
                    paddingView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: 8),
                    paddingView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor, constant: -8),

                    attributionLabel.topAnchor.constraint(equalTo: paddingView.topAnchor, constant: 4),
                    attributionLabel.leadingAnchor.constraint(equalTo: paddingView.leadingAnchor, constant: 8),
                    attributionLabel.trailingAnchor.constraint(equalTo: paddingView.trailingAnchor, constant: -8),
                    attributionLabel.bottomAnchor.constraint(equalTo: paddingView.bottomAnchor, constant: -4)
                ])
            }

            // Like pill (bottom-right, mirrors the attribution pill) — only for
            // photos that have a server id to like against
            if let photoId = photo.photoId {
                let currentUserId = AuthService.shared.getUserId() ?? ""
                if photoLikeState[photoId] == nil {
                    photoLikeState[photoId] = (
                        liked: (photo.likes ?? []).contains(currentUserId),
                        count: photo.likesCount ?? photo.likes?.count ?? 0
                    )
                }
                let state = photoLikeState[photoId]!

                let likeButton = UIButton(type: .system)
                likeButton.backgroundColor = UIColor.black.withAlphaComponent(0.7)
                likeButton.layer.cornerRadius = 14
                likeButton.clipsToBounds = true
                likeButton.tintColor = .white
                likeButton.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
                likeButton.translatesAutoresizingMaskIntoConstraints = false
                likeButton.tag = index
                likeButton.addTarget(self, action: #selector(likeButtonTapped(_:)), for: .touchUpInside)
                applyLikeAppearance(to: likeButton, liked: state.liked, count: state.count)
                likeButtons[photoId] = likeButton

                containerView.addSubview(likeButton)
                NSLayoutConstraint.activate([
                    // Top-right: the bottom-right corner belongs to the place
                    // screen's "Add Photo" overlay button
                    likeButton.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -8),
                    likeButton.topAnchor.constraint(equalTo: containerView.topAnchor, constant: 8),
                    likeButton.heightAnchor.constraint(equalToConstant: 28)
                ])
            }
        }

        return containerView
    }

    // MARK: - Photo Likes

    /// Optimistic like state per photo id, seeded from the server data
    private var photoLikeState: [String: (liked: Bool, count: Int)] = [:]
    private var likeButtons: [String: UIButton] = [:]

    private func applyLikeAppearance(to button: UIButton, liked: Bool, count: Int) {
        let symbol = liked ? "heart.fill" : "heart"
        button.setImage(UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)), for: .normal)
        button.setTitle(count > 0 ? " \(count)" : "", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        button.tintColor = liked ? .systemRed : .white
    }

    @objc private func likeButtonTapped(_ sender: UIButton) {
        let index = sender.tag
        guard index < mediaItems.count,
              case .attributedPhoto(let photo) = mediaItems[index],
              let photoId = photo.photoId,
              var state = photoLikeState[photoId] else { return }

        // Optimistic toggle; the delegate persists it and refreshes on failure
        state.liked.toggle()
        state.count = max(0, state.count + (state.liked ? 1 : -1))
        photoLikeState[photoId] = state
        applyLikeAppearance(to: sender, liked: state.liked, count: state.count)

        delegate?.mediaCarouselView(self, didSetPhotoLiked: state.liked, photo: photo)
    }
    
    // MARK: - Clips

    /// Plays the clip on screen (if the page on screen is one), pauses the rest
    private func updateClipPlayback() {
        let visible = isPlaybackActive && window != nil
        for (index, clip) in clipViews {
            if visible && index == currentIndex { clip.play() } else { clip.pause() }
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateClipPlayback()
    }

    private func updateNavigationButtons() {
        let showButtons = mediaItems.count > 1
        previousButton.isHidden = !showButtons || currentIndex == 0
        nextButton.isHidden = !showButtons || currentIndex == mediaItems.count - 1
    }
    
    // MARK: - Actions
    
    @objc private func previousButtonTapped() {
        guard currentIndex > 0 else { return }
        landOnPhotoURL = nil
        scrollToPage(currentIndex - 1)
    }
    
    @objc private func nextButtonTapped() {
        guard currentIndex < mediaItems.count - 1 else { return }
        landOnPhotoURL = nil
        scrollToPage(currentIndex + 1)
    }
    
    @objc private func pageControlChanged() {
        scrollToPage(pageControl.currentPage)
    }
    
    @objc private func playButtonTapped(_ sender: UIButton) {
        let index = sender.tag
        guard index < mediaItems.count,
              case .video(_, let videoUrl) = mediaItems[index],
              let videoUrl = videoUrl else { return }
        
        delegate?.mediaCarouselView(self, didTapVideoAt: index, url: videoUrl)
    }
    
    @objc private func handleHover(_ gesture: UIHoverGestureRecognizer) {
        guard mediaItems.count > 1 else { return }
        
        switch gesture.state {
        case .began, .changed:
            showNavigationButtons()
        case .ended:
            hideNavigationButtons()
        default:
            break
        }
    }
    
    @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
        // A photo opens full screen (videos keep their play button)
        if mediaItems.indices.contains(currentIndex) {
            switch mediaItems[currentIndex] {
            case .photo, .attributedPhoto, .photoImage:
                delegate?.mediaCarouselView(self, didTapPhotoAt: currentIndex, items: mediaItems)
                return
            case .moment(let moment):
                delegate?.mediaCarouselView(self, didTapMoment: moment)
                return
            case .video:
                break
            }
        }
        guard mediaItems.count > 1 else { return }
        
        if previousButton.alpha == 0 {
            showNavigationButtons()
            hideNavigationButtonsAfterDelay()
        }
    }
    
    private func showNavigationButtons() {
        UIView.animate(withDuration: 0.2) {
            self.previousButton.alpha = self.currentIndex > 0 ? 1 : 0
            self.nextButton.alpha = self.currentIndex < self.mediaItems.count - 1 ? 1 : 0
        }
    }
    
    private func hideNavigationButtons() {
        UIView.animate(withDuration: 0.2) {
            self.previousButton.alpha = 0
            self.nextButton.alpha = 0
        }
    }
    
    private func hideNavigationButtonsAfterDelay() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            self?.hideNavigationButtons()
        }
    }
    
    /// Lands on the photo with this address (an "added a photo" activity
    /// opens the place on that photo, Wes 2026-12-15). Returns whether it's here.
    @discardableResult
    func show(photoURL: String) -> Bool {
        guard let index = index(ofPhoto: photoURL) else { return false }
        pendingPage = index
        layoutIfNeeded()
        applyPendingPage()
        return true
    }

    private func index(ofPhoto photoURL: String) -> Int? {
        let strip: (String) -> String = { $0.components(separatedBy: "?").first ?? $0 }
        let target = strip(photoURL)
        return mediaItems.firstIndex(where: { item in
            switch item {
            case .photo(let url): return url.map(strip) == target
            case .attributedPhoto(let photo): return strip(photo.url) == target
            default: return false
            }
        })
    }

    /// Hidden while the page waits for the photo it was opened for (the first
    /// build often holds the save's photos, in another order, without it), so
    /// nothing flickers past; it fades in already on that photo.
    private var isHeld = false

    func hold() {
        guard !isHeld else { return }
        isHeld = true
        scrollView.alpha = 0
        pageControl.alpha = 0
    }

    /// Show the strip again (landed on the photo, or gave up waiting).
    func revealIfHeld() {
        guard isHeld else { return }
        isHeld = false
        UIView.animate(withDuration: 0.2) {
            self.scrollView.alpha = 1
            self.pageControl.alpha = 1
        }
    }

    /// A page asked for before the carousel had its width
    private var pendingPage: Int?

    /// The photo the page was opened for ("uploaded a photo at…"). The place
    /// page rebuilds the strip several times as its data arrives (the save,
    /// the venue's library, its moments), and each rebuild returned to page 1
    /// (Wes, 2026-12-15: "still not bringing us to the new photo"). Kept until
    /// the person swipes or taps the arrows themselves.
    var landOnPhotoURL: String? {
        didSet {
            guard let target = landOnPhotoURL else { revealIfHeld(); return }
            // Not in the strip yet: keep it out of sight until it is
            if index(ofPhoto: target) == nil { hold() }
        }
    }

    private func applyPendingPage() {
        guard let page = pendingPage, bounds.width > 0 else { return }
        pendingPage = nil
        scrollView.setContentOffset(CGPoint(x: CGFloat(page) * bounds.width, y: 0), animated: false)
        currentIndex = page
        pageControl.currentPage = page
        updateNavigationButtons()
        updateClipPlayback()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        applyPendingPage()
    }

    private func scrollToPage(_ page: Int) {
        let xOffset = CGFloat(page) * bounds.width
        scrollView.setContentOffset(CGPoint(x: xOffset, y: 0), animated: true)
    }
}

// MARK: - UIScrollViewDelegate

extension MediaCarouselView: UIScrollViewDelegate {
    /// A swipe of their own: stop pulling them back to the opened photo
    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        landOnPhotoURL = nil
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let pageWidth = scrollView.bounds.width
        guard pageWidth > 0 else { return }
        
        let page = Int(round(scrollView.contentOffset.x / pageWidth))
        if page != currentIndex && page >= 0 && page < mediaItems.count {
            currentIndex = page
            pageControl.currentPage = page
            updateNavigationButtons()
            updateClipPlayback()
        }
    }
}

// MARK: - UIGestureRecognizerDelegate

extension MediaCarouselView: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        // Ensure touch.view is valid and is a UIView
        guard let touchView = touch.view as? UIView else {
            return false
        }
        
        // Don't handle tap on buttons
        if touchView is UIButton {
            return false
        }
        return true
    }
}

// MARK: - MediaItem

enum MediaItem {
    case photo(url: String?)
    case photoImage(image: UIImage)
    case video(thumbnailUrl: String?, videoUrl: String?)
    case attributedPhoto(photo: AttributedPhoto)
    /// A short clip: a Moment at the place, played muted in the carousel
    case moment(PlaceVideo)
}