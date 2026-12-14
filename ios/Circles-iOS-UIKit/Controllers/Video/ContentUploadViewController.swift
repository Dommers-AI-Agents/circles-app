import UIKit
import AVFoundation
import Photos
import CoreLocation

protocol ContentUploadDelegate: AnyObject {
    func contentUploadDidFinish(with moment: PlaceVideo)
    func contentUploadDidCancel()
}

class ContentUploadViewController: UIViewController {
    
    // MARK: - Properties
    weak var delegate: ContentUploadDelegate?
    /// The place picker opens with this typed in (a store's name)
    var suggestedPlaceName: String?
    private var selectedPlace: Place?
    private var pendingContent: ContentType?
    /// Followers unless they shared to something else last time (seeded in viewDidLoad)
    private var selectedVisibility: VideoVisibility = .followers
    /// The named Inner Circle list behind an Inner Circle moment, if one was picked.
    private var selectedAudienceListId: String?
    private var selectedTaggedUsers: [TaggedMomentUser] = []
    /// "Disappears after 24 hours" from the place picker
    private var selectedDisappearing = false
    private var shouldNavigateToMomentsOnSuccess = false // Flag to control navigation behavior
    
    // Background image processing
    private var originalImage: UIImage?
    private var processedImage: UIImage?
    private var isImageProcessingComplete = false
    /// Where and when the picked photo was taken (from its file), sent with
    /// the moment so the server knows the spot. Nil when the file had none.
    private var photoCoordinate: CLLocationCoordinate2D?
    private var photoTakenAt: Date?
    
    // MARK: - Shared Media Services
    private lazy var mediaCaptureService = MediaCaptureService()
    private let mediaProcessingService = MediaProcessingService.shared
    private let mediaStorageService = MediaStorageService.shared
    
    // MARK: - UI Elements
    private let titleLabel: UILabel = {
        let label = UILabel()
        label.text = "Share a Moment"
        label.font = .systemFont(ofSize: 28, weight: .bold)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let subtitleLabel: UILabel = {
        let label = UILabel()
        label.text = "Choose how to share your place experience"
        label.font = .systemFont(ofSize: 14)
        label.textColor = .secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let optionsStackView: UIStackView = {
        let stack = UIStackView()
        stack.axis = .vertical
        stack.distribution = .fillEqually
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()
    
    private let topRowStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.distribution = .fillEqually
        stack.spacing = 16
        return stack
    }()
    
    private let bottomRowStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.distribution = .fillEqually
        stack.spacing = 16
        return stack
    }()
    
    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        if MomentSharePreference.isOn {
            setupSimpleUI()
        } else {
            setupUI()
            createOptionButtons()
        }
        restoreLastAudience()
    }

    // MARK: - Remembered audience

    /// Open on the audience of their last moment. A remembered list that's
    /// gone falls back to Followers once the lists have loaded.
    private func restoreLastAudience() {
        guard let saved = AudienceMemory.load(.moment, userId: AuthService.shared.getUserId()),
              let visibility = VideoVisibility(rawValue: saved.tier),
              VideoVisibility.selectable.contains(visibility) else { return }
        selectedVisibility = visibility
        selectedAudienceListId = visibility == .innerCircle ? saved.listId : nil
        InnerCircleManager.shared.primeIfNeeded { [weak self] in
            DispatchQueue.main.async {
                guard let self, self.selectedVisibility == .innerCircle else { return }
                // An Inner Circle moment always names a list (never "anyone on
                // my lists"), so a missing list id counts as gone too
                let usable = InnerCircleManager.shared.usableLists.map(\.id)
                let current = AudienceMemory.Choice(tier: self.selectedVisibility.rawValue, listId: self.selectedAudienceListId)
                if self.selectedAudienceListId == nil || AudienceMemory.resolve(current, usableListIds: usable) == nil {
                    self.selectedVisibility = .followers
                    self.selectedAudienceListId = nil
                }
            }
        }
    }

    /// Every successful share ends here: remember its audience, then hand the
    /// moment on.
    /// `announce: false` when the link screen already announced this moment.
    private func finishUpload(with moment: PlaceVideo, announce: Bool = true) {
        AudienceMemory.save(AudienceMemory.Choice(tier: selectedVisibility.rawValue, listId: selectedAudienceListId),
                            for: .moment, userId: AuthService.shared.getUserId())
        // Every moment posted from this screen (home or profile) says so once;
        // the home feed merges its row right away instead of waiting for SSE.
        if announce {
            NotificationCenter.default.post(name: .momentUploaded, object: nil, userInfo: ["moment": moment])
        }
        delegate?.contentUploadDidFinish(with: moment)
    }
    
    // MARK: - Setup
    private func setupUI() {
        view.backgroundColor = .systemBackground
        title = "Share a Moment"
        
        // Navigation items - Add cancel button for easy exit
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )
        
        // Add subviews
        view.addSubview(titleLabel)
        view.addSubview(subtitleLabel)
        view.addSubview(optionsStackView)
        
        optionsStackView.addArrangedSubview(topRowStack)
        optionsStackView.addArrangedSubview(bottomRowStack)
        
        // Setup constraints
        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 32),
            titleLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            titleLabel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 12),
            subtitleLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            subtitleLabel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            
            optionsStackView.topAnchor.constraint(equalTo: subtitleLabel.bottomAnchor, constant: 40),
            optionsStackView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            optionsStackView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            optionsStackView.heightAnchor.constraint(equalToConstant: 320)
        ])
    }
    
    private func createOptionButtons() {
        // Record Video Option
        let recordVideoOption = createOptionButton(
            icon: "video.fill",
            title: "Record Video",
            subtitle: "15 sec max • Auto-compressed",
            color: .systemRed,
            action: #selector(recordVideoTapped)
        )
        
        // Link from Social Media Option (with recommended badge)
        let linkOption = createOptionButton(
            icon: "link.circle.fill",
            title: "Link from Social",
            subtitle: "TikTok • Instagram • YouTube",
            color: .systemPurple,
            action: #selector(linkFromSocialTapped),
            badge: "Recommended for Creators"
        )
        
        // Take Photo Option
        let takePhotoOption = createOptionButton(
            icon: "camera.fill",
            title: "Take Photo",
            subtitle: "Quick snapshot",
            color: .systemBlue,
            action: #selector(takePhotoTapped)
        )
        
        // Choose from Library Option
        let libraryOption = createOptionButton(
            icon: "photo.on.rectangle.angled",
            title: "Choose Photos",
            subtitle: "Up to 5 photos",
            color: .systemGreen,
            action: #selector(chooseFromLibraryTapped)
        )
        
        // Add to stacks
        topRowStack.addArrangedSubview(recordVideoOption)
        topRowStack.addArrangedSubview(linkOption)
        bottomRowStack.addArrangedSubview(takePhotoOption)
        bottomRowStack.addArrangedSubview(libraryOption)
    }
    
    private func createOptionButton(icon: String, title: String, subtitle: String, color: UIColor, action: Selector, badge: String? = nil) -> UIView {
        let container = UIView()
        container.backgroundColor = .secondarySystemBackground
        container.layer.cornerRadius = 16
        container.layer.borderWidth = 1
        container.layer.borderColor = UIColor.separator.cgColor
        
        let button = UIButton(type: .system)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addTarget(self, action: action, for: .touchUpInside)
        
        let iconImageView = UIImageView()
        iconImageView.image = UIImage(systemName: icon)
        iconImageView.tintColor = color
        iconImageView.contentMode = .scaleAspectFit
        iconImageView.translatesAutoresizingMaskIntoConstraints = false
        
        let titleLabel = UILabel()
        titleLabel.text = title
        titleLabel.font = .systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textAlignment = .center
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        
        let subtitleLabel = UILabel()
        subtitleLabel.text = subtitle
        subtitleLabel.font = .systemFont(ofSize: 11)
        subtitleLabel.textColor = .secondaryLabel
        subtitleLabel.textAlignment = .center
        subtitleLabel.numberOfLines = 2
        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false
        
        container.addSubview(iconImageView)
        container.addSubview(titleLabel)
        container.addSubview(subtitleLabel)
        container.addSubview(button)
        
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: container.topAnchor),
            button.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            button.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            button.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            
            iconImageView.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            iconImageView.topAnchor.constraint(equalTo: container.topAnchor, constant: 24),
            iconImageView.widthAnchor.constraint(equalToConstant: 40),
            iconImageView.heightAnchor.constraint(equalToConstant: 40),
            
            titleLabel.topAnchor.constraint(equalTo: iconImageView.bottomAnchor, constant: 12),
            titleLabel.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 8),
            titleLabel.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -8),
            
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 4),
            subtitleLabel.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 8),
            subtitleLabel.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -8)
        ])
        
        // Add badge if provided
        if let badge = badge {
            let badgeLabel = UILabel()
            badgeLabel.text = badge
            badgeLabel.font = .systemFont(ofSize: 9, weight: .bold)
            badgeLabel.textColor = .white
            badgeLabel.backgroundColor = .systemOrange
            badgeLabel.textAlignment = .center
            badgeLabel.layer.cornerRadius = 10
            badgeLabel.clipsToBounds = true
            badgeLabel.translatesAutoresizingMaskIntoConstraints = false
            
            container.addSubview(badgeLabel)
            NSLayoutConstraint.activate([
                badgeLabel.topAnchor.constraint(equalTo: container.topAnchor, constant: 8),
                badgeLabel.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -8),
                badgeLabel.heightAnchor.constraint(equalToConstant: 20),
                badgeLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 80)
            ])
            
            // Add padding
            badgeLabel.layoutMargins = UIEdgeInsets(top: 2, left: 8, bottom: 2, right: 8)
        }
        
        return container
    }
    
    // MARK: - Actions
    @objc private func cancelTapped() {
        Logger.debug("📸 User tapped cancel button - dismissing content upload")
        delegate?.contentUploadDidCancel()
        dismiss(animated: true)
    }
    
    // Privacy is now chosen on the place-picker (the bubble selector), so these
    // capture entry points no longer gate on an up-front privacy action sheet.
    @objc private func recordVideoTapped() {
        let videoRecordingVC = VideoRecordingViewController()
        videoRecordingVC.delegate = self
        videoRecordingVC.modalPresentationStyle = .fullScreen
        present(videoRecordingVC, animated: true)
    }

    @objc private func linkFromSocialTapped() {
        // The link flow posts directly (no place picker), so it keeps the
        // up-front privacy selection.
        showPrivacySelection { [weak self] in
            let linkInputVC = VideoLinkInputViewController()
            linkInputVC.delegate = self
            // The audience they just picked; the link screen used to post
            // every link moment as public regardless
            linkInputVC.visibility = self?.selectedVisibility ?? .followers
            linkInputVC.audienceListId = self?.selectedAudienceListId
            let nav = UINavigationController(rootViewController: linkInputVC)
            nav.modalPresentationStyle = .fullScreen
            self?.present(nav, animated: true)
        }
    }

    @objc private func takePhotoTapped() {
        mediaCaptureService.delegate = self
        mediaCaptureService.presentCamera(from: self, for: .photo)
    }

    @objc private func chooseFromLibraryTapped() {
        mediaCaptureService.delegate = self
        mediaCaptureService.presentPhotoLibrary(from: self, for: .both) // Allow both photos and videos
    }

    @objc private func choosePhotoTapped() {
        mediaCaptureService.delegate = self
        mediaCaptureService.presentPhotoLibrary(from: self, for: .photo)
    }

    @objc private func chooseVideoTapped() {
        mediaCaptureService.delegate = self
        mediaCaptureService.presentPhotoLibrary(from: self, for: .video)
    }
    
    // MARK: - Legacy Methods Removed
    // presentPhotoPicker() and checkPhotoLibraryPermission() methods removed
    // Now using shared MediaCaptureService for unified media handling
    
    private func showErrorAlert(_ message: String) {
        // Dismiss any presented view controller first
        if let presented = self.presentedViewController {
            Logger.debug("⚠️ ContentUpload: Dismissing \(type(of: presented)) before showing error: \(message)")
            presented.dismiss(animated: false) { [weak self] in
                self?.presentErrorAlertAfterDismissal(message)
            }
        } else {
            presentErrorAlertAfterDismissal(message)
        }
    }
    
    private func presentErrorAlertAfterDismissal(_ message: String) {
        // Double-check we're still in the view hierarchy
        guard self.view.window != nil else {
            Logger.debug("⚠️ ContentUpload: View not in window hierarchy, skipping alert: \(message)")
            return
        }
        
        let alert = UIAlertController(title: "Oops", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
    
    /// The link flow's audience sheet: every tier plus one row per named
    /// Inner Circle list, the same audiences the place picker offers.
    private func showPrivacySelection(completion: @escaping () -> Void) {
        InnerCircleManager.shared.primeIfNeeded { [weak self] in
            DispatchQueue.main.async { self?.presentPrivacySheet(completion: completion) }
        }
    }

    private func presentPrivacySheet(completion: @escaping () -> Void) {
        let choices = MomentAudienceChoices.choices(lists: InnerCircleManager.shared.usableLists,
                                                    current: selectedVisibility,
                                                    currentListId: selectedAudienceListId)
        let actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] =
            choices.map { choice in
                let mark = choice.isSelected ? "✓ " : ""
                return ("\(mark)\(choice.title) — \(choice.subtitle)", .default, { [weak self] in
                    self?.selectedVisibility = choice.visibility
                    self?.selectedAudienceListId = choice.listId
                    completion()
                })
            }
        AlertPresenter.showActionSheet(title: "Who can see this moment?",
                                       message: "Choose who can view your moment",
                                       actions: actions, from: self)
    }
    
    private func handleQuotaError() {
        let alert = UIAlertController(
            title: "Monthly Limit Reached",
            message: "You've reached your monthly video upload limit.\n\nFree users: 5 videos/month\nPremium users: 50 videos/month\n\nYour quota resets at the beginning of next month.",
            preferredStyle: .alert
        )
        
        alert.addAction(UIAlertAction(title: "Upgrade to Premium", style: .default) { _ in
            // Navigate to subscription screen
            if let tabBarController = self.presentingViewController as? UITabBarController {
                self.dismiss(animated: true) {
                    // Switch to profile tab (index 3 - Profile is the 4th tab, but arrays are 0-indexed)
                    tabBarController.selectedIndex = 3
                    
                    // Navigate to subscription view
                    if let navController = tabBarController.viewControllers?[3] as? UINavigationController,
                       let profileVC = navController.viewControllers.first as? ProfileViewController {
                        // Use a small delay to ensure the tab switch animation completes
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            let subscriptionVC = SubscriptionViewController()
                            navController.pushViewController(subscriptionVC, animated: true)
                        }
                    }
                }
            }
        })
        
        alert.addAction(UIAlertAction(title: "OK", style: .cancel))
        present(alert, animated: true)
    }
}

// MARK: - Simple layout (MomentSharePreference, Wes 2026-12-14)
//
// "It's hard to read what the user should do. Maybe just photo or video for
// the buttons with social media link being a different entry point."
// The three steps are spelled out at the top; two cards, Photo and Video,
// each with its two ways in (camera or library); the social link sits apart
// at the bottom as its own smaller way in. The old four cards stay as the
// fallback when the switch is off.
extension ContentUploadViewController {
    fileprivate func setupSimpleUI() {
        view.backgroundColor = .systemBackground
        title = "Share a Moment"
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))

        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        let heading = UILabel()
        heading.text = "What are you sharing?"
        heading.font = .systemFont(ofSize: 26, weight: .bold)
        heading.numberOfLines = 0
        stack.addArrangedSubview(heading)
        stack.setCustomSpacing(10, after: heading)

        let steps = Self.stepsRow()
        stack.addArrangedSubview(steps)
        stack.setCustomSpacing(24, after: steps)

        stack.addArrangedSubview(simpleCard(
            symbol: "camera.fill", tint: .systemBlue, title: "Photo", detail: "A picture from the place",
            actions: [("Take Photo", "camera", true, #selector(takePhotoTapped)),
                      ("Choose Photo", "photo.on.rectangle", false, #selector(choosePhotoTapped))]))
        stack.addArrangedSubview(simpleCard(
            symbol: "video.fill", tint: .systemRed, title: "Video", detail: "Up to 15 seconds",
            actions: [("Record Video", "record.circle", true, #selector(recordVideoTapped)),
                      ("Choose Video", "film", false, #selector(chooseVideoTapped))]))

        // The social link: a different way in, set apart below the two cards
        let divider = Self.orDivider()
        stack.setCustomSpacing(28, after: stack.arrangedSubviews.last!)
        stack.addArrangedSubview(divider)
        stack.setCustomSpacing(12, after: divider)
        let link = UIButton.cardButton(title: "Share a link instead",
                                       subtitle: "Already posted it on TikTok, Instagram or YouTube?",
                                       systemName: "link")
        link.addTarget(self, action: #selector(linkFromSocialTapped), for: .touchUpInside)
        link.accessibilityLabel = "Share a link from TikTok, Instagram or YouTube"
        stack.addArrangedSubview(link)

        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -32)
        ])
    }

    /// "1 Photo or video  ›  2 The place  ›  3 Tag friends, post": step 1 lit.
    fileprivate static func stepsRow() -> UIView {
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 6
        row.alignment = .center
        let steps = ["Photo or video", "The place", "Tag friends, post"]
        for (i, text) in steps.enumerated() {
            let current = i == 0
            let number = UILabel()
            number.text = "\(i + 1)"
            number.font = .systemFont(ofSize: 12, weight: .bold)
            number.textAlignment = .center
            number.textColor = current ? .white : .secondaryLabel
            number.backgroundColor = current ? Constants.Colors.primary : .tertiarySystemFill
            number.layer.cornerRadius = 10
            number.clipsToBounds = true
            number.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([number.widthAnchor.constraint(equalToConstant: 20), number.heightAnchor.constraint(equalToConstant: 20)])
            let label = UILabel()
            label.text = text
            label.font = .systemFont(ofSize: 13, weight: current ? .semibold : .regular)
            label.textColor = current ? .label : .secondaryLabel
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            label.setContentHuggingPriority(.required, for: .horizontal)
            row.addArrangedSubview(number)
            row.addArrangedSubview(label)
            row.setCustomSpacing(4, after: number)
            if i < steps.count - 1 {
                let arrow = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .semibold)))
                arrow.tintColor = .tertiaryLabel
                arrow.setContentHuggingPriority(.required, for: .horizontal)
                row.addArrangedSubview(arrow)
            }
        }
        // Packed to the left: the spacer takes whatever width is left over
        let spacer = UIView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        row.addArrangedSubview(spacer)
        row.isAccessibilityElement = true
        row.accessibilityLabel = "Step 1 of 3: pick a photo or video. Then the place, then tag friends and post."
        return row
    }

    /// A Photo or Video card: icon, title, one line, and its two buttons.
    fileprivate func simpleCard(symbol: String, tint: UIColor, title: String, detail: String,
                                actions: [(String, String, Bool, Selector)]) -> UIView {
        let card = UIView()
        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 18
        card.layer.cornerCurve = .continuous

        let icon = UIImageView(image: UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold)))
        icon.tintColor = tint
        icon.contentMode = .center
        icon.backgroundColor = tint.withAlphaComponent(0.15)
        icon.layer.cornerRadius = 12
        icon.translatesAutoresizingMaskIntoConstraints = false

        let titleLabel = UILabel()
        titleLabel.text = title
        titleLabel.font = .systemFont(ofSize: 20, weight: .bold)
        let detailLabel = UILabel()
        detailLabel.text = detail
        detailLabel.font = .systemFont(ofSize: 14)
        detailLabel.textColor = .secondaryLabel
        let words = UIStackView(arrangedSubviews: [titleLabel, detailLabel])
        words.axis = .vertical
        words.spacing = 2
        words.translatesAutoresizingMaskIntoConstraints = false

        let buttons = UIStackView()
        buttons.axis = .horizontal
        buttons.spacing = 10
        buttons.distribution = .fillEqually
        buttons.translatesAutoresizingMaskIntoConstraints = false
        for (label, symbol, filled, action) in actions {
            let b = UIButton.capsuleButton(title: label, systemName: symbol, filled: filled)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.addTarget(self, action: action, for: .touchUpInside)
            buttons.addArrangedSubview(b)
        }

        [icon, words, buttons].forEach { card.addSubview($0) }
        NSLayoutConstraint.activate([
            icon.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            icon.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            icon.widthAnchor.constraint(equalToConstant: 48),
            icon.heightAnchor.constraint(equalToConstant: 48),
            words.centerYAnchor.constraint(equalTo: icon.centerYAnchor),
            words.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 14),
            words.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            buttons.topAnchor.constraint(equalTo: icon.bottomAnchor, constant: 16),
            buttons.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            buttons.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            buttons.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
        return card
    }

    /// A thin line with "or" in the middle.
    fileprivate static func orDivider() -> UIView {
        let left = UIView(); left.backgroundColor = .separator
        let right = UIView(); right.backgroundColor = .separator
        let word = UILabel()
        word.text = "or"
        word.font = .systemFont(ofSize: 13, weight: .medium)
        word.textColor = .secondaryLabel
        word.setContentHuggingPriority(.required, for: .horizontal)
        let row = UIStackView(arrangedSubviews: [left, word, right])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        left.translatesAutoresizingMaskIntoConstraints = false
        right.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            left.heightAnchor.constraint(equalToConstant: 1),
            right.heightAnchor.constraint(equalToConstant: 1),
            left.widthAnchor.constraint(equalTo: right.widthAnchor)
        ])
        return row
    }
}

// MARK: - MediaCaptureServiceDelegate (Unified Media Handling)
extension ContentUploadViewController: MediaCaptureServiceDelegate {
    func mediaCaptureService(_ service: MediaCaptureService, didCapture media: CapturedMedia) {
        photoCoordinate = media.coordinate
        photoTakenAt = media.takenAt
        switch media.type {
        case .photo(let image):
            // Use shared MediaProcessingService for consistent processing
            processImageUsingSharedService(image)
        case .video(let videoURL):
            // Use shared MediaProcessingService for consistent processing  
            processVideoUsingSharedService(at: videoURL)
        }
    }
    
    func mediaCaptureService(_ service: MediaCaptureService, didFailWithError error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.showError(error)
        }
    }
    
    func mediaCaptureServiceDidCancel(_ service: MediaCaptureService) {
        // User cancelled - no action needed
    }
    
    // MARK: - Unified Media Processing (Using Shared Services)
    
    private func processImageUsingSharedService(_ image: UIImage) {
        Logger.debug("📸 Using shared MediaProcessingService for image processing...")
        
        // Store original image
        self.originalImage = image
        
        // Start place selection immediately with original image
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let originalImage = self.originalImage else { return }
            let content = ContentType.photo(originalImage)
            self.showPlaceSelection(for: content)
        }
        
        // Use MediaProcessingService for consistent compression (same as PlaceDetailViewController)
        mediaProcessingService.processPhoto(image) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let processedPhoto):
                    // Store processed image and mark processing as complete
                    self?.processedImage = processedPhoto.image
                    self?.isImageProcessingComplete = true
                    Logger.debug("✅ Image processing complete using shared service")
                case .failure(let error):
                    Logger.debug("❌ Image processing failed: \(error)")
                    self?.showError(error)
                }
            }
        }
    }
    
    private func processVideoUsingSharedService(at url: URL) {
        Logger.debug("🎥 Using shared MediaProcessingService for video processing...")
        
        // Use MediaProcessingService for consistent compression (same as PlaceDetailViewController)
        mediaProcessingService.processVideo(at: url) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let processedVideo):
                    // Create a ContentType.video with processed data
                    let content = ContentType.video(processedVideo.url)
                    self?.showPlaceSelection(for: content)
                    Logger.debug("✅ Video processing complete using shared service")
                case .failure(let error):
                    Logger.debug("❌ Video processing failed: \(error)")
                    self?.showError(error)
                }
            }
        }
    }
    
    private func processImage(_ image: UIImage) {
        Logger.debug("📸 Starting image processing in background...")
        
        // Store original image
        self.originalImage = image
        
        // Start place selection immediately with original image
        self.startUploadAndShowPlaceSelection(for: .photo(image))
        
        // Process image in background
        self.processImageInBackground(image)
    }
    
    private func processImageInBackground(_ image: UIImage) {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let strongSelf = self else { return }
            
            // Resize and compress image
            let resizedImage = image.resized(to: CGSize(width: 1080, height: 1080))
            
            guard let compressedData = resizedImage.jpegData(compressionQuality: 0.7),
                  let compressedImage = UIImage(data: compressedData) else {
                Logger.debug("⚠️ Background image processing failed, will use original")
                return
            }
            
            DispatchQueue.main.async {
                strongSelf.processedImage = compressedImage
                strongSelf.isImageProcessingComplete = true
                Logger.debug("📸 Background image processing completed")
            }
        }
    }
    
    
    private func processVideo(at url: URL) {
        // Show compression progress
        let loadingAlert = AlertPresenter.showLoading(message: "Compressing video...", from: self)
        
        // Use aggressive compression for moments (15 sec, 720p, 500kbps)
        VideoCompressionService.shared.compressVideo(
            inputURL: url,
            quality: .preview, // Use preview quality for aggressive compression
            progress: { _ in }
        ) { [weak self] result in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    // Add small delay to avoid presentation conflict
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                        switch result {
                        case .success(let compressed):
                            // Start upload immediately while user selects place
                            self?.startUploadAndShowPlaceSelection(for: .video(compressed.url))
                        case .failure(let error):
                            self?.showErrorAlert(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        }
    }
    
    
    private func showPlaceSelection(for content: ContentType) {
        self.pendingContent = content
        let picker = MomentPlacePickerViewController(initialVisibility: selectedVisibility,
                                                     initialAudienceListId: selectedAudienceListId)
        picker.delegate = self
        picker.initialQuery = suggestedPlaceName
        let nav = UINavigationController(rootViewController: picker)
        present(nav, animated: true)
    }

    private func startUploadAndShowPlaceSelection(for content: ContentType) {
        // Show place selection UI immediately (check-in style, with the
        // privacy bubble on top)
        let placeSearchVC = MomentPlacePickerViewController(initialVisibility: selectedVisibility,
                                                     initialAudienceListId: selectedAudienceListId)
        placeSearchVC.delegate = self
        placeSearchVC.initialQuery = suggestedPlaceName

        // Store content for upload completion
        self.pendingContent = content

        // Present place search
        let nav = UINavigationController(rootViewController: placeSearchVC)
        
        // Add loading indicator to show upload is happening
        let uploadIndicator = UIActivityIndicatorView(style: .medium)
        uploadIndicator.startAnimating()
        let uploadLabel = UILabel()
        uploadLabel.text = "Uploading in background..."
        uploadLabel.font = .systemFont(ofSize: 12)
        uploadLabel.textColor = .secondaryLabel
        
        let stackView = UIStackView(arrangedSubviews: [uploadIndicator, uploadLabel])
        stackView.axis = .horizontal
        stackView.spacing = 8
        stackView.alignment = .center
        
        placeSearchVC.navigationItem.titleView = stackView
        
        present(nav, animated: true)
        
        // Start upload in background (will complete when place is selected)
        // The actual upload will happen when place is selected in didSelectPlace delegate
    }
}

// MARK: - Content Type
enum ContentType {
    case video(URL)
    case photo(UIImage)
    case carousel([UIImage])
    case embedded(PlaceVideo)
}

// MARK: - VideoRecordingDelegate
extension ContentUploadViewController: VideoRecordingDelegate {
    func videoRecordingDidFinish(with url: URL, place: Place?) {
        // Since we removed place selection from VideoRecordingViewController,
        // place will always be nil - process video and show place selection
        processVideo(at: url)
    }
    
    func videoRecordingDidCancel() {
        // User cancelled recording
    }
}

// MARK: - VideoLinkInputDelegate
extension ContentUploadViewController: VideoLinkInputDelegate {
    func videoLinkInputDidFinish(with video: PlaceVideo) {
        finishUpload(with: video, announce: false)
        dismiss(animated: true)
    }
    
    func videoLinkInputDidCancel() {
        // User cancelled link input
    }
}

// MARK: - MomentPlacePickerDelegate
extension ContentUploadViewController: MomentPlacePickerDelegate {
    func momentPlacePicker(_ picker: MomentPlacePickerViewController, didSelect place: Place, visibility: VideoVisibility, audienceListId: String?, taggedUsers: [TaggedMomentUser],
                           disappearing: Bool) {
        guard let content = pendingContent else { return }
        selectedVisibility = visibility
        selectedAudienceListId = visibility == .innerCircle ? audienceListId : nil
        selectedTaggedUsers = taggedUsers
        selectedDisappearing = disappearing
        selectedPlace = place
        pendingContent = nil
        if let presentedVC = presentedViewController {
            presentedVC.dismiss(animated: true) { [weak self] in
                self?.showProcessingAndUpload(content: content, place: place)
            }
        } else {
            showProcessingAndUpload(content: content, place: place)
        }
    }
}

// MARK: - PlaceSearchDelegate
extension ContentUploadViewController: PlaceSearchDelegate {
    func didSelectExistingPlace(_ place: Place) {
        guard let content = pendingContent else { return }
        
        // Store the selected place
        self.selectedPlace = place
        
        // Dismiss place search first, then start upload
        if let presentedVC = presentedViewController {
            presentedVC.dismiss(animated: true) { [weak self] in
                // Now that place search is dismissed, show processing and upload
                self?.showProcessingAndUpload(content: content, place: place)
            }
        } else {
            // Fallback if somehow not presented
            showProcessingAndUpload(content: content, place: place)
        }
        
        // Clear pending content
        pendingContent = nil
    }
    
    func didSelectPlace(name: String, address: String, coordinate: CLLocationCoordinate2D, phone: String?, website: String?, category: String?, description: String?) {
        guard let content = pendingContent else { return }
        
        // Create a place object
        let location = GeoLocation(
            type: "Point",
            coordinates: [coordinate.longitude, coordinate.latitude]
        )
        
        // Map category string to PlaceCategory enum
        let placeCategory: PlaceCategory
        if let category = category {
            switch category.lowercased() {
            case "restaurant": placeCategory = .restaurant
            case "cafe": placeCategory = .cafe
            case "bar": placeCategory = .bar
            case "hotel": placeCategory = .hotel
            case "retail": placeCategory = .retail
            case "service": placeCategory = .service
            case "attraction": placeCategory = .attraction
            default: placeCategory = .other
            }
        } else {
            placeCategory = .other
        }
        
        let place = Place(
            id: UUID().uuidString,
            name: name,
            description: description,
            address: address,
            location: location,
            website: website,
            phone: phone,
            googlePlaceId: nil,
            photos: nil,
            videos: nil,
            category: placeCategory,
            customCategoryId: nil,
            subcategory: nil,
            rating: nil,
            userRatingsTotal: nil,
            notes: nil,
            privateNotes: nil,
            publicNotes: nil,
            tags: nil,
            reviews: nil,
            openingHours: nil,
            priceLevel: nil,
            likes: nil,
            likesCount: nil,
            commentsCount: nil,
            circleId: "",
            addedBy: AuthService.shared.getUserId() ?? "",
            addedByUser: nil,
            privacy: .public,
            createdAt: Date(),
            updatedAt: Date(),
            isNew: nil
        )
        
        // Store the selected place
        self.selectedPlace = place
        
        // Dismiss place search first, then start upload
        if let presentedVC = presentedViewController {
            presentedVC.dismiss(animated: true) { [weak self] in
                // Now that place search is dismissed, show processing and upload
                self?.showProcessingAndUpload(content: content, place: place)
            }
        } else {
            // Fallback if somehow not presented
            showProcessingAndUpload(content: content, place: place)
        }
        
        // Clear pending content
        pendingContent = nil
    }
    
    private func showProcessingAndUpload(content: ContentType, place: Place) {
        // Show a better processing view with place name
        let message = "Adding your moment to \(place.name)..."
        let loadingAlert = AlertPresenter.showLoading(message: message, from: self)
        
        // Set flag to navigate to moments on success
        shouldNavigateToMomentsOnSuccess = true
        
        // Start the actual upload
        uploadContent(content, for: place, withLoadingAlert: loadingAlert)
    }
    
    private func uploadContent(_ content: ContentType, for place: Place, withLoadingAlert loadingAlert: UIAlertController) {
        switch content {
        case .photo(let image):
            uploadPhoto(image, for: place, loadingAlert: loadingAlert)
        case .video(let url):
            uploadVideo(at: url, for: place, loadingAlert: loadingAlert)
        case .carousel(let images):
            uploadCarousel(images, for: place, loadingAlert: loadingAlert)
        case .embedded(let video):
            // Embedded video already created
            loadingAlert.dismiss(animated: true) {
                if self.shouldNavigateToMomentsOnSuccess {
                    self.navigateToMomentsTab(with: video)
                } else {
                    self.finishUpload(with: video)
                    self.dismiss(animated: true)
                }
            }
        }
    }
    
    private func uploadContent(_ content: ContentType, for place: Place) {
        // Use the same nice feedback as showProcessingAndUpload for consistency
        let message = "Adding your moment to \(place.name)..."
        let loadingAlert = AlertPresenter.showLoading(message: message, from: self)
        
        // Set navigation flag for consistency with home page flow
        shouldNavigateToMomentsOnSuccess = true
        
        switch content {
        case .photo(let image):
            uploadPhoto(image, for: place, loadingAlert: loadingAlert)
        case .video(let url):
            uploadVideo(at: url, for: place, loadingAlert: loadingAlert)
        case .carousel(let images):
            uploadCarousel(images, for: place, loadingAlert: loadingAlert)
        case .embedded(let video):
            // Embedded video already created
            loadingAlert.dismiss(animated: true) {
                self.finishUpload(with: video)
                self.dismiss(animated: true)
            }
        }
    }
    
    private func navigateToMomentsTab(with moment: PlaceVideo) {
        // Notify delegate first
        self.finishUpload(with: moment)
        
        // Dismiss this controller and navigate to moments
        self.dismiss(animated: true) { [weak self] in
            // Find the tab bar controller
            if let windowScene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
               let window = windowScene.windows.first,
               let tabBarController = window.rootViewController as? UITabBarController {
                
                // Switch to home tab (index 0)
                tabBarController.selectedIndex = 0
                
                // If the home view controller is a navigation controller with CirclesHomeViewController
                if let navController = tabBarController.viewControllers?[0] as? UINavigationController,
                   let homeVC = navController.viewControllers.first as? CirclesHomeViewController {
                    // Ensure we're showing the Moments tab
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                        // This will trigger the moments tab to be selected
                        homeVC.contentSegmentedControl.selectedSegmentIndex = HomeContentSegment.moments.rawValue
                        homeVC.contentSegmentChanged()
                    }
                }
            }
        }
    }
    
    private func uploadPhoto(_ image: UIImage, for place: Place, loadingAlert: UIAlertController) {
        // Use processed image if available, otherwise use original
        let imageToUpload = isImageProcessingComplete ? (processedImage ?? image) : image
        Logger.debug("📸 Using \(isImageProcessingComplete ? "processed" : "original") image for upload")
        
        // Convert image to JPEG data
        guard let imageData = imageToUpload.jpegData(compressionQuality: 0.7) else {
            loadingAlert.dismiss(animated: true) {
                self.showErrorAlert("Failed to process image")
            }
            return
        }
        
        // Check if this is a new place (not from existing places)
        let isNewPlace = place.circleId?.isEmpty ?? true
        
        // Prepare request body
        var body: [String: Any] = [
            "placeId": place.id,
            "placeName": place.name,
            "title": place.name,
            "description": "",
            "visibility": selectedVisibility.rawValue,
            "audienceListId": selectedAudienceListId ?? NSNull(),
            "tags": [],
            "taggedUserIds": selectedTaggedUsers.map { $0.id },
            "disappearing": selectedDisappearing,
            "contentType": "photo",
            "fileSize": imageData.count,
            "duration": 0,
            "isNewPlace": isNewPlace
        ]

        // Where and when the file said it was taken (the JPEG above carries none)
        if let spot = photoCoordinate {
            body["lat"] = spot.latitude
            body["lng"] = spot.longitude
        }
        if let takenAt = photoTakenAt {
            body["takenAt"] = ISO8601DateFormatter().string(from: takenAt)
        }
        
        // Add place creation data if it's a new place
        if isNewPlace {
            body["placeAddress"] = place.address ?? ""
            body["placeCoordinates"] = place.location?.coordinates ?? []
            body["placeCategory"] = place.category.rawValue
            body["placeDescription"] = place.description ?? ""
            body["placePhone"] = place.phone ?? ""
            body["placeWebsite"] = place.website ?? ""
            // The venue's Google id, so the new save links to its one venue
            if let googlePlaceId = place.googlePlaceId, !googlePlaceId.isEmpty {
                body["placeGooglePlaceId"] = googlePlaceId
            }
        }
        
        // Initiate upload
        APIService.shared.request(
            endpoint: "videos/upload/initiate",
            method: .post,
            body: body
        ) { [weak self] (result: Result<UploadInitiateResponse, APIError>) in
            switch result {
            case .success(let response):
                if response.success, let data = response.data {
                    // Upload image to signed URL
                    self?.uploadImageToStorage(
                        imageData: imageData,
                        uploadUrl: data.uploadUrls.thumbnail,
                        videoId: data.videoId,
                        storagePaths: data.storagePaths,
                        place: place,
                        loadingAlert: loadingAlert
                    )
                } else {
                    DispatchQueue.main.async {
                        loadingAlert.dismiss(animated: true) {
                            self?.showErrorAlert("Failed to initiate upload")
                        }
                    }
                }
                
            case .failure(let error):
                DispatchQueue.main.async {
                    loadingAlert.dismiss(animated: true) {
                        // Check if it's a quota error
                        if error.localizedDescription.lowercased().contains("quota") {
                            self?.handleQuotaError()
                        } else {
                            self?.showErrorAlert(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        }
    }
    
    private func uploadVideo(at url: URL, for place: Place, loadingAlert: UIAlertController) {
        // Get video file size and duration
        let asset = AVAsset(url: url)
        let duration = CMTimeGetSeconds(asset.duration)
        
        // Get file size
        let fileSize: Int
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            fileSize = attributes[.size] as? Int ?? 0
        } catch {
            fileSize = 0
        }
        
        // Read video data
        guard let videoData = try? Data(contentsOf: url) else {
            loadingAlert.dismiss(animated: true) {
                self.showErrorAlert("Failed to read video file")
            }
            return
        }
        
        // Generate thumbnail
        Logger.debug("🎬 Generating thumbnail for video at URL: \(url.lastPathComponent)")
        let imageGenerator = AVAssetImageGenerator(asset: asset)
        imageGenerator.appliesPreferredTrackTransform = true
        let time = CMTimeMake(value: 1, timescale: 2) // Get frame at 0.5 seconds
        
        var thumbnailData: Data?
        do {
            let cgImage = try imageGenerator.copyCGImage(at: time, actualTime: nil)
            let thumbnail = UIImage(cgImage: cgImage)
            thumbnailData = thumbnail.jpegData(compressionQuality: 0.7)
            let thumbnailSize = thumbnailData?.count ?? 0
            Logger.debug("✅ Thumbnail generated successfully - Size: \(thumbnailSize) bytes")
            Logger.debug("   - Image dimensions: \(thumbnail.size)")
            
            // Add unique identifier to verify uniqueness
            let uniqueId = UUID().uuidString.prefix(8)
            Logger.debug("   - Thumbnail unique ID: \(uniqueId)")
        } catch {
            Logger.debug("❌ Failed to generate thumbnail: \(error)")
        }
        
        // Check if this is a new place (not from existing places)
        let isNewPlace = place.circleId?.isEmpty ?? true
        
        // Prepare request body
        var body: [String: Any] = [
            "placeId": place.id,
            "placeName": place.name,
            "title": "Moment at \(place.name)",
            "description": "",
            "visibility": selectedVisibility.rawValue,
            "audienceListId": selectedAudienceListId ?? NSNull(),
            "tags": [],
            "taggedUserIds": selectedTaggedUsers.map { $0.id },
            "disappearing": selectedDisappearing,
            "contentType": "video",
            "fileSize": fileSize,
            "duration": duration,
            "isNewPlace": isNewPlace
        ]
        
        // Add place creation data if it's a new place
        if isNewPlace {
            body["placeAddress"] = place.address ?? ""
            body["placeCoordinates"] = place.location?.coordinates ?? []
            body["placeCategory"] = place.category.rawValue
            body["placeDescription"] = place.description ?? ""
            body["placePhone"] = place.phone ?? ""
            body["placeWebsite"] = place.website ?? ""
            // The venue's Google id, so the new save links to its one venue
            if let googlePlaceId = place.googlePlaceId, !googlePlaceId.isEmpty {
                body["placeGooglePlaceId"] = googlePlaceId
            }
        }
        
        // Initiate upload
        APIService.shared.request(
            endpoint: "videos/upload/initiate",
            method: .post,
            body: body
        ) { [weak self] (result: Result<UploadInitiateResponse, APIError>) in
            switch result {
            case .success(let response):
                if response.success, let data = response.data {
                    // Upload video files to storage
                    self?.uploadVideoFiles(
                        videoData: videoData,
                        thumbnailData: thumbnailData,
                        videoId: data.videoId,
                        uploadUrls: data.uploadUrls,
                        storagePaths: data.storagePaths,
                        originalSize: fileSize,
                        place: place,
                        loadingAlert: loadingAlert
                    )
                } else {
                    DispatchQueue.main.async {
                        loadingAlert.dismiss(animated: true) {
                            self?.showErrorAlert("Failed to initiate video upload")
                        }
                    }
                }
                
            case .failure(let error):
                DispatchQueue.main.async {
                    loadingAlert.dismiss(animated: true) {
                        // Check if it's a quota error
                        if error.localizedDescription.lowercased().contains("quota") {
                            self?.handleQuotaError()
                        } else {
                            self?.showErrorAlert(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        }
    }
    
    private func uploadVideoFiles(
        videoData: Data,
        thumbnailData: Data?,
        videoId: String,
        uploadUrls: UploadInitiateResponse.UploadUrls,
        storagePaths: UploadInitiateResponse.StoragePaths,
        originalSize: Int,
        place: Place,
        loadingAlert: UIAlertController
    ) {
        let group = DispatchGroup()
        var uploadErrors: [Error] = []
        
        // Upload video file
        if let videoUrl = uploadUrls.video {
            group.enter()
            uploadFile(data: videoData, to: videoUrl, contentType: "video/mp4") { error in
                if let error = error {
                    uploadErrors.append(error)
                }
                group.leave()
            }
        }
        
        // Upload thumbnail if available
        if let thumbnailData = thumbnailData {
            Logger.debug("📤 Uploading thumbnail - Size: \(thumbnailData.count) bytes")
            Logger.debug("   - Upload URL: \(uploadUrls.thumbnail.suffix(100))")
            group.enter()
            uploadFile(data: thumbnailData, to: uploadUrls.thumbnail, contentType: "image/jpeg") { error in
                if let error = error {
                    Logger.debug("❌ Thumbnail upload failed: \(error)")
                    uploadErrors.append(error)
                } else {
                    Logger.debug("✅ Thumbnail uploaded successfully")
                }
                group.leave()
            }
        } else {
            Logger.debug("⚠️ No thumbnail data available for upload")
        }
        
        // Wait for all uploads to complete
        group.notify(queue: .main) { [weak self] in
            if !uploadErrors.isEmpty {
                loadingAlert.dismiss(animated: true) {
                    self?.showErrorAlert("Failed to upload video files")
                }
            } else {
                // Complete the upload
                self?.completeVideoUpload(
                    videoId: videoId,
                    storagePaths: storagePaths,
                    originalSize: originalSize,
                    place: place,
                    loadingAlert: loadingAlert
                )
            }
        }
    }
    
    private func uploadFile(data: Data, to urlString: String, contentType: String, completion: @escaping (Error?) -> Void) {
        guard let url = URL(string: urlString) else {
            completion(NSError(domain: "ContentUpload", code: -1, userInfo: [NSLocalizedDescriptionKey: "Invalid URL"]))
            return
        }
        
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        
        URLSession.shared.dataTask(with: request) { _, response, error in
            if let error = error {
                completion(error)
            } else if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode >= 400 {
                let error = NSError(domain: "ContentUpload", code: httpResponse.statusCode, userInfo: [NSLocalizedDescriptionKey: "Upload failed with status \(httpResponse.statusCode)"])
                completion(error)
            } else {
                completion(nil)
            }
        }.resume()
    }
    
    private func completeVideoUpload(
        videoId: String,
        storagePaths: UploadInitiateResponse.StoragePaths,
        originalSize: Int,
        place: Place,
        loadingAlert: UIAlertController
    ) {
        let body: [String: Any] = [
            "storagePaths": [
                "video": storagePaths.video ?? "",
                "preview": storagePaths.preview ?? "",
                "thumbnail": storagePaths.thumbnail ?? ""
            ],
            "originalSize": originalSize,
            "compressionRatio": 0.7 // Approximate compression ratio
        ]
        
        APIService.shared.request(
            endpoint: "videos/\(videoId)/upload/complete",
            method: .post,
            body: body
        ) { [weak self] (result: Result<UploadCompleteResponse, APIError>) in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success(let response):
                        Logger.debug("📹 ContentUpload: Complete response received - success: \(response.success)")
                        if let video = response.data {
                            Logger.debug("📹 ContentUpload: Video data - ID: \(video.id), Status: \(video.uploadStatus), URLs: video=\(video.videoUrl ?? "nil"), preview=\(video.previewUrl ?? "nil"), thumbnail=\(video.thumbnailUrl ?? "nil")")
                            
                            // Check if upload actually succeeded
                            if video.uploadStatus == .error || video.uploadStatus == .failed {
                                Logger.debug("❌ ContentUpload: Upload failed with status: \(video.uploadStatus)")
                                // Delay to ensure loading alert is fully dismissed
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                    self?.showErrorAlert("Upload failed. Please try again.")
                                }
                            } else if response.success {
                                if self?.shouldNavigateToMomentsOnSuccess == true {
                                    self?.navigateToMomentsTab(with: video)
                                } else {
                                    self?.finishUpload(with: video)
                                    self?.dismiss(animated: true)
                                }
                            } else {
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                    self?.showErrorAlert("Failed to complete upload")
                                }
                            }
                        } else {
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                self?.showErrorAlert("Failed to complete upload")
                            }
                        }
                        
                    case .failure(let error):
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            self?.showErrorAlert(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        }
    }
    
    private func uploadCarousel(_ images: [UIImage], for place: Place, loadingAlert: UIAlertController) {
        // Similar to photo but with multiple images
        // For now, show error as carousel needs more implementation
        loadingAlert.dismiss(animated: true) {
            self.showErrorAlert("Carousel upload coming soon")
        }
    }
    
    private func uploadImageToStorage(imageData: Data, uploadUrl: String, videoId: String, storagePaths: UploadInitiateResponse.StoragePaths, place: Place, loadingAlert: UIAlertController) {
        guard let url = URL(string: uploadUrl) else {
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    self.showErrorAlert("Invalid upload URL")
                }
            }
            return
        }
        
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        request.httpBody = imageData
        
        URLSession.shared.dataTask(with: request) { [weak self] _, response, error in
            if let error = error {
                DispatchQueue.main.async {
                    loadingAlert.dismiss(animated: true) {
                        self?.showErrorAlert(FriendlyError.message(for: error))
                    }
                }
                return
            }
            
            // Complete the upload
            self?.completeUpload(videoId: videoId, storagePaths: storagePaths, place: place, loadingAlert: loadingAlert)
        }.resume()
    }
    
    private func completeUpload(videoId: String, storagePaths: UploadInitiateResponse.StoragePaths, place: Place, loadingAlert: UIAlertController) {
        let body: [String: Any] = [
            "storagePaths": [
                "video": storagePaths.video ?? "",
                "preview": storagePaths.preview ?? "",
                "thumbnail": storagePaths.thumbnail
            ],
            "originalSize": 0,
            "compressionRatio": 0
        ]
        
        APIService.shared.request(
            endpoint: "videos/\(videoId)/upload/complete",
            method: .post,
            body: body
        ) { [weak self] (result: Result<UploadCompleteResponse, APIError>) in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success(let response):
                        Logger.debug("📹 ContentUpload: Complete response received - success: \(response.success)")
                        if let video = response.data {
                            Logger.debug("📹 ContentUpload: Video data - ID: \(video.id), Status: \(video.uploadStatus), URLs: video=\(video.videoUrl ?? "nil"), preview=\(video.previewUrl ?? "nil"), thumbnail=\(video.thumbnailUrl ?? "nil")")
                            
                            // Check if upload actually succeeded
                            if video.uploadStatus == .error || video.uploadStatus == .failed {
                                Logger.debug("❌ ContentUpload: Upload failed with status: \(video.uploadStatus)")
                                // Delay to ensure loading alert is fully dismissed
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                    self?.showErrorAlert("Upload failed. Please try again.")
                                }
                            } else if response.success {
                                if self?.shouldNavigateToMomentsOnSuccess == true {
                                    self?.navigateToMomentsTab(with: video)
                                } else {
                                    self?.finishUpload(with: video)
                                    self?.dismiss(animated: true)
                                }
                            } else {
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                    self?.showErrorAlert("Failed to complete upload")
                                }
                            }
                        } else {
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                self?.showErrorAlert("Failed to complete upload")
                            }
                        }
                        
                    case .failure(let error):
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            self?.showErrorAlert(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Response Models
struct UploadInitiateResponse: Codable {
    let success: Bool
    let data: UploadData?
    
    struct UploadData: Codable {
        let videoId: String
        let uploadUrls: UploadUrls
        let storagePaths: StoragePaths
    }
    
    struct UploadUrls: Codable {
        let video: String?
        let preview: String?
        let thumbnail: String
    }
    
    struct StoragePaths: Codable {
        let video: String?
        let preview: String?
        let thumbnail: String
    }
}

struct UploadCompleteResponse: Codable {
    let success: Bool
    let data: PlaceVideo?
}

// MARK: - Image Compression Service
struct ImageCompressionService {
    static func compressImage(_ image: UIImage, maxDimension: CGFloat, quality: CGFloat) -> UIImage {
        let size = image.size
        let aspectRatio = size.width / size.height
        
        var newSize: CGSize
        if size.width > size.height {
            newSize = CGSize(width: min(maxDimension, size.width), height: min(maxDimension, size.width) / aspectRatio)
        } else {
            newSize = CGSize(width: min(maxDimension, size.height) * aspectRatio, height: min(maxDimension, size.height))
        }
        
        UIGraphicsBeginImageContextWithOptions(newSize, false, 1.0)
        image.draw(in: CGRect(origin: .zero, size: newSize))
        let resizedImage = UIGraphicsGetImageFromCurrentImageContext()
        UIGraphicsEndImageContext()
        
        // Further compress to JPEG
        if let jpegData = resizedImage?.jpegData(compressionQuality: quality),
           let compressedImage = UIImage(data: jpegData) {
            return compressedImage
        }
        
        return resizedImage ?? image
    }
}