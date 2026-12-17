import UIKit

// MARK: - ActivityFeedCellDelegate
protocol ActivityFeedCellDelegate: AnyObject {
    func didTapUserProfile(user: User)
    func didTapPlaceImage(activity: Activity)
    func didTapActivityContent(activity: Activity)
    func didTapActivityGroup(activities: [Activity])
    func didTapReactions(activity: Activity)
    func didTapComments(activity: Activity)
    func didTapReactionButton(activity: Activity, emoji: String)
    func didLongPressReactionButton(activity: Activity, sourceView: UIView)
    /// The heart on a group row: one reaction for every activity in it
    func didTapGroupReactionButton(activities: [Activity], emoji: String)
    func didLongPressGroupReactionButton(activities: [Activity], sourceView: UIView)
}

class ActivityFeedCell: UITableViewCell {
    
    // MARK: - Properties
    static let identifier = "ActivityFeedCell"
    weak var delegate: ActivityFeedCellDelegate?
    private var currentActivity: Activity?
    // Set when this cell shows a group summary row — internal taps then
    // expand/collapse the group instead of navigating to the first activity
    private var currentGroup: [Activity]?
    
    // Image loading state management
    private var currentAvatarLoadId: String?
    private var currentPlaceImageLoadId: String?

    // Expanded-group member styling: indented container + a thread line in the
    // gutter so the burst reads as one nested block under its summary header
    private var containerLeadingConstraint: NSLayoutConstraint!
    private let threadLineView: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.35)
        view.layer.cornerRadius = 1.5
        view.translatesAutoresizingMaskIntoConstraints = false
        view.isHidden = true
        return view
    }()
    
    // MARK: - UI Elements
    private let containerView: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.secondaryBackground
        view.layer.cornerRadius = 12
        view.layer.shadowColor = UIColor.black.cgColor
        view.layer.shadowOpacity = 0.05
        view.layer.shadowOffset = CGSize(width: 0, height: 2)
        view.layer.shadowRadius = 4
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let avatarImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.layer.cornerRadius = 16
        imageView.clipsToBounds = true
        imageView.backgroundColor = Constants.Colors.lightGray
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.isUserInteractionEnabled = true
        return imageView
    }()
    
    private let activityLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 13)
        label.textColor = Constants.Colors.label
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let timestampLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 11)
        label.textColor = Constants.Colors.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let placeImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.layer.cornerRadius = 8
        imageView.clipsToBounds = true
        imageView.backgroundColor = Constants.Colors.lightGray
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.isHidden = true
        return imageView
    }()
    
    private let commentLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 12)
        label.textColor = Constants.Colors.secondaryLabel
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false
        label.isHidden = true
        return label
    }()
    
    // Interaction buttons - positioned in top row
    private let interactionButtonsContainer: UIView = {
        let view = UIView()
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let reactionButton: UIButton = {
        let button = UIButton(type: .system)
        let config = UIImage.SymbolConfiguration(pointSize: 16, weight: .regular)
        button.setImage(UIImage(systemName: "heart", withConfiguration: config), for: .normal)
        button.tintColor = Constants.Colors.secondaryLabel
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let commentButton: UIButton = {
        let button = UIButton(type: .system)
        let config = UIImage.SymbolConfiguration(pointSize: 16, weight: .regular)
        button.setImage(UIImage(systemName: "bubble.right", withConfiguration: config), for: .normal)
        button.tintColor = Constants.Colors.secondaryLabel
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let commentCountLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 11)
        label.textColor = Constants.Colors.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        label.isHidden = true
        return label
    }()
    
    private let reactionsLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 11)
        label.textColor = Constants.Colors.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        label.isHidden = true
        return label
    }()
    
    /// 24 with chips, 0 without: no empty strip under the row (2026-11-17,
    /// the same fix the hero card got)
    private var reactionPillsHeightConstraint: NSLayoutConstraint!
    private var commentTopConstraint: NSLayoutConstraint!
    private var reactionsLabelTopConstraint: NSLayoutConstraint!

    // Container for reaction pills
    private let reactionPillsContainer: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 4
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.isHidden = true
        return stack
    }()
    
    // MARK: - Initialization
    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        setupUI()
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    // MARK: - UI Setup
    private func setupUI() {
        backgroundColor = .clear
        selectionStyle = .none
        
        // Add tap gesture to avatar
        let avatarTapGesture = UITapGestureRecognizer(target: self, action: #selector(avatarTapped))
        avatarImageView.addGestureRecognizer(avatarTapGesture)
        
        // Add tap gesture to place image
        let placeTapGesture = UITapGestureRecognizer(target: self, action: #selector(placeImageTapped))
        placeImageView.addGestureRecognizer(placeTapGesture)
        placeImageView.isUserInteractionEnabled = true
        
        // Add tap gesture to activity content (for navigating to places)
        let contentTapGesture = UITapGestureRecognizer(target: self, action: #selector(contentTapped))
        containerView.addGestureRecognizer(contentTapGesture)
        containerView.isUserInteractionEnabled = true
        
        contentView.addSubview(containerView)
        containerView.addSubview(avatarImageView)
        containerView.addSubview(activityLabel)
        containerView.addSubview(timestampLabel)
        containerView.addSubview(placeImageView)
        containerView.addSubview(commentLabel)
        containerView.addSubview(reactionsLabel)
        containerView.addSubview(reactionPillsContainer)
        containerView.addSubview(interactionButtonsContainer)
        
        // Add interaction buttons to their container
        interactionButtonsContainer.addSubview(reactionButton)
        interactionButtonsContainer.addSubview(commentButton)
        interactionButtonsContainer.addSubview(commentCountLabel)
        
        // Add button actions
        reactionButton.addTarget(self, action: #selector(reactionButtonTapped), for: .touchUpInside)
        commentButton.addTarget(self, action: #selector(commentButtonTapped), for: .touchUpInside)
        // Once, here: adding it on every configure stacked a recognizer per reuse
        reactionPillsContainer.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(reactionPillsTapped)))
        
        // Add long press gesture to reaction button
        let longPressGesture = UILongPressGestureRecognizer(target: self, action: #selector(reactionButtonLongPressed(_:)))
        longPressGesture.minimumPressDuration = 0.5
        reactionButton.addGestureRecognizer(longPressGesture)
        
        setupConstraints()
    }
    
    private func setupConstraints() {
        contentView.addSubview(threadLineView)
        containerLeadingConstraint = containerView.leadingAnchor.constraint(
            equalTo: contentView.leadingAnchor, constant: Constants.Spacing.medium)
        reactionPillsHeightConstraint = reactionPillsContainer.heightAnchor.constraint(equalToConstant: 0)
        commentTopConstraint = commentLabel.topAnchor.constraint(equalTo: timestampLabel.bottomAnchor, constant: 0)
        reactionsLabelTopConstraint = reactionsLabel.topAnchor.constraint(equalTo: commentLabel.bottomAnchor, constant: 0)
        NSLayoutConstraint.activate([
            // Container view
            containerView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 3),
            containerLeadingConstraint,
            containerView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            containerView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -3),

            // Thread line: full cell height so consecutive children connect
            threadLineView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium + 10),
            threadLineView.widthAnchor.constraint(equalToConstant: 3),
            threadLineView.topAnchor.constraint(equalTo: contentView.topAnchor),
            threadLineView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            
            // Avatar
            avatarImageView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: Constants.Spacing.small),
            avatarImageView.topAnchor.constraint(equalTo: containerView.topAnchor, constant: Constants.Spacing.small),
            avatarImageView.widthAnchor.constraint(equalToConstant: 32),
            avatarImageView.heightAnchor.constraint(equalToConstant: 32),
            
            // Activity label - now ends at interaction buttons
            activityLabel.leadingAnchor.constraint(equalTo: avatarImageView.trailingAnchor, constant: Constants.Spacing.xsmall),
            activityLabel.topAnchor.constraint(equalTo: avatarImageView.topAnchor),
            activityLabel.trailingAnchor.constraint(equalTo: interactionButtonsContainer.leadingAnchor, constant: -Constants.Spacing.xsmall),
            
            // Interaction buttons container - positioned between text and thumbnail
            interactionButtonsContainer.trailingAnchor.constraint(equalTo: placeImageView.leadingAnchor, constant: -Constants.Spacing.small),
            interactionButtonsContainer.centerYAnchor.constraint(equalTo: avatarImageView.centerYAnchor),
            interactionButtonsContainer.widthAnchor.constraint(equalToConstant: 60),
            interactionButtonsContainer.heightAnchor.constraint(equalToConstant: 20),
            
            // Reaction button
            reactionButton.leadingAnchor.constraint(equalTo: interactionButtonsContainer.leadingAnchor),
            reactionButton.centerYAnchor.constraint(equalTo: interactionButtonsContainer.centerYAnchor),
            reactionButton.widthAnchor.constraint(equalToConstant: 20),
            reactionButton.heightAnchor.constraint(equalToConstant: 20),
            
            // Comment button
            commentButton.leadingAnchor.constraint(equalTo: reactionButton.trailingAnchor, constant: 8),
            commentButton.centerYAnchor.constraint(equalTo: interactionButtonsContainer.centerYAnchor),
            commentButton.widthAnchor.constraint(equalToConstant: 20),
            commentButton.heightAnchor.constraint(equalToConstant: 20),
            
            // Comment count label
            commentCountLabel.leadingAnchor.constraint(equalTo: commentButton.trailingAnchor, constant: 2),
            commentCountLabel.centerYAnchor.constraint(equalTo: commentButton.centerYAnchor),
            
            // Place image (optional) - positioned at top right
            placeImageView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -Constants.Spacing.small),
            placeImageView.topAnchor.constraint(equalTo: containerView.topAnchor, constant: Constants.Spacing.small),
            placeImageView.widthAnchor.constraint(equalToConstant: 48),
            placeImageView.heightAnchor.constraint(equalToConstant: 48),
            // With the empty strip gone, a one-line row must still hold its pictures
            placeImageView.bottomAnchor.constraint(lessThanOrEqualTo: containerView.bottomAnchor, constant: -Constants.Spacing.small),
            avatarImageView.bottomAnchor.constraint(lessThanOrEqualTo: containerView.bottomAnchor, constant: -Constants.Spacing.small),
            
            // Timestamp
            timestampLabel.leadingAnchor.constraint(equalTo: activityLabel.leadingAnchor),
            timestampLabel.topAnchor.constraint(equalTo: activityLabel.bottomAnchor, constant: 2),
            timestampLabel.trailingAnchor.constraint(equalTo: activityLabel.trailingAnchor),
            
            // Comment label (optional)
            commentLabel.leadingAnchor.constraint(equalTo: activityLabel.leadingAnchor),
            commentTopConstraint,
            commentLabel.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -Constants.Spacing.small),
            
            // Reactions label (optional)
            reactionsLabel.leadingAnchor.constraint(equalTo: activityLabel.leadingAnchor),
            reactionsLabelTopConstraint,
            reactionsLabel.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -Constants.Spacing.small),
            
            // Reaction pills container
            reactionPillsContainer.leadingAnchor.constraint(equalTo: activityLabel.leadingAnchor),
            reactionPillsContainer.topAnchor.constraint(equalTo: reactionsLabel.bottomAnchor),
            reactionPillsHeightConstraint,
            reactionPillsContainer.bottomAnchor.constraint(lessThanOrEqualTo: containerView.bottomAnchor, constant: -Constants.Spacing.small)
        ])
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Explicit shadowPath so Core Animation stops recomputing the shadow
        // from the layer's alpha channel every frame during scroll.
        containerView.layer.shadowPath = UIBezierPath(
            roundedRect: containerView.bounds, cornerRadius: 12).cgPath
    }

    /// Hidden lines take no room: the row ends at its last visible line
    private func settleOptionalLines() {
        if commentLabel.isHidden { commentLabel.text = nil }
        commentTopConstraint.constant = commentLabel.isHidden ? 0 : Constants.Spacing.tiny
        reactionsLabelTopConstraint.constant = reactionsLabel.isHidden ? 0 : Constants.Spacing.tiny
        let hasPills = !reactionPillsContainer.isHidden && !reactionPillsContainer.arrangedSubviews.isEmpty
        reactionPillsHeightConstraint.constant = hasPills ? 24 : 0
    }

    // MARK: - Configuration
    func configure(with activity: Activity) {
        // Store the current activity
        currentActivity = activity
        currentGroup = nil
        activityLabel.numberOfLines = 2 // group rows set 0 for the action line

        // Re-show chrome a grouped-summary render may have hidden (cells are reused)
        interactionButtonsContainer.isHidden = false
        reactionPillsContainer.isHidden = false
        reactionButton.isHidden = false

        // Configure avatar
        if let actor = activity.actor {
            avatarImageView.image = UIImage(systemName: "person.circle.fill")
            avatarImageView.tintColor = Constants.Colors.primary
            
            if let profilePicture = actor.profilePicture, !profilePicture.isEmpty {
                // Generate unique load ID for this avatar request
                let loadId = UUID().uuidString
                currentAvatarLoadId = loadId
                
                // Use namespaced cache key for profile images to prevent collision with place images
                let profileCacheKey = "profile_\(actor.id)_\(profilePicture)"
                ImageService.shared.loadImageWithKey(from: profilePicture, cacheKey: profileCacheKey) { [weak self] image in
                    DispatchQueue.main.async {
                        // Only update if this is still the current load request
                        guard let self = self, self.currentAvatarLoadId == loadId else {
                            Logger.debug("ActivityFeedCell: Ignoring stale avatar image load")
                            return
                        }
                        
                        if let image = image {
                            self.avatarImageView.image = image
                        }
                    }
                }
            }
        }
        
        // Configure activity text
        let attributedString = NSMutableAttributedString()
        
        // Actor name in bold
        if let actorName = activity.actor?.displayName {
            let nameAttributes: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 13, weight: .semibold),
                .foregroundColor: Constants.Colors.label
            ]
            attributedString.append(NSAttributedString(string: actorName + " ", attributes: nameAttributes))
        }
        
        // Activity description
        let descriptionAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 13),
            .foregroundColor: Constants.Colors.label
        ]
        attributedString.append(NSAttributedString(string: activity.formattedDescription, attributes: descriptionAttributes))
        
        activityLabel.attributedText = attributedString
        
        // Configure timestamp
        timestampLabel.text = activity.timeAgo
        
        // Configure optional elements - show place image for check-ins, places, video uploads, and photo uploads.
        // Video/photo moments carry their image as videoThumbnail rather than placePhoto.
        let thumbnailUrl = activity.metadata?.placePhoto ?? activity.metadata?.videoThumbnail ?? activity.metadata?.imageUrl
        let shouldShowPlaceImage = (activity.type == .checkIn ||
                                   activity.type == .placeAdded ||
                                   activity.type == .placeLiked ||
                                   activity.type == .placeCommented ||
                                   activity.type == .commentAdded ||
                                   // A photo like carries the liked photo (the
                                   // server stamps it as placePhoto)
                                   activity.type == .globalPlaceLiked ||
                                   activity.type == .commentLiked ||
                                   activity.type == .venueAnnouncement ||
                                   activity.type == .venueOffer ||
                                   activity.type == .videoUploaded ||
                                   activity.type == .videoLiked ||
                                   activity.type == .photoUploaded ||
                                   // Circle activities carry the circle's
                                   // cover image in the same placePhoto key
                                   activity.type == .circleCreated ||
                                   activity.type == .circleLiked ||
                                   activity.type == .circleCommented ||
                                   // The picture that was mailed
                                   activity.type == .postcardSent ||
                                   activity.type == .postcardMailed ||
                                   activity.type == .fridgemailSent ||
                                   // A posted run: the route map snapshot
                                   activity.type == .runShared ||
                                   // A workout at a gym: the gym's photo
                                   activity.type == .workoutShared) &&
                                   thumbnailUrl != nil

        placeImageView.isHidden = !shouldShowPlaceImage
        placeImageView.contentMode = .scaleAspectFill
        placeImageView.backgroundColor = Constants.Colors.lightGray
        if activity.type == .workoutShared && thumbnailUrl == nil {
            // A workout with no gym check-in: the dumbbell, on the Workouts blue
            currentPlaceImageLoadId = nil
            placeImageView.isHidden = false
            placeImageView.image = UIImage(systemName: "dumbbell.fill",
                                           withConfiguration: UIImage.SymbolConfiguration(pointSize: 26, weight: .semibold))
            placeImageView.tintColor = .white
            placeImageView.contentMode = .center
            placeImageView.backgroundColor = UIColor(red: 0.19, green: 0.51, blue: 0.81, alpha: 1)
        } else if activity.type == .runShared && thumbnailUrl == nil {
            // The route snapshot upload is best-effort; without one, the
            // runner on FavRun's orange (the widget's accent, #DD6B20)
            currentPlaceImageLoadId = nil
            placeImageView.isHidden = false
            placeImageView.image = UIImage(systemName: "figure.run",
                                           withConfiguration: UIImage.SymbolConfiguration(pointSize: 26, weight: .semibold))
            placeImageView.tintColor = .white
            placeImageView.contentMode = .center
            placeImageView.backgroundColor = UIColor(red: 0.87, green: 0.42, blue: 0.13, alpha: 1)
        } else if let placePhoto = thumbnailUrl, shouldShowPlaceImage {
            // Generate unique load ID for this place image request
            let loadId = UUID().uuidString
            currentPlaceImageLoadId = loadId
            
            // Clear any existing place image to prevent showing stale content
            placeImageView.image = nil
            
            Logger.debug("ActivityFeedCell: Loading place image for activity \(activity.type.rawValue) - \(activity.targetName)")
            Logger.debug("ActivityFeedCell: Place photo URL: \(placePhoto)")
            
            // Use a namespaced cache key to prevent collisions with profile images
            let placeCacheKey = "place_\(activity.targetId ?? "")_\(placePhoto)"
            
            ImageService.shared.loadImageWithKey(from: placePhoto, cacheKey: placeCacheKey) { [weak self] image in
                DispatchQueue.main.async {
                    // Only update if this is still the current load request
                    guard let self = self, self.currentPlaceImageLoadId == loadId else {
                        Logger.debug("ActivityFeedCell: Ignoring stale place image load")
                        return
                    }
                    
                    if let image = image {
                        Logger.debug("ActivityFeedCell: Successfully loaded place image for \(activity.targetName)")
                        self.placeImageView.image = image
                    } else {
                        Logger.warning("ActivityFeedCell: Failed to load place image for \(activity.targetName) from URL: \(placePhoto)")
                        // Set a default place image
                        self.placeImageView.image = UIImage(systemName: "photo")
                        self.placeImageView.tintColor = Constants.Colors.lightGray
                    }
                }
            }
        }
        
        // Show comment for comment activities
        commentLabel.isHidden = !(activity.type == .placeCommented || activity.type == .commentLiked)
        if activity.type == .placeCommented, let comment = activity.metadata?.comment {
            commentLabel.text = "\"" + comment + "\""
        } else if activity.type == .commentLiked, let comment = activity.metadata?.comment {
            commentLabel.text = "\"" + comment + "\""
        } else if activity.type == .checkIn, let message = activity.metadata?.message, !message.isEmpty {
            commentLabel.isHidden = false
            commentLabel.text = "\"" + message + "\""
        } else if activity.type == .workoutShared, let detail = activity.metadata?.workoutDetail, !detail.isEmpty {
            // "6 exercises · 42 min · 2 PRs" — tap opens the full workout
            commentLabel.isHidden = false
            commentLabel.text = "🏋️ " + detail
        }
        
        // Update reaction pills and counts
        configureReactions(for: activity)
        settleOptionalLines()
        
        // Update reaction button state based on user's reaction
        if let userReaction = activity.userReaction {
            // User has reacted - show their emoji or filled heart
            if let style = ReactionStyle(emoji: userReaction) {
                reactionButton.setImage(UIImage(systemName: "heart.fill"), for: .normal)
                reactionButton.tintColor = style.backgroundColor
            }
        } else {
            // User hasn't reacted - show empty heart
            reactionButton.setImage(UIImage(systemName: "heart"), for: .normal)
            reactionButton.tintColor = Constants.Colors.secondaryLabel
        }
        
        if let commentCount = activity.commentCount, commentCount > 0 {
            commentCountLabel.text = "\(commentCount)"
            commentCountLabel.isHidden = false
        } else {
            commentCountLabel.isHidden = true
        }
    }

    /// Styles this row as a member of an expanded group: indented, with a
    /// thread line in the gutter and flatter chrome, so expanded rows are
    /// visually distinct from the surrounding feed.
    func setGroupChildStyle(_ isChild: Bool) {
        containerLeadingConstraint.constant = isChild
            ? Constants.Spacing.medium + 24
            : Constants.Spacing.medium
        threadLineView.isHidden = !isChild
        containerView.layer.shadowOpacity = isChild ? 0 : 0.05
        containerView.backgroundColor = isChild
            ? Constants.Colors.secondaryBackground.withAlphaComponent(0.6)
            : Constants.Colors.secondaryBackground
    }

    /// A short tint on the card that fades back, so rows a tap just revealed stand out
    func flashReveal() {
        let original = containerView.backgroundColor
        containerView.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.15)
        UIView.animate(withDuration: 0.9, delay: 0.25, options: [.allowUserInteraction]) {
            self.containerView.backgroundColor = original
        }
    }

    /// Renders a collapsed burst of same-actor activities as one summary row,
    /// e.g. "Wesley liked 5 places and uploaded 2 photos (7) ▾". The heart
    /// reacts to the whole group (2026-10-31); comments stay per activity.
    func configure(withGroup activities: [Activity], isExpanded: Bool) {
        guard let first = activities.first else { return }
        currentActivity = first
        currentGroup = activities

        // Avatar (same handling as single rows)
        avatarImageView.image = UIImage(systemName: "person.circle.fill")
        avatarImageView.tintColor = Constants.Colors.primary
        if let actor = first.actor, let profilePicture = actor.profilePicture, !profilePicture.isEmpty {
            let loadId = UUID().uuidString
            currentAvatarLoadId = loadId
            let profileCacheKey = "profile_\(actor.id)_\(profilePicture)"
            ImageService.shared.loadImageWithKey(from: profilePicture, cacheKey: profileCacheKey) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self = self, self.currentAvatarLoadId == loadId else { return }
                    if let image = image {
                        self.avatarImageView.image = image
                    }
                }
            }
        }

        // Bold actor name + aggregated summary, then an explicit link-styled
        // action line so it's obvious the row expands/collapses on tap
        // Different people at one place read "Brittany and Wes at Finders'
        // Coffee" (Logic/ActivityPlaceGrouping)
        let shared = ActivityPlaceGroupCopy.summary(of: activities, viewerId: AuthService.shared.getUserId())
        let attributedString = NSMutableAttributedString()
        if let actorName = shared?.people ?? first.actor?.displayName {
            attributedString.append(NSAttributedString(string: actorName + " ", attributes: [
                .font: UIFont.systemFont(ofSize: 13, weight: .semibold),
                .foregroundColor: Constants.Colors.label
            ]))
        }
        attributedString.append(NSAttributedString(string: shared?.place ?? activities.groupSummary, attributes: [
            .font: UIFont.systemFont(ofSize: 13),
            .foregroundColor: Constants.Colors.label
        ]))
        let actionText = isExpanded
            ? "Show less ▴"
            : "Show all \(activities.count) activities ▾"
        attributedString.append(NSAttributedString(string: "\n" + actionText, attributes: [
            .font: UIFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: Constants.Colors.primary
        ]))
        activityLabel.numberOfLines = 0
        activityLabel.attributedText = attributedString

        timestampLabel.text = first.timeAgo

        // Summary rows carry no per-activity chrome, but do get a thumbnail:
        // the first image in the burst stands in for the whole group
        let groupThumbnail = activities
            .compactMap { $0.metadata?.placePhoto ?? $0.metadata?.videoThumbnail }
            .first
        if let thumbnail = groupThumbnail {
            placeImageView.isHidden = false
            let loadId = UUID().uuidString
            currentPlaceImageLoadId = loadId
            placeImageView.image = nil
            ImageService.shared.loadImageWithKey(from: thumbnail, cacheKey: "place_group_\(thumbnail)") { [weak self] image in
                DispatchQueue.main.async {
                    guard let self = self, self.currentPlaceImageLoadId == loadId else { return }
                    if let image = image {
                        self.placeImageView.image = image
                    } else {
                        self.placeImageView.image = UIImage(systemName: "photo")
                        self.placeImageView.tintColor = Constants.Colors.lightGray
                    }
                }
            }
        } else {
            placeImageView.isHidden = true
        }
        commentLabel.isHidden = true
        configureGroupReactions(for: activities)
        settleOptionalLines()
    }

    /// Heart + chips for a group row, from its activities' own reactions
    private func configureGroupReactions(for activities: [Activity]) {
        interactionButtonsContainer.isHidden = false
        commentButton.isHidden = true
        commentCountLabel.isHidden = true

        let mine = ActivityGroupReaction.groupReaction(activities.map(\.userReaction))
        if let mine, let style = ReactionStyle(emoji: mine) {
            reactionButton.setImage(UIImage(systemName: "heart.fill"), for: .normal)
            reactionButton.tintColor = style.backgroundColor
        } else {
            reactionButton.setImage(UIImage(systemName: "heart"), for: .normal)
            reactionButton.tintColor = Constants.Colors.secondaryLabel
        }
        reactionButton.accessibilityLabel = mine == nil ? "Like all \(activities.count)" : "Unlike all \(activities.count)"
        // One heart for a burst is one person's burst; different people's
        // rows are hearted on their own cards
        reactionButton.isHidden = ActivityPlaceGrouping.isShared(activities)

        reactionPillsContainer.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let summary = ActivityGroupReaction.summary(activities.map(\.reactionSummary))
        reactionPillsContainer.isHidden = summary.isEmpty
        for reaction in summary.prefix(3) {
            let pill = ReactionPillView(configuration: ReactionPillConfiguration(
                emoji: reaction.emoji, count: reaction.count, isUserReaction: reaction.emoji == mine))
            pill.translatesAutoresizingMaskIntoConstraints = false
            reactionPillsContainer.addArrangedSubview(pill)
        }
    }
    
    // MARK: - Actions
    @objc private func avatarTapped() {
        guard let activity = currentActivity,
              let actor = activity.actor else { return }
        
        delegate?.didTapUserProfile(user: actor)
    }
    
    @objc private func placeImageTapped() {
        if let group = currentGroup {
            delegate?.didTapActivityGroup(activities: group)
            return
        }
        guard let activity = currentActivity else { return }
        delegate?.didTapPlaceImage(activity: activity)
    }

    @objc private func contentTapped() {
        // A group summary row expands/collapses — it must never navigate to
        // the first activity's place (that hid the rest of the group)
        if let group = currentGroup {
            delegate?.didTapActivityGroup(activities: group)
            return
        }

        guard let activity = currentActivity else { return }

        // Every type goes to the controller, which owns the one routing
        // table (openActivity). An allowlist here kept going stale — each type
        // missing from it was a dead tap (commentLiked, globalPlaceLiked, then
        // workoutShared: Wes, 2026-10-02).
        delegate?.didTapActivityContent(activity: activity)
    }
    
    @objc private func reactionButtonTapped() {
        if let group = currentGroup {
            delegate?.didTapGroupReactionButton(activities: group, emoji: "👍")
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            return
        }
        guard let activity = currentActivity else { return }
        
        // Use thumbs up as default reaction (LinkedIn-style "like")
        delegate?.didTapReactionButton(activity: activity, emoji: "👍")
        
        // Provide haptic feedback
        let impactFeedback = UIImpactFeedbackGenerator(style: .light)
        impactFeedback.impactOccurred()
    }
    
    @objc private func commentButtonTapped() {
        guard let activity = currentActivity else { return }
        delegate?.didTapComments(activity: activity)
    }
    
    // MARK: - Reaction Configuration
    private func configureReactions(for activity: Activity) {
        // Clear existing reaction pills
        reactionPillsContainer.arrangedSubviews.forEach { $0.removeFromSuperview() }
        reactionPillsContainer.isHidden = true
        
        // Check if there are reactions to display
        guard let reactionSummary = activity.reactionSummary,
              !reactionSummary.isEmpty else {
            return
        }
        
        // Show reaction pills container
        reactionPillsContainer.isHidden = false
        
        // Add reaction pills (max 3 to keep it compact)
        let topReactions = reactionSummary.prefix(3)
        for reaction in topReactions {
            let config = ReactionPillConfiguration(
                emoji: reaction.emoji,
                count: reaction.count,
                isUserReaction: reaction.emoji == activity.userReaction
            )
            let pillView = ReactionPillView(configuration: config)
            pillView.translatesAutoresizingMaskIntoConstraints = false
            reactionPillsContainer.addArrangedSubview(pillView)
        }
        
        // Add "and X more" label if there are more reactions
        let totalReactionCount = activity.reactionCount ?? 0
        let displayedCount = topReactions.reduce(0) { $0 + $1.count }
        if totalReactionCount > displayedCount {
            let moreLabel = UILabel()
            moreLabel.text = "+\(totalReactionCount - displayedCount)"
            moreLabel.font = UIFont.systemFont(ofSize: 11)
            moreLabel.textColor = Constants.Colors.secondaryLabel
            reactionPillsContainer.addArrangedSubview(moreLabel)
        }
        
    }
    
    @objc private func reactionPillsTapped() {
        // A group's chips summarise several activities; who reacted lives on
        // each one (expand the group to see them)
        if let group = currentGroup {
            delegate?.didTapActivityGroup(activities: group)
            return
        }
        guard let activity = currentActivity else { return }
        delegate?.didTapReactions(activity: activity)
    }
    
    @objc private func reactionButtonLongPressed(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began else { return }
        if let group = currentGroup {
            delegate?.didLongPressGroupReactionButton(activities: group, sourceView: reactionButton)
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            return
        }
        guard let activity = currentActivity else { return }
        
        // Notify delegate to show reaction picker
        delegate?.didLongPressReactionButton(activity: activity, sourceView: reactionButton)
        
        // Provide haptic feedback
        let impactFeedback = UIImpactFeedbackGenerator(style: .medium)
        impactFeedback.impactOccurred()
    }
    
    // MARK: - Reuse
    override func prepareForReuse() {
        super.prepareForReuse()
        
        // Cancel any pending image loads by clearing load IDs
        currentAvatarLoadId = nil
        currentPlaceImageLoadId = nil
        currentGroup = nil
        setGroupChildStyle(false)
        commentButton.isHidden = false
        reactionButton.isHidden = false
        
        // Reset UI elements to default state
        avatarImageView.image = UIImage(systemName: "person.circle.fill")
        avatarImageView.tintColor = Constants.Colors.primary
        placeImageView.image = nil
        placeImageView.tintColor = nil
        placeImageView.isHidden = true
        commentLabel.isHidden = true
        commentLabel.text = nil
        reactionsLabel.isHidden = true
        reactionsLabel.text = nil
        commentCountLabel.isHidden = true
        commentCountLabel.text = nil
        reactionPillsContainer.arrangedSubviews.forEach { $0.removeFromSuperview() }
        reactionPillsContainer.isHidden = true
        settleOptionalLines()
        currentActivity = nil
        delegate = nil
        
        Logger.debug("ActivityFeedCell: prepareForReuse completed - cleared all image load states")
    }
}