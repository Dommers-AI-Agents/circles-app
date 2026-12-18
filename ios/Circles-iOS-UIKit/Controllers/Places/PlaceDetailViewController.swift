import SafariServices
import UIKit
import MapKit
import PhotosUI
import AVKit

class PlaceDetailViewController: BaseViewController {
    
    // MARK: - Properties
    private var place: Place
    private var globalPlace: GlobalPlace? // Global place data with attribution
    // Our OWN save of this venue when `place` is another user's copy —
    // private notes read from and write to this record
    private var mySaveOfVenue: Place?
    /// Private notes editor and save (notes live on our OWN save record).
    private lazy var notesEdit: PlaceNotesEditController = {
        let controller = PlaceNotesEditController(presenter: self)
        controller.delegate = self
        return controller
    }()
    private var circle: Circle?
    private var creatorUser: User? // Store the creator user for navigation
    private var userCircles: [Circle] = [] // Store user's circles for check-in detection
    
    // MARK: - Media Services
    private lazy var mediaCaptureService = MediaCaptureService()
    private let mediaProcessingService = MediaProcessingService.shared
    private let mediaStorageService = MediaStorageService.shared
    /// The store's team or an admin: may change the place's shared details
    /// (from the place record's detailRights)
    private var canEditDetails = false
    
    // MARK: - Configuration
    override var loadsDataOnViewDidLoad: Bool { false }
    
    // MARK: - UI Elements
    private let scrollView: UIScrollView = PlaceDetailViewFactory.scrollView()
    
    private let contentView: UIView = PlaceDetailViewFactory.contentView()
    
    private let mediaCarouselView: MediaCarouselView = PlaceDetailViewFactory.mediaCarouselView()
    
    /// Apple Look Around: availability, snapshot and shown/hidden live in
    /// the controller; these forwarders keep the page's call sites unchanged.
    private lazy var lookAround: PlaceLookAroundController = {
        let controller = PlaceLookAroundController()
        controller.delegate = self
        return controller
    }()
    private var streetViewImage: UIImage? {
        get { lookAround.image }
        set { lookAround.image = newValue }
    }
    private var isStreetViewAvailable: Bool {
        get { lookAround.isAvailable }
        set { lookAround.isAvailable = newValue }
    }
    private var showingStreetView: Bool {
        get { lookAround.isShowing }
        set { lookAround.isShowing = newValue }
    }
    private var customImage: UIImage?
    private var isHomeOrWorkPlace: Bool {
        return (place.circleId == nil || place.circleId?.isEmpty == true) && (place.id == "home-place" || place.id == "work-place")
    }
    private var isLoadingPhoto = false
    // Locally held photos with their storage URL (when known) so the carousel
    // can dedupe them against server-provided photo lists
    private var placePhotos: [(image: UIImage, url: String?)] = []
    private var currentPhotoIndex = 0
    
    // MARK: - Photos & Moments section

    private lazy var photosMomentsView: PlacePhotosMomentsView = {
        let view = PlacePhotosMomentsView()
        view.onAddPhoto = { [weak self] button in
            self?.presentAddMediaSheet(from: button)
        }
        view.onSeeAllPhotos = { [weak self] in self?.openPhotoGallery() }
        view.onPhotoTapped = { [weak self] index in
            guard let self else { return }
            let urls = (self.globalPlace?.photos?.map(\.url)).flatMap { $0.isEmpty ? nil : $0 } ?? (self.place.photos ?? [])
            guard !urls.isEmpty else { return }
            self.presentPhotoViewer(urls: urls, startingAt: index)
        }
        view.onMomentTapped = { [weak self] index in
            guard let self, self.placeMoments.indices.contains(index) else { return }
            let reels = VideoReelsViewController(reels: self.placeMoments, startIndex: index)
            reels.modalPresentationStyle = .fullScreen
            self.present(reels, animated: true)
        }
        return view
    }()

    /// Every moment at this place the viewer may see (all saves, not just theirs)
    private var placeMoments: [PlaceVideo] = []

    private func loadPlaceMoments() {
        PlacePhotoLibraryService.shared.moments(placeId: place.globalPlaceId ?? place.id) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let moments) = result else { return }
                self.placeMoments = MomentExpiry.visible(moments)
                self.photosMomentsView.setMoments(self.placeMoments)
                // Short clips play in the top carousel too
                self.updateMediaCarousel()
            }
        }
    }

    /// The full library: everyone adds, deletes their own, reports; the
    /// owner, managers and super-users arrange, set the cover and remove.
    func openPhotoGallery(arranging: Bool = false) {
        let gallery = PlaceGalleryViewController(placeId: place.globalPlaceId ?? place.id, placeName: place.name, arranging: arranging)
        gallery.onAddPhoto = { [weak self] in
            guard let self, let nav = self.navigationController else { return }
            nav.popViewController(animated: true)
            // Present once the place page is back on screen; a sheet started
            // mid-pop never appears
            if let coordinator = nav.transitionCoordinator {
                coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.presentAddMediaSheet(from: nil) }
            } else {
                self.presentAddMediaSheet(from: nil)
            }
        }
        gallery.onChanged = { [weak self] _ in self?.loadGlobalPlaceData() }
        navigationController?.pushViewController(gallery, animated: true)
    }

    private func updateMediaCarousel() {
        Logger.debug("📸 [PlaceDetailViewController] updateMediaCarousel() called for place: \(place.name)")
        // Merge rules (attributed venue photos first with the cover leading,
        // legacy URLs once each, local captures reused, videos after photos,
        // placeholder when empty) live in PlaceMediaAssembler — unit tested.
        var assembler = PlaceMediaAssembler()
        assembler.attributedPhotos = globalPlace?.photos
        assembler.coverPhotoUrl = globalPlace?.coverPhotoUrl
        assembler.legacyPhotoUrls = place.photos
        assembler.localPhotos = placePhotos.map { PlaceMediaAssembler.LocalPhoto(image: $0.image, url: $0.url) }
        assembler.videoUrls = place.videos
        assembler.moments = placeMoments
        let mediaItems = assembler.assemble()
        // The section below shows the same photos, in the same order
        let attributed = globalPlace?.photos ?? []
        if attributed.isEmpty {
            photosMomentsView.setPhotos(urls: place.photos ?? [])
        } else {
            photosMomentsView.setPhotos(urls: attributed.map(\.url), privateFlags: attributed.map { $0.isPrivate == true })
        }
        Logger.debug("📸 [PlaceDetailViewController] Configuring MediaCarouselView with \(mediaItems.count) items")
        mediaCarouselView.configure(with: mediaItems)
        // After configure (it returns to page 1): land on the photo an activity pointed at
        openPendingPhotoIfReady()
    }
    
    private let streetViewToggleButton: UIButton = PlaceDetailViewFactory.streetViewToggleButton()
    
    private let editImageButton: UIButton = PlaceDetailViewFactory.editImageButton()
    
    // Commented out - automatic photo migration now handles this
    /*
    private let updateInfoButton: UIButton = PlaceDetailViewFactory.updateInfoButton()
    */
    
    private let infoContainerView: UIView = PlaceDetailViewFactory.infoContainerView()
    
    private let nameLabel: UILabel = PlaceDetailViewFactory.nameLabel()
    
    private let categoryLabel: UILabel = PlaceDetailViewFactory.categoryLabel()
    
    private let categoryEditButton: UIButton = PlaceDetailViewFactory.categoryEditButton()
    
    private let ratingView: UIView = PlaceDetailViewFactory.ratingView()
    
    // Merged social-proof row text: "Added by X · saved by N people".
    // The name is tappable (profile); the row itself opens the savers list.
    private let creatorLabel: UILabel = PlaceDetailViewFactory.creatorLabel()

    private let savedByView: UIView = PlaceDetailViewFactory.savedByView()

    private let savedByFacepileView: UIStackView = PlaceDetailViewFactory.savedByFacepileView()

    private let savedByChevron: UIImageView = PlaceDetailViewFactory.savedByChevron()

    private var savedByHeightConstraint: NSLayoutConstraint?

    /// Add-to-Circle lives inline in the action row (next to Follow), so
    /// showing/hiding it never shifts the layout.
    private func setAddToCircleVisible(_ visible: Bool) {
        addToCircleButton.isHidden = !visible
    }

    /// configureUI runs again whenever the place reloads; only the newest
    /// add-to-circle check may show the button (an older one finishing last
    /// showed it on the person's own save)
    private var addToCircleCheck = 0

    // Venue rewards section (offers + owner announcements); collapsed until
    // the by-place lookup finds an enrolled venue
    private let venueRewardsView = PlaceVenueRewardsView()
    /// The same store card at the top of the page, for the store's own team
    /// (Wes, 2026-12-14: "move the Your Store box to the top of the store view
    /// page for the owner to easily see upon arrival"). The lower one hides
    /// while this shows; "View as customer" puts it back where customers see it.
    private let ownerTopCardView = PlaceVenueRewardsView()
    private var ownerTopCardGap: NSLayoutConstraint?
    private var ownerTopCardHeight: NSLayoutConstraint?
    private var venueRewardsHeightConstraint: NSLayoutConstraint?
    private var venueRewardsTopConstraint: NSLayoutConstraint?

    // Partner action chips (Delivery / Reserve / Ride) — server-driven catalog,
    // collapsed until the catalog yields groups eligible for this place
    private let partnerActionsRowView = PartnerActionsRowView()
    private var partnerActionsHeightConstraint: NSLayoutConstraint?
    private var partnerActionsTopConstraint: NSLayoutConstraint?
    /// The catalog's partner groups eligible here; the row is re-ranked
    /// with them whenever the store's own choices arrive
    private var partnerGroups: [PartnerActionGroup] = []

    private var placeVenueData: PlaceVenueData?
    /// Partner chips, the venue rewards/claim card and the GlobalPlace record;
    /// results land in the VenueRewardsLoaderDelegate extension below.
    private lazy var venueLoader: VenueRewardsLoader = {
        let loader = VenueRewardsLoader()
        loader.delegate = self
        return loader
    }()
    /// Verified-owner state and the customer preview (see PlaceOwnerPreview).
    /// Owners edit in Manage Store, not on this page.
    private lazy var ownerEdit = PlaceOwnerPreview(host: self)

    // Practical actions row: Directions / Website / Call / Edit
    private let practicalButtonsStackView: UIStackView = PlaceDetailViewFactory.practicalButtonsStackView()

    // Edit (own places) and Report (others' places) live in the ••• menu
    private let directionsRowButton = UIButton.rowButton(title: "Directions", systemName: "location.north.line")
    // Check In leads the row: it's the engagement action, the rest are utilities.
    // Same icon as every check-in surface (UIImage.checkInIcon).

    // Directly under the photo: your own history here ("Checked in 7 times ·
    // last Sep 5"), or — if you never have — the invitation to start one.
    // Whichever it is, an "i" explains what a check-in actually does.
    private let checkInStripView: UIStackView = PlaceDetailViewFactory.checkInStripView()
    /// The customer's open order here, first thing under the photo
    private let orderBannerView = PlaceOrderBannerView()
    /// Swipe down: the place, the store card and your order's status again (Wes, 2026-10-28)
    private let pullRefresh = UIRefreshControl()
    private var orderBannerGap: NSLayoutConstraint?
    private let checkInHistoryLabel: UILabel = PlaceDetailViewFactory.checkInHistoryLabel()
    private let checkInHereButton: UIButton = PlaceDetailViewFactory.checkInHereButton()
    private let checkInInfoButton: UIButton = PlaceDetailViewFactory.checkInInfoButton()
    private let getRewardsButton: UIButton = PlaceDetailViewFactory.getRewardsButton()
    private let orderButton: UIButton = PlaceDetailViewFactory.orderButton()
    /// The row of tiles under the photo (Wes, 2026-12-04): a store's Order,
    /// line and rewards, then Check in (Logic/PlaceActionBarPlan). With
    /// PlaceActionBarPreference off, the old check-in strip shows instead.
    private let actionBarView = PlaceActionBarView()
    /// The combined About card (Wes, 2026-12-04: "Should the star rating and
    /// address be combined with the about section? The view still feels a
    /// little cluttered" → "just do it"): rating, hours, description, the
    /// address with directions, the map, Call/Website in one card; "saved
    /// by" moves up beside like/follow. Read once per page, with the tile
    /// row's switch (PlaceActionBarPreference), so off = today's page.
    private let usesCombinedInfoCard = PlaceActionBarPreference.isOn
    /// Inside the card: the rating pill on its own line
    private lazy var ratingRow: UIStackView = {
        let row = UIStackView(arrangedSubviews: [ratingView, UIView()])
        row.axis = .horizontal
        return row
    }()
    /// Inside the card: 📍 address ›, tap = directions
    private lazy var addressRow: UIStackView = {
        let pin = UIImageView(image: UIImage(systemName: "mappin.and.ellipse"))
        pin.tintColor = Constants.Colors.primary
        pin.contentMode = .scaleAspectFit
        pin.setContentHuggingPriority(.required, for: .horizontal)
        pin.widthAnchor.constraint(equalToConstant: 18).isActive = true
        let go = UIImageView(image: UIImage(systemName: "arrow.triangle.turn.up.right.circle.fill"))
        go.tintColor = Constants.Colors.primary
        go.contentMode = .scaleAspectFit
        go.setContentHuggingPriority(.required, for: .horizontal)
        go.widthAnchor.constraint(equalToConstant: 24).isActive = true
        go.heightAnchor.constraint(equalToConstant: 24).isActive = true
        let row = UIStackView(arrangedSubviews: [pin, addressLabel, go])
        row.axis = .horizontal
        row.spacing = 8
        row.alignment = .center
        row.isUserInteractionEnabled = true
        row.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(directionsButtonTapped)))
        row.accessibilityTraits = .button
        row.accessibilityHint = "Directions"
        return row
    }()
    /// The Google rating row collapses when there's no rating
    private static let ratingRowHeight: CGFloat = 26
    private var ratingTopConstraint: NSLayoutConstraint?
    private var ratingHeightConstraint: NSLayoutConstraint?
    /// The check-in history under the bar: same words and ⓘ as the strip
    private let actionCaptionInfoButton: UIButton = PlaceDetailViewFactory.checkInInfoButton()
    private let actionCaptionLabel: UILabel = PlaceDetailViewFactory.checkInHistoryLabel()
    private lazy var actionCaptionRow: UIStackView = {
        let row = UIStackView(arrangedSubviews: [actionCaptionInfoButton, actionCaptionLabel, UIView()])
        row.axis = .horizontal
        row.spacing = 6
        row.alignment = .center
        return row
    }()
    /// The strip, or the bar and its caption, under the photo
    private lazy var topActionsStack: UIStackView = {
        let stack = UIStackView(arrangedSubviews: [checkInStripView, actionBarView, actionCaptionRow])
        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()

    // Add to Circle: compact pill in the action row, left of Follow — same
    // size and style family (they're sibling actions; this one also picks
    // the circle)
    private lazy var addToCircleButton: UIButton = PlaceDetailViewFactory.addToCircleButton()
    
    // MARK: - Action Buttons Container
    private let actionButtonsContainer: UIView = PlaceDetailViewFactory.actionButtonsContainer()
    
    // Bold, larger config so the like / comment / send icons read as prominent
    // action buttons rather than thin hairline glyphs.
    static let actionIconConfig = UIImage.SymbolConfiguration(pointSize: 22, weight: .bold)

    private let likeButton: UIButton = PlaceDetailViewFactory.likeButton()
    
    private let likeCountLabel: UILabel = PlaceDetailViewFactory.likeCountLabel()
    
    private let commentButton: UIButton = PlaceDetailViewFactory.commentButton()

    private let commentCountLabel: UILabel = PlaceDetailViewFactory.commentCountLabel()

    // Send-arrow: fires the same standard share as the nav-bar share button
    // (shareButtonTapped), sitting inline with like/comment like Instagram.

    private lazy var followButton: UIButton = PlaceDetailViewFactory.followButton()

    // Follow state survives place reassignment (like/refresh responses may not
    // carry isFollowing) — seeded from the server copy, updated optimistically
    private var isFollowingPlace = false
    /// The bell: this follower gets the store's new specials, events and news
    private var followAlertsOn = false
    private lazy var alertsBellButton: UIButton = {
        let button = UIButton.iconButton(systemName: "bell", pointSize: 18)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.accessibilityLabel = "Alerts from this place"
        return button
    }()
    /// What Follow and the bell do (Wes, 2026-10-21: put an ⓘ next to it)
    private let followInfoButton: UIButton = PlaceDetailViewFactory.checkInInfoButton()
    private var alertsBellWidth: NSLayoutConstraint?
    private var alertsBellGap: NSLayoutConstraint?
    private var placeFollowersCount = 0
    
    // MARK: - Comments Section UI
    private let commentsSection: UIView = PlaceDetailViewFactory.commentsSection()
    
    private let commentsSectionTitle: UILabel = PlaceDetailViewFactory.commentsSectionTitle()
    
    private let viewAllCommentsButton: UIButton = PlaceDetailViewFactory.viewAllCommentsButton()
    
    private let commentsStackView: UIStackView = PlaceDetailViewFactory.commentsStackView()
    
    private var displayedComments: [PlaceComment] = []
    
    private let ratingImageView: UIImageView = PlaceDetailViewFactory.ratingImageView()
    
    private let ratingLabel: UILabel = PlaceDetailViewFactory.ratingLabel()
    
    private let descriptionLabel: UILabel = PlaceDetailViewFactory.descriptionLabel()

    /// The saver's personal 0–10 score ("Your rating: 8/10" / "Wes's rating:
    /// 8/10") — distinct from the Google rating chip above
    private let userRatingLabel: UILabel = PlaceDetailViewFactory.userRatingLabel()
    
    private let addressLabel: UILabel = PlaceDetailViewFactory.addressLabel()
    
    private let hoursLabel: UILabel = PlaceDetailViewFactory.hoursLabel()
    /// "Good to know": what it serves and offers, from Google (2026-10-29)
    private let goodToKnowLabel: UILabel = PlaceDetailViewFactory.hoursLabel()
    /// "On tap now" (Brew Journal): hidden until the place has a tap list
    private let tapListView = PlaceTapListView()
    /// What the tap list read returned, handed to See all
    private var onTapBeers: [TapBeer] = []
    /// Google lists the place as closed
    private let closedNoticeLabel: UILabel = {
        let label = PlaceDetailViewFactory.hoursLabel()
        label.textColor = Constants.Colors.danger
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .semibold)
        return label
    }()

    // About card: description + hours in one grouped card (phone/website live
    // only in the quick-action chips, not repeated as text)
    private let aboutCardView: UIView = PlaceDetailViewFactory.aboutCardView()

    private let aboutStackView: UIStackView = PlaceDetailViewFactory.aboutStackView()

    private let aboutTitleLabel: UILabel = PlaceDetailViewFactory.aboutTitleLabel()

    private var aboutTopConstraint: NSLayoutConstraint?
    private var aboutHeightConstraint: NSLayoutConstraint?

    // Saver count feeds the merged "Added by X · saved by N people" row
    private var savedByCount = 0

    // Places imported via Apple Maps stored contact info only inside the
    // description text ("Phone: …" / "Website: …") — recover it so the
    // quick-action chips can own it and the About card doesn't repeat it.
    // Computed (not lazy): an owner's contact save must refresh these.
    private var effectivePhone: String? {
        place.phone ?? Self.descriptionValue(in: place.description, prefix: "Phone:")
    }

    private var effectiveWebsite: String? {
        place.website ?? Self.descriptionValue(in: place.description, prefix: "Website:")
    }

    private static func descriptionValue(in description: String?, prefix: String) -> String? {
        guard let description = description else { return nil }
        for line in description.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix(prefix) {
                let value = String(trimmed.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
                return value.isEmpty ? nil : value
            }
        }
        return nil
    }

    private let mapView: MKMapView = PlaceDetailViewFactory.mapView()
    
    private let notesTitleLabel: UILabel = PlaceDetailViewFactory.notesTitleLabel()
    
    private let notesButtonsStackView: UIStackView = PlaceDetailViewFactory.notesButtonsStackView()
    
    private let notesEditButton: UIButton = PlaceDetailViewFactory.notesEditButton()
    
    private let notesLabel: UILabel = PlaceDetailViewFactory.notesLabel()
    
    private let addNotesButton: UIButton = PlaceDetailViewFactory.addNotesButton()
    
    // MARK: - Photos Section UI Elements
    private let photosTitleLabel: UILabel = PlaceDetailViewFactory.photosTitleLabel()
    
    private let photosButtonsStackView: UIStackView = PlaceDetailViewFactory.photosButtonsStackView()
    
    private let photosEditButton: UIButton = PlaceDetailViewFactory.photosEditButton()
    
    private let addPhotoButton: UIButton = PlaceDetailViewFactory.addPhotoButton()
    
    private let tagsTitleLabel: UILabel = PlaceDetailViewFactory.tagsTitleLabel()
    
    private let tagsStackView: UIStackView = PlaceDetailViewFactory.tagsStackView()
    
    
    private let websiteButton = UIButton.rowButton(title: "Website", systemName: "globe")

    private let phoneButton = UIButton.rowButton(title: "Call", systemName: "phone")

    /// The store's Instagram / Facebook / X buttons; no height and no gap
    /// until the store has set one (2026-11-24)
    private let socialLinksRowView = PlaceSocialLinksRowView()
    private var socialLinksTopConstraint: NSLayoutConstraint?
    private var socialLinksHeightConstraint: NSLayoutConstraint?
    
    private let circleInfoView: UIView = PlaceDetailViewFactory.circleInfoView()
    
    private let circleNameLabel: UILabel = PlaceDetailViewFactory.circleNameLabel()
    
    private let circleButton: UIButton = PlaceDetailViewFactory.circleButton()
    
    // MARK: - Init
    
    /// Opened from a store's row in Store Rewards: once the store's card has
    /// loaded, scroll to it (2026-11-01)
    var scrollsToStoreRewards = false

    init(place: Place, circle: Circle? = nil) {
        self.place = place
        self.circle = circle
        super.init(nibName: nil, bundle: nil)
        
        Logger.debug("PlaceDetailViewController init for place: \(place.name)")
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    /// Set before pushing when the tap that got here was ABOUT a comment
    /// ("X commented on…", "X liked a comment on…") — lands the user in the
    /// comments instead of at the top of the place page.
    var showCommentsOnAppear = false

    /// Set before pushing from an "added a photo" activity: the page's photos
    /// land on that photo (Wes, 2026-12-15: "brought me to the store home page,
    /// not the new image within the store view"). It used to pop the full-screen
    /// viewer over the page, which waited on the venue's photos and gave up if
    /// anything else was on screen; a tap on the photo still opens it full size.
    var photoToOpenOnAppear: String?
    private var hasAppeared = false
    /// The venue as the opener already fetched it (an activity tap): the page
    /// starts with its photo library instead of waiting on the same request
    /// again (Wes, 2026-12-15: "Took a little long to load"). Still refreshed.
    var preloadedGlobalPlace: GlobalPlaceResponse?

    private func openPendingPhotoIfReady() {
        guard let target = photoToOpenOnAppear else { return }
        if target.isEmpty { photoToOpenOnAppear = nil; return }
        // The strip keeps landing on it through every later rebuild, until they swipe
        if mediaCarouselView.landOnPhotoURL != target { mediaCarouselView.landOnPhotoURL = target }
        // The first build holds the save's photos in their own order; the
        // venue's library (the order shown for good) comes after. Stay hidden
        // until then, so the strip doesn't land, jump and land again.
        let libraryReady = globalPlace != nil || place.globalPlaceId == nil
        guard libraryReady else {
            mediaCarouselView.hold()
            if !photoHoldTimerStarted {
                photoHoldTimerStarted = true
                // Never a blank strip: if the library is slow or fails, show what's there
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                    guard let self, self.photoToOpenOnAppear != nil else { return }
                    self.photoToOpenOnAppear = nil
                    self.mediaCarouselView.landOnPhotoURL = nil
                }
            }
            return
        }
        photoToOpenOnAppear = nil
        if mediaCarouselView.show(photoURL: target) {
            mediaCarouselView.revealIfHeld()
        } else {
            // Not in the library (removed since): the first photo it is
            mediaCarouselView.landOnPhotoURL = nil
        }
    }
    private var photoHoldTimerStarted = false


    @objc private func handleStoreDetailsChanged(_ note: Notification) {
        let changedId = note.userInfo?["globalPlaceId"] as? String
        guard changedId == nil || changedId == (place.globalPlaceId ?? place.id) else { return }
        PlaceService.shared.fetchPlaceById(id: place.id) { [weak self] result in
            guard case .success(let updated) = result else { return }
            DispatchQueue.main.async {
                self?.place = updated
                self?.configureUI()
            }
        }
    }

    /// A scan or code changed the viewer's points: the store card's balance refetches
    @objc private func handleRewardPointsChanged() {
        guard placeVenueData?.venue != nil else { return }
        venueLoader.loadVenueRewards()
    }

    /// The venue this page shows, so a store-QR scan can tell whether the
    /// store's page is already open
    var shownGlobalPlaceId: String { place.globalPlaceId ?? place.id }

    /// The place record, the store card (offers, menu, your open orders)
    /// and the partner buttons, fresh from the server
    @objc private func pullToRefresh() {
        refreshPlaceFromServer()
        venueLoader.loadVenueRewards()
        // The venue callbacks end the spinner; this is the fallback
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.pullRefresh.endRefreshing() }
    }

    @objc private func handleStoreOrdersChanged() {
        // The owner's counts, or the customer's own order row, moved
        guard placeVenueData?.isOwner == true || placeVenueData?.myOrder != nil || !(placeVenueData?.myOrders ?? []).isEmpty else { return }
        venueLoader.loadVenueRewards()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        // A clip never keeps playing behind another screen
        mediaCarouselView.isPlaybackActive = false
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        mediaCarouselView.isPlaybackActive = true
        // Back from Manage Store, Orders or an order's status: the owner
        // bar's counts or the customer's order row may have moved
        if hasAppeared, placeVenueData?.isOwner == true || placeVenueData?.myOrder != nil || !(placeVenueData?.myOrders ?? []).isEmpty { venueLoader.loadVenueRewards() }
        hasAppeared = true
        openPendingPhotoIfReady()
        runOwnPlaceGuideIfSent()
        runScanGuideIfSent()
        runSuggestedPlaceGuideIfSent()
        if showCommentsOnAppear {
            showCommentsOnAppear = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                self?.commentButtonTapped()
            }
        }
    }

    // MARK: - Lifecycle
    
    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(self, selector: #selector(handleCheckInCreated(_:)), name: .checkInCreated, object: nil)
        // A clip just posted (from this page or anywhere) shows in the carousel
        NotificationCenter.default.addObserver(self, selector: #selector(handleMomentUploaded), name: .momentUploaded, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handlePlaceRatingChanged(_:)), name: .placeRatingChanged, object: nil)
        // The owner bar counts new orders: refresh it when they change
        NotificationCenter.default.addObserver(self, selector: #selector(handleStoreOrdersChanged), name: VenueOrdersViewController.ordersChanged, object: nil)
        scrollView.alwaysBounceVertical = true
        scrollView.refreshControl = pullRefresh
        pullRefresh.addTarget(self, action: #selector(pullToRefresh), for: .valueChanged)
        NotificationCenter.default.addObserver(self, selector: #selector(handleRewardPointsChanged), name: .rewardPointsDidChange, object: nil)
        // The owner edited the store's details in Manage Store: show them here
        NotificationCenter.default.addObserver(self, selector: #selector(handleStoreDetailsChanged(_:)), name: .storeDetailsChanged, object: nil)
        // "★ Your rating" / "Been here? Rate it" opens the rating sheet
        userRatingLabel.numberOfLines = 2
        userRatingLabel.isUserInteractionEnabled = true
        userRatingLabel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(userRatingTapped)))
        Logger.debug("PlaceDetailViewController viewDidLoad")
        
        // Set up media capture service
        mediaCaptureService.delegate = self
        
        // Track place viewed event
        AnalyticsService.shared.logEvent(AnalyticsService.Events.placeViewed, parameters: [
            "place_id": place.id,
            "place_name": place.name,
            "has_circle": place.circleId != nil
        ])
        
        // Configure scroll view behavior
        scrollView.contentInsetAdjustmentBehavior = .automatic
        scrollView.contentInset = UIEdgeInsets(top: 0, left: 0, bottom: 20, right: 0)
        
        // If circle is not provided and circleId is not empty, fetch it
        if circle == nil && place.circleId != nil && !place.circleId!.isEmpty {
            fetchCircle()
        }

        // Load user's circles for check-in detection
        loadUserCircles()

        // Free Apple Look Around street imagery: auto-shows for photo-less
        // places, otherwise arms the Photos/Look Around toggle. This whole
        // pipeline existed but was never invoked — "street view" silently
        // never fired anywhere in the app.
        autoLoadStreetView()
        
        // Opened with the venue in hand: use it now, refresh behind it
        if let preloaded = preloadedGlobalPlace {
            globalPlace = preloaded.globalPlace
            canEditDetails = preloaded.detailRights?.canEdit ?? false
            preloadedGlobalPlace = nil
        }
        // Try to load GlobalPlace data for better attribution
        loadGlobalPlaceData()
        loadPlaceMoments()

        // Rewards venue (offers + announcements), if this place has one
        loadVenueRewards()
        loadTapList()

        // Partner action chips (Delivery / Reserve / Ride), if any apply
        loadPartnerActions()

        // Load who saved this place for the saved-by row
        loadPlaceSavers()

        // The place object handed in by the parent list can be stale (lists
        // don't refetch) — refresh it so photos added elsewhere show up
        refreshPlaceFromServer()

        // Viewing another user's copy of a venue we ALSO saved: private notes
        // live on OUR save record, so resolve it for the notes section
        loadMySaveOfVenueIfNeeded()

        setupUI()
        configureUI()
        setupMap()
        
        // Set up media carousel
        updateMediaCarousel()
        mediaCarouselView.delegate = self
        
        // Look Around button removed 2026-08-11: its toggle only relabeled
        // itself — updateMediaCarousel never rendered the street-view image
        
        // Mark place as viewed if it was marked as new
        if place.isNew == true {
            markPlaceAsViewed()
        }
        
        // Rating comes from the canonical venue overlay on the API response;
        // places without one just don't show a rating. (This used to trigger
        // a billed Google Autocomplete + Details lookup on every view of an
        // unrated place.)


        // Listen for place added notification from modal AddPlaceViewController
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handlePlaceAddedToCircle(_:)),
            name: .placeAddedToCircle,
            object: nil
        )
    }
    
    deinit {
        NotificationCenter.default.removeObserver(self)
    }
    
    @objc private func handlePlaceAddedToCircle(_ notification: Notification) {
        // Place was successfully added from the modal AddPlaceViewController
        // Hide the add button since the place is now in user's circle
        DispatchQueue.main.async { [weak self] in
            self?.setAddToCircleVisible(false)
            self?.updateAddressTitleConstraint()
            
            // Show a subtle success message
            let successView = UIView()
            successView.backgroundColor = Constants.Colors.primary
            successView.layer.cornerRadius = 8
            successView.translatesAutoresizingMaskIntoConstraints = false
            
            let checkIcon = UIImageView(image: UIImage(systemName: "checkmark.circle.fill"))
            checkIcon.tintColor = .white
            checkIcon.translatesAutoresizingMaskIntoConstraints = false
            
            let label = UILabel()
            label.text = "Added to your circle"
            label.textColor = .white
            label.font = UIFont.systemFont(ofSize: 14, weight: .medium)
            label.translatesAutoresizingMaskIntoConstraints = false
            
            successView.addSubview(checkIcon)
            successView.addSubview(label)
            
            self?.view.addSubview(successView)
            
            NSLayoutConstraint.activate([
                checkIcon.leadingAnchor.constraint(equalTo: successView.leadingAnchor, constant: 12),
                checkIcon.centerYAnchor.constraint(equalTo: successView.centerYAnchor),
                checkIcon.widthAnchor.constraint(equalToConstant: 20),
                checkIcon.heightAnchor.constraint(equalToConstant: 20),
                
                label.leadingAnchor.constraint(equalTo: checkIcon.trailingAnchor, constant: 8),
                label.trailingAnchor.constraint(equalTo: successView.trailingAnchor, constant: -12),
                label.centerYAnchor.constraint(equalTo: successView.centerYAnchor),
                
                successView.bottomAnchor.constraint(equalTo: self?.view.safeAreaLayoutGuide.bottomAnchor ?? successView.bottomAnchor, constant: -20),
                successView.centerXAnchor.constraint(equalTo: self?.view.centerXAnchor ?? successView.centerXAnchor),
                successView.heightAnchor.constraint(equalToConstant: 44)
            ])
            
            successView.alpha = 0
            successView.transform = CGAffineTransform(translationX: 0, y: 20)
            
            UIView.animate(withDuration: 0.3, animations: {
                successView.alpha = 1
                successView.transform = .identity
            }) { _ in
                UIView.animate(withDuration: 0.3, delay: 2.0, options: [], animations: {
                    successView.alpha = 0
                    successView.transform = CGAffineTransform(translationX: 0, y: 20)
                }) { _ in
                    successView.removeFromSuperview()
                }
            }
        }
    }
    
    // MARK: - Data Fetching
    
    private func fetchCircle() {
        guard let circleId = place.circleId, !circleId.isEmpty else { return }
        // In a real app, we would fetch circle details from the API using the circle ID
        CircleService.shared.fetchCircleById(id: circleId) { [weak self] result in
            switch result {
            case .success(let circle):
                self?.circle = circle
                DispatchQueue.main.async {
                    self?.updateCircleInfo()
                }
            case .failure(let error):
                Logger.debug("Failed to fetch circle: \(error.localizedDescription)")
            }
        }
    }
    
    private func markPlaceAsViewed() {
        // Mark this place as viewed to clear the red dot
        // Only mark if place belongs to a circle
        guard let circleId = place.circleId, !circleId.isEmpty else {
            Logger.debug("Place has no circleId, skipping mark as viewed")
            return
        }
        
        NetworkManager.shared.markPlaceAsViewed(placeId: place.id, circleId: circleId) { error in
            if let error = error {
                Logger.debug("Error marking place as viewed: \(error)")
            } else {
                Logger.debug("Successfully marked place as viewed")
            }
        }
    }
    
    // MARK: - UI Setup
    
    private func setupUI() {
        view.backgroundColor = Constants.Colors.background
        // No nav-bar title: the header block below already leads with the
        // place name — showing it twice wasted the top of the screen
        title = nil

        // Share: a link to send, or a QR to hold up so the person across the
        // table saves it (Scan Actions, Wes 2026-11-11)
        let shareBarButton = UIBarButtonItem(image: UIImage(systemName: "square.and.arrow.up"), menu: shareMenu())
        shareBarButton.accessibilityLabel = "Share"
        navigationItem.rightBarButtonItem = shareBarButton
        
        // Add close button if presented modally
        if presentingViewController != nil && navigationController?.viewControllers.first == self {
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .close,
                target: self,
                action: #selector(closeButtonTapped)
            )
        }
        
        // Add subviews
        view.addSubview(scrollView)
        scrollView.addSubview(contentView)

        // Name row (name + category chip) sits ABOVE the photo, directly on
        // the scroll content — the photo and the info card hang below it
        contentView.addSubview(nameLabel)
        contentView.addSubview(categoryLabel)
        contentView.addSubview(categoryEditButton)

        // Media carousel below the name row
        contentView.addSubview(mediaCarouselView)
        
        // Add photo control buttons on top of image view
        mediaCarouselView.addSubview(editImageButton)
        // mediaCarouselView.addSubview(updateInfoButton) // Commented - automatic migration handles this
        mediaCarouselView.isUserInteractionEnabled = true
        
        // The check-in strip lives between the photo and the info card, so
        // the first thing under the picture is your own relationship with
        // the place.
        // An order in progress comes before everything else on the page
        contentView.addSubview(orderBannerView)
        contentView.addSubview(ownerTopCardView)
        ownerTopCardView.translatesAutoresizingMaskIntoConstraints = false
        ownerTopCardView.delegate = self
        orderBannerView.onTap = { [weak self] order in self?.openMyOrder(order) }
        orderBannerView.onTicketTap = { [weak self] ticket in
            guard let self else { return }
            RewardTicketBar.present(ticket, from: self)
        }
        contentView.addSubview(topActionsStack)
        // The ⓘ leads the row, before Check In, instead of squeezed between
        // the buttons (Wes, 2026-11-02)
        checkInStripView.addArrangedSubview(checkInInfoButton)
        checkInStripView.addArrangedSubview(checkInHistoryLabel)
        checkInStripView.addArrangedSubview(checkInHereButton)
        checkInStripView.addArrangedSubview(getRewardsButton)
        checkInStripView.addArrangedSubview(orderButton)
        // A long history line gives way before any button does.
        checkInHistoryLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let checkInSpacer = UIView()
        checkInSpacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        checkInStripView.addArrangedSubview(checkInSpacer)
        checkInHereButton.addTarget(self, action: #selector(checkInRowButtonTapped), for: .touchUpInside)
        checkInInfoButton.addTarget(self, action: #selector(checkInInfoTapped), for: .touchUpInside)
        getRewardsButton.addTarget(self, action: #selector(getRewardsTapped), for: .touchUpInside)
        orderButton.addTarget(self, action: #selector(orderTapped), for: .touchUpInside)
        actionBarView.onTap = { [weak self] tile in self?.actionTileTapped(tile) }
        actionCaptionInfoButton.addTarget(self, action: #selector(checkInInfoTapped), for: .touchUpInside)
        actionCaptionLabel.isUserInteractionEnabled = true
        actionCaptionLabel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(checkInInfoTapped)))
        NotificationCenter.default.addObserver(self, selector: #selector(actionBarPreferenceChanged),
                                               name: PlaceActionBarPreference.changed, object: nil)
        refreshActionBar()

        // Add info container after image view
        contentView.addSubview(infoContainerView)
        
        infoContainerView.addSubview(ratingView)

        // About card groups description + hours (hidden arranged subviews
        // collapse inside the stack, so partial data needs no special casing)
        infoContainerView.addSubview(aboutCardView)
        aboutCardView.addSubview(aboutStackView)
        aboutStackView.addArrangedSubview(aboutTitleLabel)
        aboutStackView.addArrangedSubview(closedNoticeLabel)
        aboutStackView.addArrangedSubview(userRatingLabel)
        aboutStackView.addArrangedSubview(descriptionLabel)
        aboutStackView.addArrangedSubview(hoursLabel)
        aboutStackView.addArrangedSubview(goodToKnowLabel)
        aboutStackView.addArrangedSubview(tapListView)
        tapListView.onSeeAll = { [weak self] in self?.openTapList() }

        // Add tap gesture recognizer for clickable URLs in description
        let descriptionTapGesture = UITapGestureRecognizer(target: self, action: #selector(descriptionLabelTapped(_:)))
        descriptionLabel.addGestureRecognizer(descriptionTapGesture)

        // Add tap gesture recognizer for clickable username in creator label
        let creatorTapGesture = UITapGestureRecognizer(target: self, action: #selector(creatorLabelTapped(_:)))
        creatorLabel.addGestureRecognizer(creatorTapGesture)

        // Merged social-proof row: "Added by X · saved by N people".
        // The creator name (creatorLabel) opens the profile; the facepile,
        // chevron, or row background opens the savers list.
        infoContainerView.addSubview(savedByView)
        savedByView.addSubview(savedByFacepileView)
        savedByView.addSubview(creatorLabel)
        savedByView.addSubview(savedByChevron)
        let savedByTapGesture = UITapGestureRecognizer(target: self, action: #selector(showSaversList))
        savedByView.addGestureRecognizer(savedByTapGesture)

        infoContainerView.addSubview(practicalButtonsStackView)
        // (checkInHistoryLabel lives in the check-in strip above; adding it here
        // too pulled it out of the row and left it unconstrained)
        infoContainerView.addSubview(addressLabel)
        // (hoursLabel lives in the About card's stack; adding it here too
        // pulled it out and left "Open today" floating at the top, 2026-12-04)
        infoContainerView.addSubview(mapView)
        infoContainerView.addSubview(venueRewardsView)
        venueRewardsView.delegate = self
        infoContainerView.addSubview(partnerActionsRowView)
        partnerActionsRowView.translatesAutoresizingMaskIntoConstraints = false
        partnerActionsRowView.delegate = self

        // Always add notes labels - visibility will be controlled in configureUI
        infoContainerView.addSubview(notesTitleLabel)
        infoContainerView.addSubview(notesButtonsStackView)
        notesButtonsStackView.addArrangedSubview(notesEditButton)
        notesButtonsStackView.addArrangedSubview(addNotesButton)
        infoContainerView.addSubview(notesLabel)
        
        // Photos & Moments: the place's one photo library and every moment
        // posted here — for everyone, not just the person who saved it
        let canEdit = place.isAddedByCurrentUser || isHomeOrWorkPlace
        infoContainerView.addSubview(photosMomentsView)
        
        if let tags = place.tags, !tags.isEmpty {
            infoContainerView.addSubview(tagsTitleLabel)
            infoContainerView.addSubview(tagsStackView)
        }
        
        // Quick actions row: Directions / Call / Website. Checking in is
        // "Check in here" under the photo and the icon in the nav bar; the
        // third copy here was dropped (Wes, 2026-10-21). Edit and Report
        // live in the ••• menu.
        practicalButtonsStackView.addArrangedSubview(directionsRowButton)
        directionsRowButton.addTarget(self, action: #selector(directionsButtonTapped), for: .touchUpInside)

        if effectivePhone != nil {
            practicalButtonsStackView.addArrangedSubview(phoneButton)
            phoneButton.addTarget(self, action: #selector(phoneButtonTapped), for: .touchUpInside)
        }

        if effectiveWebsite != nil {
            practicalButtonsStackView.addArrangedSubview(websiteButton)
            websiteButton.addTarget(self, action: #selector(websiteButtonTapped), for: .touchUpInside)
        }

        // Add action buttons container before circle info. The send-arrow mirrors
        // the nav-bar share button so sharing is reachable inline too.
        infoContainerView.addSubview(actionButtonsContainer)
        actionButtonsContainer.addSubview(likeButton)
        actionButtonsContainer.addSubview(likeCountLabel)
        actionButtonsContainer.addSubview(commentButton)
        actionButtonsContainer.addSubview(commentCountLabel)
        actionButtonsContainer.addSubview(addToCircleButton)
        actionButtonsContainer.addSubview(followButton)
        actionButtonsContainer.addSubview(alertsBellButton)
        actionButtonsContainer.addSubview(followInfoButton)

        // Add comments section
        infoContainerView.addSubview(commentsSection)
        commentsSection.addSubview(commentsSectionTitle)
        commentsSection.addSubview(viewAllCommentsButton)
        commentsSection.addSubview(commentsStackView)

        // Add targets for action buttons
        likeButton.addTarget(self, action: #selector(likeButtonTapped), for: .touchUpInside)
        followButton.addTarget(self, action: #selector(followButtonTapped), for: .touchUpInside)
        // "Following" always fits; the Add to Circle button gives way first
        followButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        followButton.setContentHuggingPriority(.required, for: .horizontal)
        alertsBellButton.addTarget(self, action: #selector(alertsBellTapped), for: .touchUpInside)
        followInfoButton.addTarget(self, action: #selector(followInfoTapped), for: .touchUpInside)
        commentButton.addTarget(self, action: #selector(commentButtonTapped), for: .touchUpInside)
        viewAllCommentsButton.addTarget(self, action: #selector(commentButtonTapped), for: .touchUpInside)
        
        // Add tap gesture to like count label to show likes list
        let likeCountTapGesture = UITapGestureRecognizer(target: self, action: #selector(showLikesList))
        likeCountLabel.addGestureRecognizer(likeCountTapGesture)
        
        // Add circle info
        infoContainerView.addSubview(circleInfoView)
        circleInfoView.addSubview(circleNameLabel)
        circleInfoView.addSubview(circleButton)
        circleButton.addTarget(self, action: #selector(circleButtonTapped), for: .touchUpInside)
        
        // Add target for update info button
        // updateInfoButton.addTarget(self, action: #selector(updateInfoButtonTapped), for: .touchUpInside) // Commented - automatic migration
        
        // Add target for edit image button
        editImageButton.addTarget(self, action: #selector(editImageButtonTapped(_:)), for: .touchUpInside)
        
        // Add target for notes edit button
        notesEditButton.addTarget(self, action: #selector(notesEditButtonTapped), for: .touchUpInside)
        
        // Add target for add notes button
        addNotesButton.addTarget(self, action: #selector(addNotesButtonTapped), for: .touchUpInside)
        
        // Add target for photo buttons
        photosEditButton.addTarget(self, action: #selector(editImageButtonTapped(_:)), for: .touchUpInside)
        addPhotoButton.addTarget(self, action: #selector(editImageButtonTapped(_:)), for: .touchUpInside)
        
        ratingView.addSubview(ratingImageView)
        ratingView.addSubview(ratingLabel)
        
        // Add tap gesture to rating view for Google reviews
        let ratingTapGesture = UITapGestureRecognizer(target: self, action: #selector(ratingViewTapped))
        ratingView.addGestureRecognizer(ratingTapGesture)
        
        // Add navigation bar buttons — everything else lives in the ••• menu
        let moreButton = UIBarButtonItem(image: UIImage(systemName: "ellipsis.circle"), style: .plain, target: self, action: #selector(moreButtonTapped))
        // Check-in at the top of every place view (same icon everywhere)
        let checkInBarButton = UIBarButtonItem(
            image: .checkInIcon,
            style: .plain,
            target: self,
            action: #selector(checkInRowButtonTapped)
        )
        checkInBarButton.accessibilityLabel = "Check in"
        // share lives in the nav bar (rightBarButtonItem above)
        navigationItem.rightBarButtonItems = [moreButton, navigationItem.rightBarButtonItem!, checkInBarButton]
        
        // Layout constraints
        let bannerGap = topActionsStack.topAnchor.constraint(equalTo: ownerTopCardView.bottomAnchor, constant: 0)
        // The owner's store card: under the order banner, zero height unless it's their store
        let ownerGap = ownerTopCardView.topAnchor.constraint(equalTo: orderBannerView.bottomAnchor, constant: 0)
        let ownerHeight = ownerTopCardView.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            ownerGap, ownerHeight,
            ownerTopCardView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            ownerTopCardView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium)
        ])
        ownerTopCardView.clipsToBounds = true
        ownerTopCardGap = ownerGap
        ownerTopCardHeight = ownerHeight
        let ratingTop = ratingView.topAnchor.constraint(equalTo: actionButtonsContainer.bottomAnchor, constant: Constants.Spacing.small)
        let ratingHeight = ratingView.heightAnchor.constraint(equalToConstant: Self.ratingRowHeight)
        ratingTopConstraint = ratingTop
        ratingHeightConstraint = ratingHeight
        orderBannerGap = bannerGap
        NSLayoutConstraint.activate([
            // Scroll view
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            
            // Content view
            contentView.topAnchor.constraint(equalTo: scrollView.topAnchor),
            contentView.leadingAnchor.constraint(equalTo: scrollView.leadingAnchor),
            contentView.trailingAnchor.constraint(equalTo: scrollView.trailingAnchor),
            contentView.bottomAnchor.constraint(equalTo: scrollView.bottomAnchor),
            contentView.widthAnchor.constraint(equalTo: scrollView.widthAnchor),
            
            // Name label — leads the page, above the photo
            nameLabel.topAnchor.constraint(equalTo: contentView.topAnchor, constant: Constants.Spacing.medium),
            nameLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            nameLabel.trailingAnchor.constraint(lessThanOrEqualTo: categoryLabel.leadingAnchor, constant: -Constants.Spacing.small),

            // Category label
            categoryLabel.topAnchor.constraint(equalTo: nameLabel.topAnchor),
            categoryLabel.trailingAnchor.constraint(equalTo: categoryEditButton.leadingAnchor, constant: -Constants.Spacing.small),
            categoryLabel.heightAnchor.constraint(equalToConstant: 24),

            // Category edit button
            categoryEditButton.topAnchor.constraint(equalTo: nameLabel.topAnchor),
            categoryEditButton.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            categoryEditButton.widthAnchor.constraint(equalToConstant: 24),
            categoryEditButton.heightAnchor.constraint(equalToConstant: 24),

            // Image view — hangs below the name row
            mediaCarouselView.topAnchor.constraint(equalTo: nameLabel.bottomAnchor, constant: Constants.Spacing.medium),
            mediaCarouselView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor),
            mediaCarouselView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor),
            mediaCarouselView.heightAnchor.constraint(equalToConstant: 300),
            
            // Edit Image button - positioned within imageView
            editImageButton.bottomAnchor.constraint(equalTo: mediaCarouselView.bottomAnchor, constant: -16),
            editImageButton.trailingAnchor.constraint(equalTo: mediaCarouselView.trailingAnchor, constant: -16),
            editImageButton.heightAnchor.constraint(equalToConstant: 32),
            editImageButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 100),
            
            // Update Info button - commented out as automatic migration handles this
            // updateInfoButton.bottomAnchor.constraint(equalTo: mediaCarouselView.bottomAnchor, constant: -16),
            // updateInfoButton.trailingAnchor.constraint(equalTo: editImageButton.leadingAnchor, constant: -8),
            // updateInfoButton.heightAnchor.constraint(equalToConstant: 32),
            // updateInfoButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 100),
            
            
            // Order banner — directly under the photo, zero height while there's no open order
            orderBannerView.topAnchor.constraint(equalTo: mediaCarouselView.bottomAnchor, constant: Constants.Spacing.small),
            orderBannerView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            orderBannerView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),

            // Check-in strip — under the banner (or the photo, when the banner is hidden)
            bannerGap,
            topActionsStack.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            topActionsStack.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),

            // Info container view - positioned below the strip with padding
            infoContainerView.topAnchor.constraint(equalTo: topActionsStack.bottomAnchor, constant: Constants.Spacing.small),
            infoContainerView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor),
            infoContainerView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor),
            infoContainerView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            
            ratingHeight,

            // Rating image view
            ratingImageView.leadingAnchor.constraint(equalTo: ratingView.leadingAnchor, constant: Constants.Spacing.small),
            ratingImageView.centerYAnchor.constraint(equalTo: ratingView.centerYAnchor),
            ratingImageView.widthAnchor.constraint(equalToConstant: 18),
            ratingImageView.heightAnchor.constraint(equalToConstant: 18),

            // Rating label
            ratingLabel.leadingAnchor.constraint(equalTo: ratingImageView.trailingAnchor, constant: Constants.Spacing.small),
            ratingLabel.trailingAnchor.constraint(equalTo: ratingView.trailingAnchor, constant: -Constants.Spacing.small),
            ratingLabel.centerYAnchor.constraint(equalTo: ratingView.centerYAnchor),

            // Merged social-proof row: facepile + "Added by X · saved by N people" + chevron
            savedByView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            savedByView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),

            savedByFacepileView.leadingAnchor.constraint(equalTo: savedByView.leadingAnchor, constant: Constants.Spacing.small),
            savedByFacepileView.centerYAnchor.constraint(equalTo: savedByView.centerYAnchor),

            creatorLabel.leadingAnchor.constraint(equalTo: savedByFacepileView.trailingAnchor, constant: Constants.Spacing.small),
            creatorLabel.centerYAnchor.constraint(equalTo: savedByView.centerYAnchor),
            creatorLabel.trailingAnchor.constraint(lessThanOrEqualTo: savedByChevron.leadingAnchor, constant: -Constants.Spacing.small),

            savedByChevron.trailingAnchor.constraint(equalTo: savedByView.trailingAnchor, constant: -Constants.Spacing.small),
            savedByChevron.centerYAnchor.constraint(equalTo: savedByView.centerYAnchor),
            savedByChevron.widthAnchor.constraint(equalToConstant: 14),
            savedByChevron.heightAnchor.constraint(equalToConstant: 14),

            // Action buttons container — leads the info card, directly below
            // the photo (heart/comment + Add to My Circle/Follow)
            actionButtonsContainer.topAnchor.constraint(equalTo: infoContainerView.topAnchor, constant: Constants.Spacing.small),
            actionButtonsContainer.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor),
            actionButtonsContainer.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor),
            actionButtonsContainer.heightAnchor.constraint(equalToConstant: 44),
            
            // Like button and count
            likeButton.leadingAnchor.constraint(equalTo: actionButtonsContainer.leadingAnchor, constant: Constants.Spacing.medium),
            likeButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            likeButton.widthAnchor.constraint(equalToConstant: 30),
            likeButton.heightAnchor.constraint(equalToConstant: 30),
            
            likeCountLabel.leadingAnchor.constraint(equalTo: likeButton.trailingAnchor, constant: 4),
            likeCountLabel.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            
            // Comment button and count
            commentButton.leadingAnchor.constraint(equalTo: likeCountLabel.trailingAnchor, constant: Constants.Spacing.medium),
            commentButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            commentButton.widthAnchor.constraint(equalToConstant: 30),
            commentButton.heightAnchor.constraint(equalToConstant: 30),
            
            commentCountLabel.leadingAnchor.constraint(equalTo: commentButton.trailingAnchor, constant: 4),
            commentCountLabel.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),

            // Send-arrow (share) sits inline after the comment count

            followButton.trailingAnchor.constraint(equalTo: actionButtonsContainer.trailingAnchor, constant: -Constants.Spacing.medium),
            followButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),

            // The bell sits just left of Follow, only while following
            alertsBellButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            alertsBellButton.heightAnchor.constraint(equalToConstant: 30),

            // The ⓘ explains Follow and the bell, just left of them
            followInfoButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            followInfoButton.trailingAnchor.constraint(equalTo: alertsBellButton.leadingAnchor, constant: -Constants.Spacing.small),

            // Add to Circle sits left of all of them, same size (sibling actions)
            addToCircleButton.trailingAnchor.constraint(equalTo: followInfoButton.leadingAnchor, constant: -Constants.Spacing.small),
            addToCircleButton.centerYAnchor.constraint(equalTo: actionButtonsContainer.centerYAnchor),
            addToCircleButton.leadingAnchor.constraint(greaterThanOrEqualTo: commentCountLabel.trailingAnchor, constant: Constants.Spacing.small),

            // About card (description + hours); collapses via the stored
            // top/height constraints below when there's nothing to show
            aboutCardView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            aboutCardView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),

            aboutStackView.topAnchor.constraint(equalTo: aboutCardView.topAnchor, constant: Constants.Spacing.small),
            aboutStackView.leadingAnchor.constraint(equalTo: aboutCardView.leadingAnchor, constant: Constants.Spacing.medium),
            aboutStackView.trailingAnchor.constraint(equalTo: aboutCardView.trailingAnchor, constant: -Constants.Spacing.medium),
            mapView.heightAnchor.constraint(equalToConstant: 160)
        ])

        if usesCombinedInfoCard {
            arrangeCombinedInfoCard()
            // like/follow → saved by → the About card
            savedByView.topAnchor.constraint(equalTo: actionButtonsContainer.bottomAnchor, constant: Constants.Spacing.small).isActive = true
        } else {
            NSLayoutConstraint.activate([
                // Rating view - under the social action row, hidden if no rating
                ratingTop,
                ratingView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                // Address label - one-liner under the rating
                addressLabel.topAnchor.constraint(equalTo: ratingView.bottomAnchor, constant: Constants.Spacing.small),
                addressLabel.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                addressLabel.trailingAnchor.constraint(lessThanOrEqualTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
                savedByView.topAnchor.constraint(equalTo: addressLabel.bottomAnchor, constant: Constants.Spacing.medium),
                // Practical actions row — after the social-proof row
                practicalButtonsStackView.topAnchor.constraint(equalTo: savedByView.bottomAnchor, constant: Constants.Spacing.medium),
                practicalButtonsStackView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                practicalButtonsStackView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
                practicalButtonsStackView.heightAnchor.constraint(equalToConstant: 44),
                // Map view - tap opens directions
                mapView.topAnchor.constraint(equalTo: aboutCardView.bottomAnchor, constant: Constants.Spacing.medium),
                mapView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                mapView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium)
            ])
        }

        // Partner action chips dock under the practical row; collapsed
        // (height 0, zero gap) until the catalog yields eligible groups, so
        // the layout is pixel-identical to pre-feature when the row is empty
        NSLayoutConstraint.activate([
            partnerActionsRowView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            partnerActionsRowView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium)
        ])
        // The store's social links sit between the practical row and the
        // partner chips, collapsed the same way while there are none
        infoContainerView.addSubview(socialLinksRowView)
        let socialTop = socialLinksRowView.topAnchor.constraint(
            equalTo: usesCombinedInfoCard ? aboutCardView.bottomAnchor : practicalButtonsStackView.bottomAnchor, constant: 0)
        let socialHeight = socialLinksRowView.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            socialLinksRowView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            socialLinksRowView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
            socialTop, socialHeight
        ])
        socialLinksTopConstraint = socialTop
        socialLinksHeightConstraint = socialHeight
        socialLinksRowView.onOpen = { url in UIApplication.shared.open(url) }
        let partnerTop = partnerActionsRowView.topAnchor.constraint(equalTo: socialLinksRowView.bottomAnchor, constant: 0)
        let partnerHeight = partnerActionsRowView.heightAnchor.constraint(equalToConstant: 0)
        partnerTop.isActive = true
        partnerHeight.isActive = true
        partnerActionsTopConstraint = partnerTop
        partnerActionsHeightConstraint = partnerHeight

        // About card collapses (top gap + height) when it has no content;
        // when visible, the height follows the stack's bottom instead
        let aboutTop = aboutCardView.topAnchor.constraint(
            equalTo: usesCombinedInfoCard ? savedByView.bottomAnchor : partnerActionsRowView.bottomAnchor, constant: Constants.Spacing.medium)
        let aboutBottom = aboutStackView.bottomAnchor.constraint(equalTo: aboutCardView.bottomAnchor, constant: -Constants.Spacing.small)
        aboutBottom.priority = .defaultHigh
        let aboutHeight = aboutCardView.heightAnchor.constraint(equalToConstant: 0)
        aboutHeight.isActive = false
        NSLayoutConstraint.activate([aboutTop, aboutBottom])
        aboutTopConstraint = aboutTop
        aboutHeightConstraint = aboutHeight

        // Social-proof row is always visible — it carries "Added by" from the
        // start; the saver count and facepile fill in once savers load
        let savedByHeight = savedByView.heightAnchor.constraint(equalToConstant: 40)
        savedByHeight.isActive = true
        savedByHeightConstraint = savedByHeight

        // Venue rewards section sits between the map and the notes; collapsed
        // (zero height, zero top gap) until a venue is found, mirroring the
        // savedByView pattern above
        let venueTop = venueRewardsView.topAnchor.constraint(
            equalTo: usesCombinedInfoCard ? partnerActionsRowView.bottomAnchor : mapView.bottomAnchor, constant: 0)
        let venueHeight = venueRewardsView.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            venueTop,
            venueRewardsView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            venueRewardsView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
            venueHeight
        ])
        venueRewardsTopConstraint = venueTop
        venueRewardsHeightConstraint = venueHeight

        // Dynamic constraints based on available data
        var lastAnchor: NSLayoutYAxisAnchor = venueRewardsView.bottomAnchor
        var additionalSpacing: CGFloat = Constants.Spacing.medium

        // Always set up notes constraints - visibility controlled in configureUI
        NSLayoutConstraint.activate([
            notesTitleLabel.topAnchor.constraint(equalTo: lastAnchor, constant: additionalSpacing),
            notesTitleLabel.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            
            notesButtonsStackView.centerYAnchor.constraint(equalTo: notesTitleLabel.centerYAnchor),
            notesButtonsStackView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
            
            notesLabel.topAnchor.constraint(equalTo: notesTitleLabel.bottomAnchor, constant: Constants.Spacing.tiny),
            notesLabel.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            notesLabel.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium)
        ])
        
        lastAnchor = notesLabel.bottomAnchor
        
        NSLayoutConstraint.activate([
            photosMomentsView.topAnchor.constraint(equalTo: lastAnchor, constant: additionalSpacing),
            photosMomentsView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            photosMomentsView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium)
        ])
        lastAnchor = photosMomentsView.bottomAnchor
        _ = canEdit
        
        // Add tags if available
        if let tags = place.tags, !tags.isEmpty {
            NSLayoutConstraint.activate([
                tagsTitleLabel.topAnchor.constraint(equalTo: lastAnchor, constant: additionalSpacing),
                tagsTitleLabel.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                
                tagsStackView.topAnchor.constraint(equalTo: tagsTitleLabel.bottomAnchor, constant: Constants.Spacing.tiny),
                tagsStackView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                tagsStackView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium)
            ])
            
            lastAnchor = tagsStackView.bottomAnchor
        }
        
        // Add comments section constraints
        NSLayoutConstraint.activate([
            commentsSection.topAnchor.constraint(equalTo: lastAnchor, constant: Constants.Spacing.large),
            commentsSection.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
            commentsSection.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
            
            commentsSectionTitle.topAnchor.constraint(equalTo: commentsSection.topAnchor, constant: Constants.Spacing.medium),
            commentsSectionTitle.leadingAnchor.constraint(equalTo: commentsSection.leadingAnchor, constant: Constants.Spacing.medium),
            
            viewAllCommentsButton.centerYAnchor.constraint(equalTo: commentsSectionTitle.centerYAnchor),
            viewAllCommentsButton.trailingAnchor.constraint(equalTo: commentsSection.trailingAnchor, constant: -Constants.Spacing.medium),
            
            commentsStackView.topAnchor.constraint(equalTo: commentsSectionTitle.bottomAnchor, constant: Constants.Spacing.small),
            commentsStackView.leadingAnchor.constraint(equalTo: commentsSection.leadingAnchor, constant: Constants.Spacing.medium),
            commentsStackView.trailingAnchor.constraint(equalTo: commentsSection.trailingAnchor, constant: -Constants.Spacing.medium),
            commentsStackView.bottomAnchor.constraint(equalTo: commentsSection.bottomAnchor, constant: -Constants.Spacing.medium)
        ])
        
        // Update lastAnchor to point to comments section
        lastAnchor = commentsSection.bottomAnchor
        
        // Add circle info only if we have a circle or circleId
        if circle != nil || (place.circleId != nil && !place.circleId!.isEmpty) {
            NSLayoutConstraint.activate([
                circleInfoView.topAnchor.constraint(equalTo: lastAnchor, constant: Constants.Spacing.large),
                circleInfoView.leadingAnchor.constraint(equalTo: infoContainerView.leadingAnchor, constant: Constants.Spacing.medium),
                circleInfoView.trailingAnchor.constraint(equalTo: infoContainerView.trailingAnchor, constant: -Constants.Spacing.medium),
                circleInfoView.heightAnchor.constraint(equalToConstant: 50),
                
                circleNameLabel.leadingAnchor.constraint(equalTo: circleInfoView.leadingAnchor, constant: Constants.Spacing.medium),
                circleNameLabel.centerYAnchor.constraint(equalTo: circleInfoView.centerYAnchor),
                
                circleButton.trailingAnchor.constraint(equalTo: circleInfoView.trailingAnchor, constant: -Constants.Spacing.medium),
                circleButton.centerYAnchor.constraint(equalTo: circleInfoView.centerYAnchor),
                
                circleInfoView.bottomAnchor.constraint(equalTo: infoContainerView.bottomAnchor, constant: -Constants.Spacing.medium)
            ])
        } else {
            // No circle info, just add bottom constraint
            lastAnchor.constraint(equalTo: infoContainerView.bottomAnchor, constant: -Constants.Spacing.medium).isActive = true
        }
        
        // Ensure all buttons on imageView are interactive
        mediaCarouselView.bringSubviewToFront(editImageButton)
        // mediaCarouselView.bringSubviewToFront(updateInfoButton) // Commented - automatic migration
        
        // Set up button actions
        categoryEditButton.addTarget(self, action: #selector(editButtonTapped), for: .touchUpInside)
    }
    
    private func configureUI() {
        // Set place details
        nameLabel.text = place.name
        configureSocialLinks()
        updateCheckInHistory()
        
        // Creator info
        configureCreatorInfo()
        
        // Add to Circle button
        configureAddToCircleButton()
        
        // Category - "Other" is noise, so hide the chip for it
        if place.displayCategory == "Other" {
            categoryLabel.text = ""
            categoryLabel.isHidden = true
        } else {
            categoryLabel.text = "  \(place.displayCategory)  " // Add padding with spaces
            categoryLabel.isHidden = false
        }

        // Set category color using centralized property
        categoryLabel.backgroundColor = place.category.color
        
        // Set default image - this will be called before street view loads
        configureDefaultImage()
        
        // Update edit button visibility based on whether user can edit this place
        let canEdit = place.isAddedByCurrentUser || isHomeOrWorkPlace
        // Anyone who can view the place can contribute photos — they're stored
        // in the shared Global Place system with "Photo by [name]" attribution,
        // and users can only delete their own. Owner-only actions (Street View
        // image, Remove Photo) are gated inside the action sheet instead.
        editImageButton.isHidden = false
        categoryEditButton.isHidden = !canEdit
        
        // Update photo section buttons visibility
        if canEdit {
            // Check if place has custom photos
            let hasCustomPhoto = (place.photos?.count ?? 0) > 0 || customImage != nil
            
            if hasCustomPhoto {
                addPhotoButton.isHidden = true
                photosEditButton.isHidden = false
            } else {
                addPhotoButton.isHidden = false
                photosEditButton.isHidden = true
            }
            
            photosTitleLabel.isHidden = false
        } else {
            photosTitleLabel.isHidden = true
            photosButtonsStackView.isHidden = true
        }
        
        
        // Show update info button for places showing default category image that can be enriched with Google data
        // (no custom image, no API photos, and no street view)
        let hasCustomImage = customImage != nil || isHomeOrWorkPlace
        let hasAPIPhotos = (place.photos?.count ?? 0) > 0
        let isShowingDefaultIcon = !hasCustomImage && !hasAPIPhotos && !showingStreetView
        
        // Show button if showing default icon AND either has googlePlaceId OR has location coordinates
        let canSearchGooglePlaces = place.googlePlaceId != nil || place.location != nil
        // updateInfoButton.isHidden = !isShowingDefaultIcon || !canSearchGooglePlaces // Commented - automatic migration
        
        // Description - only show if available
        Logger.debug("🔍 [PlaceDetailViewController] Place ID: \(place.id)")
        Logger.debug("🔍 [PlaceDetailViewController] Place description: \(place.description ?? "nil")")
        Logger.debug("🔍 [PlaceDetailViewController] Place reviews count: \(place.reviews?.count ?? 0)")
        Logger.debug("🔍 [PlaceDetailViewController] Place likes count: \(place.likesCount ?? 0)")
        Logger.debug("🔍 [PlaceDetailViewController] Place comments count: \(place.commentsCount ?? 0)")
        
        // Phone/website already have their own chips — drop the duplicated
        // "Phone: …" / "Website: …" lines from the description text
        var aboutText = place.description ?? ""
        if effectivePhone != nil || effectiveWebsite != nil {
            aboutText = aboutText
                .components(separatedBy: "\n")
                .filter { line in
                    let trimmed = line.trimmingCharacters(in: .whitespaces)
                    if effectivePhone != nil && trimmed.hasPrefix("Phone:") { return false }
                    if effectiveWebsite != nil && trimmed.hasPrefix("Website:") { return false }
                    return true
                }
                .joined(separator: "\n")
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if !aboutText.isEmpty {
            descriptionLabel.attributedText = createAttributedDescription(from: aboutText)
            descriptionLabel.isHidden = false
        } else {
            descriptionLabel.isHidden = true
        }

        // The viewer's own 0–10 score (or a nudge to give one), plus the
        // saver's when this is someone else's copy
        updateUserRatingLine()

        // Rating - one meta line: rating (count) · price
        if let rating = place.rating, rating > 0 {
            var ratingText = String(format: "%.1f", rating)
            if let userRatingsTotal = place.userRatingsTotal, userRatingsTotal > 0 {
                ratingText += " (\(userRatingsTotal))"
            }

            if let priceLevel = place.priceLevel {
                ratingText += " · " + String(repeating: "$", count: priceLevel.rawValue + 1)
            }

            // Add external link indicator if Google Place ID exists
            if place.googlePlaceId != nil {
                ratingText += " ↗"
            }

            ratingLabel.text = ratingText
            ratingView.isHidden = false
            ratingRow.isHidden = false
            ratingHeightConstraint?.constant = Self.ratingRowHeight
            ratingTopConstraint?.constant = Constants.Spacing.small

            // Add subtle highlight on tap capability
            ratingView.backgroundColor = Constants.Colors.lightGray.withAlphaComponent(0.3)
        } else {
            // Hide rating view when no rating is available, and give back its
            // room: a hidden row kept its height and left the address
            // floating under an empty band (Wes, 2026-12-04)
            ratingView.isHidden = true
            ratingRow.isHidden = true
            ratingHeightConstraint?.constant = 0
            ratingTopConstraint?.constant = 0
        }
        
        // Address
        addressLabel.text = place.address
        
        // The only note a place carries is the saver's private one. Anything
        // written for other people is a comment on the venue (see the comments
        // section below), so nothing here is ever shown to another user.
        // When viewing someone else's copy of a venue we also saved, our note
        // comes from our own save record (mySaveOfVenue).
        var notesText = ""
        if place.isAddedByCurrentUser, let privateNotes = place.privateNotes, !privateNotes.isEmpty {
            notesText = privateNotes
        } else if let myNotes = mySaveOfVenue?.privateNotes, !myNotes.isEmpty {
            notesText = myNotes
        }

        if !notesText.isEmpty {
            notesLabel.text = notesText
            notesLabel.isHidden = false
            addNotesButton.isHidden = true
            notesEditButton.isHidden = false
        } else {
            notesLabel.isHidden = true
            addNotesButton.isHidden = false
            notesEditButton.isHidden = true
        }
        
        // Always show notes section
        notesTitleLabel.isHidden = false
        
        // Make notes tappable when they exist
        notesLabel.isUserInteractionEnabled = true
        let notesTapGesture = UITapGestureRecognizer(target: self, action: #selector(notesLabelTapped))
        notesLabel.addGestureRecognizer(notesTapGesture)
        
        // Tags
        if let tags = place.tags, !tags.isEmpty {
            setupTagsView(tags: tags)
        }
        
        // Price Level
        if let priceLevel = place.priceLevel {
            let priceString = String(repeating: "$", count: priceLevel.rawValue + 1)
            // Could add a price level label here if UI element exists
        }
        
        
        // Description constraint is already set in setupUI
        
        // Opening Hours (inside the About card)
        if let openingHours = place.openingHours, !openingHours.isEmpty {
            hoursLabel.text = formatOpeningHours(openingHours)
            hoursLabel.isHidden = false
        } else {
            hoursLabel.isHidden = true
        }

        // Good to know + a closed warning, from Google's free fields
        if let line = PlaceGoodToKnow.line(PlaceGoodToKnow.facts(place)) {
            let text = NSMutableAttributedString(string: "Good to know  ", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .semibold),
                .foregroundColor: Constants.Colors.label])
            text.append(NSAttributedString(string: line, attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.gray]))
            goodToKnowLabel.attributedText = text
            goodToKnowLabel.isHidden = false
        } else {
            goodToKnowLabel.isHidden = true
        }
        closedNoticeLabel.text = PlaceGoodToKnow.closedNotice(place.businessStatus)
        closedNoticeLabel.isHidden = closedNoticeLabel.text == nil

        updateAboutCardVisibility()
        
        // Circle info
        updateCircleInfo()
        
        // Update likes and comments UI
        updateLikeButton()
        syncFollowState(from: place)
        
        // Update comment count immediately from place data
        updateCommentCount(place.commentsCount ?? 0)
        
        // Fetch full comments for inline display
        fetchCommentCount()
        
        // Load place photos if available
        loadPlacePhotos()
        
        // After loading photos, check if we need to show street view
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self = self else { return }
            let hasPhotos = !self.placePhotos.isEmpty || self.customImage != nil || (self.place.photos != nil && !self.place.photos!.isEmpty)
            if !hasPhotos && self.streetViewImage != nil {
                // No photos loaded, but we have street view - show it
                self.showingStreetView = true
                self.updateImageView()
                self.streetViewToggleButton.isHidden = true
            }
        }
        
    }
    
    private func updateCircleInfo() {
        if let circle = self.circle {
            circleNameLabel.text = "In: \(circle.name)"
        } else if place.circleId != nil && !place.circleId!.isEmpty {
            circleNameLabel.text = "Loading circle..."
        } else {
            // Hide circle info view for places without circles (e.g., Home/Work)
            circleInfoView.isHidden = true
        }
    }
    
    private func setupTagsView(tags: [String]) {
        // Clear stack view first
        tagsStackView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        
        // Add tags
        for tag in tags {
            let tagView = UIView()
            tagView.backgroundColor = Constants.Colors.lightGray.withAlphaComponent(0.5)
            tagView.layer.cornerRadius = 8
            
            let tagLabel = UILabel()
            tagLabel.text = "#\(tag)"
            tagLabel.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
            tagLabel.textColor = Constants.Colors.primary
            tagLabel.translatesAutoresizingMaskIntoConstraints = false
            
            tagView.addSubview(tagLabel)
            
            NSLayoutConstraint.activate([
                tagLabel.topAnchor.constraint(equalTo: tagView.topAnchor, constant: Constants.Spacing.tiny),
                tagLabel.leadingAnchor.constraint(equalTo: tagView.leadingAnchor, constant: Constants.Spacing.small),
                tagLabel.trailingAnchor.constraint(equalTo: tagView.trailingAnchor, constant: -Constants.Spacing.small),
                tagLabel.bottomAnchor.constraint(equalTo: tagView.bottomAnchor, constant: -Constants.Spacing.tiny)
            ])
            
            tagsStackView.addArrangedSubview(tagView)
        }
    }
    
    private func formatOpeningHours(_ hours: [OpeningHour]) -> String {
        OpeningHoursFormatter.todaySummary(hours)
    }
    
    private func setupMap() {
        // Add annotation for the place location
        if let location = place.location?.clLocation {
            // Create annotation
            let annotation = MKPointAnnotation()
            annotation.coordinate = location.coordinate
            annotation.title = place.name
            annotation.subtitle = place.displayCategory
            mapView.addAnnotation(annotation)
            
            // Set map region
            let region = MKCoordinateRegion(
                center: location.coordinate,
                latitudinalMeters: 500,
                longitudinalMeters: 500
            )
            mapView.setRegion(region, animated: false)
            
            // Select the annotation to show callout
            mapView.selectAnnotation(annotation, animated: false)

            // Tapping the map opens directions (replaces the old Navigate button)
            let mapTapGesture = UITapGestureRecognizer(target: self, action: #selector(directionsButtonTapped))
            mapView.addGestureRecognizer(mapTapGesture)
        }
    }
    
    // MARK: - Configuration Helpers
    
    private func configureCreatorInfo() {
        let attributedString = NSMutableAttributedString()
        
        // Determine creator info and whether it should be clickable
        let currentUserId = AuthService.shared.getUserId() ?? ""
        var isClickable = false
        
        if let addedByUser = place.addedByUser {
            // We have user details, make it clickable
            creatorUser = addedByUser
            isClickable = true
            
            let addedByText = NSAttributedString(string: "Added by ", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ])
            attributedString.append(addedByText)
            
            let nameText = NSAttributedString(string: addedByUser.displayName, attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .medium),
                .foregroundColor: Constants.Colors.primary,
                .underlineStyle: NSUnderlineStyle.single.rawValue
            ])
            attributedString.append(nameText)
        } else if place.addedBy == currentUserId {
            // Current user, not clickable
            let text = NSAttributedString(string: "Added by you", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ])
            attributedString.append(text)
        } else if let circle = circle {
            if circle.owner == place.addedBy {
                if let ownerDetails = circle.ownerDetails {
                    // Circle owner with details, make it clickable
                    creatorUser = ownerDetails
                    isClickable = true
                    
                    let addedByText = NSAttributedString(string: "Added by ", attributes: [
                        .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                        .foregroundColor: Constants.Colors.secondaryLabel
                    ])
                    attributedString.append(addedByText)
                    
                    let nameText = NSAttributedString(string: ownerDetails.displayName, attributes: [
                        .font: UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .medium),
                        .foregroundColor: Constants.Colors.primary,
                        .underlineStyle: NSUnderlineStyle.single.rawValue
                    ])
                    attributedString.append(nameText)
                } else {
                    // No owner details
                    let text = NSAttributedString(string: "Added by circle owner", attributes: [
                        .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                        .foregroundColor: Constants.Colors.secondaryLabel
                    ])
                    attributedString.append(text)
                }
            } else {
                // Member without details
                let text = NSAttributedString(string: "Added by a member", attributes: [
                    .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                    .foregroundColor: Constants.Colors.secondaryLabel
                ])
                attributedString.append(text)
            }
        } else if place.isVenueRecordOnly && savedByCount == 0 {
            // Only the shared venue record: nobody's save stands behind it,
            // so don't claim a connection added it — invite the first save
            // (Wes, 2026-12-09: Babaloo read "Added by a connection")
            attributedString.append(NSAttributedString(string: "No one's saved it yet · ", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ]))
            attributedString.append(NSAttributedString(string: "Be the first", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .semibold),
                .foregroundColor: Constants.Colors.primary
            ]))
        } else if place.isVenueRecordOnly {
            attributedString.append(NSAttributedString(string: savedByCount == 1 ? "Saved by 1 person" : "Saved by \(savedByCount) people", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ]))
        } else {
            // Connection without details
            let text = NSAttributedString(string: "Added by a connection", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ])
            attributedString.append(text)
        }
        
        // Origin flag for imported saves: "Added by you · Google import" —
        // tells you whether this pin came from an import or an in-app add
        if let origin = place.importOriginLabel {
            let originText = NSAttributedString(string: " · \(origin)", attributes: [
                .font: UIFont.italicSystemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ])
            attributedString.append(originText)
        }

        // Merge the saver count into the same row: "Added by X · saved by N people"
        if savedByCount > 1 && !place.isVenueRecordOnly {
            let saverText = NSAttributedString(string: " · saved by \(savedByCount) people", attributes: [
                .font: UIFont.systemFont(ofSize: Constants.FontSize.small),
                .foregroundColor: Constants.Colors.secondaryLabel
            ])
            attributedString.append(saverText)
        }

        creatorLabel.attributedText = attributedString
        
        // Update cursor if clickable
        if isClickable {
            creatorLabel.isUserInteractionEnabled = true
        } else {
            creatorLabel.isUserInteractionEnabled = false
        }
    }
    
    private func configureAddToCircleButton() {
        // Check if the current user already has this place in any of their circles
        let currentUserId = AuthService.shared.getUserId() ?? ""
        addToCircleCheck += 1
        let check = addToCircleCheck
        // Still the newest check, for the place on screen now
        let isCurrent = { [weak self] () -> Bool in
            guard let self else { return false }
            return check == self.addToCircleCheck && !AddToCircleGate.isOwnSave(self.place, currentUserId: currentUserId)
        }
        addToCircleButton.removeTarget(self, action: #selector(addToCircleButtonTapped), for: .touchUpInside)
        
        // Hide button if:
        // 1. User created this place themselves
        // 2. Place is already in one of user's circles
        // 3. User doesn't have any circles to add to
        
        if AddToCircleGate.isOwnSave(place, currentUserId: currentUserId) {
            // User created this place
            setAddToCircleVisible(false)
            return
        }
        
        // Check if user already has this place. Matching by save-doc id is
        // not enough: arriving from the activity feed, this screen holds
        // ANOTHER user's copy (different doc id) of a venue the current user
        // may also have saved — compare by venue identity instead.
        CircleService.shared.fetchUserCircles { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self, isCurrent() else { return }

                switch result {
                case .success(let userCircles):
                    // No circles to add to, or a circle already holds this doc
                    guard case .checkVenueMatch(let circleIds) = AddToCircleGate.verdict(for: self.place, in: userCircles) else {
                        self.setAddToCircleVisible(false)
                        return
                    }

                    PlaceService.shared.fetchPlacesByMultipleCircles(circleIds: circleIds) { [weak self] placesResult in
                        DispatchQueue.main.async {
                            guard let self = self, isCurrent() else { return }
                            switch placesResult {
                            case .success(let myPlaces):
                                if AddToCircleGate.verdictAfterVenueCheck(for: self.place, myPlaces: myPlaces) == .hide {
                                    self.setAddToCircleVisible(false)
                                } else {
                                    self.setAddToCircleVisible(true)
                                    self.addToCircleButton.addTarget(self, action: #selector(self.addToCircleButtonTapped), for: .touchUpInside)
                                }
                            case .failure:
                                // Can't verify — keep the button so adding stays
                                // possible (the add flow has its own duplicate check)
                                self.setAddToCircleVisible(true)
                                self.addToCircleButton.addTarget(self, action: #selector(self.addToCircleButtonTapped), for: .touchUpInside)
                            }
                        }
                    }

                case .failure:
                    self.setAddToCircleVisible(false)
                }
            }
        }
    }

    private func updateAddressTitleConstraint() {
        // No need to update constraints dynamically anymore
        // The constraint is set in setupUI to always anchor to addToCircleButton
    }
    
    private func loadUserCircles() {
        CircleService.shared.fetchUserCircles { [weak self] result in
            switch result {
            case .success(let circles):
                self?.userCircles = circles
            case .failure(let error):
                Logger.debug("Failed to load user circles: \(error)")
                // Continue without user circles - will treat as check-in
                self?.userCircles = []
            }
        }
    }
    
    /// The place handed in by the parent list can be stale — refetch it so
    /// photos (and other fields) added since the list loaded are reflected.
    private func refreshPlaceFromServer() {
        guard !isHomeOrWorkPlace else { return }

        PlaceService.shared.fetchPlaceById(id: place.id) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self, case .success(let updatedPlace) = result else { return }
                self.place = updatedPlace
                // Full re-render: the About card (description/hours/rating)
                // was drawn from the stale list copy — venue enrichment that
                // landed since (e.g. a share-extension save) must show without
                // reopening the screen. updateMediaCarousel() runs after so
                // configureDefaultImage() can't clobber loaded photos.
                self.configureUI()
                self.updateMediaCarousel()
                // Likes/comments are global per place, so the server-refreshed
                // copy can carry social state the stale list copy didn't have
                self.updateLikeButton()
                self.syncFollowState(from: updatedPlace)
                self.updateCommentCount(updatedPlace.commentsCount ?? 0)
                if let photos = updatedPlace.photos, !photos.isEmpty, updatedPlace.isAddedByCurrentUser {
                    self.addPhotoButton.isHidden = true
                    self.photosEditButton.isHidden = false
                }
            }
        }
    }

    // MARK: - Venue rewards (offers + announcements for this place)

    private func loadPartnerActions() {
        venueLoader.loadPartnerActions()
    }

    private func loadVenueRewards() {
        venueLoader.loadVenueRewards()
    }

    private func loadGlobalPlaceData() {
        venueLoader.loadGlobalPlaceData()
    }
    
    // MARK: - Actions
    
    @objc private func addToCircleButtonTapped() {
        // Fetch user's circles to show in picker
        CircleService.shared.fetchUserCircles { [weak self] result in
            guard let self = self else { return }
            
            DispatchQueue.main.async {
                switch result {
                case .success(let circles):
                    if circles.isEmpty {
                        // No circles available
                        AlertPresenter.showError(title: "No Circles", message: "You need to create a circle first before adding places to it.", from: self)
                    } else {
                        // Show circle picker in the user's own order (same as the profile grid)
                        let pickerVC = CirclePickerViewController(circles: circles)
                        pickerVC.onCircleSelected = { [weak self] selectedCircle in
                            self?.addPlaceToCircle(selectedCircle)
                        }
                        let navController = UINavigationController(rootViewController: pickerVC)
                        self.present(navController, animated: true)
                    }
                    
                case .failure(let error):
                    self.showError(FriendlyError.message(for: error))
                }
            }
        }
    }
    
    @objc private func creatorLabelTapped(_ gesture: UITapGestureRecognizer) {
        guard let user = creatorUser else { 
            Logger.debug("No creator user data available")
            return 
        }
        
        // Navigate to the user's profile
        let profileVC = ProfileViewController()
        profileVC.configureWith(user: user)
        navigationController?.pushViewController(profileVC, animated: true)
    }
    
    @objc private func closeButtonTapped() {
        dismiss(animated: true)
    }
    
    private func shareMenu() -> UIMenu {
        UIMenu(children: [
            UIAction(title: "Show QR to Save", image: UIImage(systemName: "qrcode")) { [weak self] _ in
                self?.showSaveQR()
            },
            UIAction(title: "Send a Link", image: UIImage(systemName: "square.and.arrow.up")) { [weak self] _ in
                self?.shareButtonTapped()
            }
        ])
    }

    /// A QR the person across the table scans to save this place
    private func showSaveQR() {
        ScanCodeSheetViewController.presentPlace(place, from: self)
    }

    /// One bubble: a card with the place's key facts whose tap opens this
    /// page in FavCircles (Wes, 2026-11-12), not a block of text and a website
    @objc private func shareButtonTapped() {
        PlaceShareController.share(place: place, from: self, barButtonItem: navigationItem.rightBarButtonItem)
    }
    
    @objc private func getRewardsTapped() {
        guard let rewards = GetRewardsViewController(place: place, data: placeVenueData,
                                                     viewAsCustomer: venueRewardsView.viewAsCustomer) else { return }
        navigationController?.pushViewController(rewards, animated: true)
    }

    @objc private func checkInRowButtonTapped() {
        CheckInViewController.present(from: self, prefilledPlace: place)
    }

    /// Under the photo you see one of two things: how often you've been
    /// here, or an invitation to say you're here now. Never both, never
    /// neither — an empty gap under the picture teaches nobody anything.
    /// The ⓘ explains the button, so it goes with it (Wes, 2026-10-28).
    private func updateCheckInHistory() {
        let line = CheckInHistoryFormatter.line(for: place.myCheckInStats)
        checkInHistoryLabel.text = line
        checkInHistoryLabel.isHidden = line == nil
        checkInHereButton.isHidden = line != nil
        checkInInfoButton.isHidden = line != nil
        // Under the bar: the history, or what a check-in is (the bar has the button)
        actionCaptionLabel.text = line ?? "What's a check-in?"
    }

    // MARK: - Action bar (2026-12-04)

    /// Re-plans the tiles from the store data (and the owner's customer preview)
    func refreshActionBar() {
        let on = PlaceActionBarPreference.isOn
        checkInStripView.isHidden = on
        actionBarView.isHidden = !on
        actionCaptionRow.isHidden = !on
        guard on else { return }
        let facts = PlaceActionBarPlan.facts(from: placeVenueData, viewAsCustomer: venueRewardsView.viewAsCustomer,
                                             hasPhone: effectivePhone != nil)
        actionBarView.configure(tiles: PlaceActionBarPlan.tiles(facts))
    }

    /// The combined About card's contents, top to bottom: ABOUT, the rating,
    /// closed notice, your rating, description, hours, good to know, a line,
    /// the address (tap = directions), the map, then Call / Website. Hidden
    /// pieces collapse in the stack. The full-width Directions button goes:
    /// the address, the map and the tile row all give directions.
    private func arrangeCombinedInfoCard() {
        aboutStackView.insertArrangedSubview(ratingRow, at: 1)
        let divider = UIView()
        divider.backgroundColor = UIColor.separator
        divider.heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale).isActive = true
        aboutStackView.addArrangedSubview(divider)
        aboutStackView.setCustomSpacing(10, after: divider)
        aboutStackView.addArrangedSubview(addressRow)
        aboutStackView.setCustomSpacing(10, after: addressRow)
        aboutStackView.addArrangedSubview(mapView)
        directionsRowButton.removeFromSuperview()
        aboutStackView.setCustomSpacing(10, after: mapView)
        practicalButtonsStackView.heightAnchor.constraint(equalToConstant: 40).isActive = true
        practicalButtonsStackView.isHidden = practicalButtonsStackView.arrangedSubviews.isEmpty
        aboutStackView.addArrangedSubview(practicalButtonsStackView)
        aboutTitleLabel.isHidden = false
    }

    /// Where a guide points for "directions"
    private var directionsGuideTarget: UIView {
        usesCombinedInfoCard ? addressRow : directionsRowButton
    }

    @objc private func actionBarPreferenceChanged() {
        refreshActionBar()
    }

    private func actionTileTapped(_ tile: PlaceActionTile) {
        switch tile {
        case .order:
            orderTapped()
        case .line(let state):
            guard let venue = placeVenueData?.venue, let waitlist = placeVenueData?.storefront?.waitlist else { return }
            presentWaitlist(waitlist, entry: placeVenueData?.myWaitlist, venueId: venue.venueId, venueName: venue.venueName,
                            needsScan: state == .scanFirst)
        case .rewards:
            getRewardsTapped()
        case .checkIn:
            checkInRowButtonTapped()
        case .directions:
            directionsButtonTapped()
        case .call:
            phoneButtonTapped()
        case .manageStore:
            if let venue = placeVenueData?.venue { openVenueManagement(venue) }
        case .storeOrders:
            if let venue = placeVenueData?.venue { placeVenueViewDidTapOrders(venueRewardsView, venue: venue) }
        case .hostLine:
            guard let venue = placeVenueData?.venue else { return }
            let host = VenueWaitlistViewController(venueId: venue.venueId, settings: placeVenueData?.storefront?.waitlist)
            let nav = UINavigationController(rootViewController: host)
            present(nav, animated: true)
        }
    }

    /// Where a guide points for "check in": the tile, or the strip's button
    private var checkInGuideTarget: UIView {
        actionBarView.isHidden ? checkInHereButton : (actionBarView.tileView(kind: "checkIn") ?? checkInHereButton)
    }

    @objc private func checkInInfoTapped() {
        AlertPresenter.showInfo(
            title: "What's a check-in?",
            message: """
            A check-in is you saying you're here, now.

            You choose who sees it each time — everyone, certain people, or nobody at all. Either way it's kept in your own history at this place, so you can see how often you come back.
            """,
            from: self
        )
    }

    // MARK: - My rating (latest wins, history kept)

    /// The save record that carries MY rating: this place when it's mine,
    /// otherwise my own copy of the venue (loaded by the notes controller).
    private var myRatingTarget: Place? {
        // Nobody rates their own house
        guard !isHomeOrWorkPlace else { return nil }
        return place.isAddedByCurrentUser ? place : mySaveOfVenue
    }

    private func updateUserRatingLine() {
        var parts: [String] = []
        if let mine = myRatingTarget {
            if let summary = RatingHistoryFormatter.summary(current: mine.userRating, history: mine.ratingHistory) {
                parts.append("★ Your rating: \(summary)")
            } else {
                parts.append(RatingHistoryFormatter.nudge)
            }
        }
        if !place.isAddedByCurrentUser, let theirs = place.userRating {
            parts.append("★ \(place.addedByDisplayName)'s rating: \(theirs)/10")
        }
        userRatingLabel.text = parts.joined(separator: "\n")
        userRatingLabel.isHidden = parts.isEmpty
    }

    @objc private func userRatingTapped() {
        guard let target = myRatingTarget else { return }
        let sheet = PlaceRatingSheetViewController(
            placeName: place.name,
            title: target.userRating == nil ? "How was \(place.name)?" : "Change your rating of \(place.name)",
            subtitle: target.userRating == nil ? "Tap a rating" : "Your rating: \(target.userRating!)/10 — tap to change",
            currentRating: target.userRating
        )
        sheet.onContinue = { [weak self] rating in
            guard let self = self, let rating = rating else { return }
            PlaceService.shared.updatePlace(id: target.id, userRating: rating) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    switch result {
                    case .success(let updated):
                        self.applyRatingUpdate(updated)
                        NotificationCenter.default.post(name: .placeRatingChanged, object: self,
                                                        userInfo: ["placeId": updated.id, "place": updated])
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
        PlaceRatingSheetViewController.present(sheet, from: self)
    }

    /// Keep the in-memory copy that carries my rating in sync and re-render.
    private func applyRatingUpdate(_ updated: Place) {
        if updated.id == place.id {
            place.userRating = updated.userRating
            place.userRatedAt = updated.userRatedAt
            place.ratingHistory = updated.ratingHistory
        } else if updated.id == mySaveOfVenue?.id {
            mySaveOfVenue = updated
        } else {
            return
        }
        updateUserRatingLine()
        updateAboutCardVisibility()
    }

    /// A rating changed elsewhere (the post-check-in prompt, another copy of
    /// this page). Only react when it's this save or my save of this venue.
    @objc private func handlePlaceRatingChanged(_ note: Notification) {
        guard note.object as? PlaceDetailViewController !== self,
              let updated = note.userInfo?["place"] as? Place else { return }
        applyRatingUpdate(updated)
    }

    /// A check-in just landed (from this page or anywhere else). Apply the
    /// server's updated history immediately when it's this save, then refetch
    /// so a venue-level match (same place saved in another circle) shows too.
    @objc private func handleCheckInCreated(_ note: Notification) {
        if let placeId = note.userInfo?["placeId"] as? String, placeId == place.id,
           let stats = note.userInfo?["stats"] as? CheckInStats {
            place.myCheckInStats = stats
            updateCheckInHistory()
        }
        refreshPlaceFromServer()
    }

    /// Directions show the place by name and address, so you can see where
    /// you're headed (Wes, 2026-11-05: a bare pin read as coordinates).
    /// Apple Maps routes to the exact pin, labelled with the name and
    /// address; Google Maps gets "name, address" and finds the place itself.
    @objc private func directionsButtonTapped() {
        let address = place.address.trimmingCharacters(in: .whitespacesAndNewlines)
        let coordinate = place.location?.clLocation?.coordinate
        guard coordinate != nil || !address.isEmpty else {
            return showError("Location information is not available for this place.")
        }
        let destination = DirectionsDestination(name: place.name, address: address, coordinate: coordinate)
        if let google = destination.googleMapsURL, UIApplication.shared.canOpenURL(google) {
            UIApplication.shared.open(google)
        } else {
            destination.openInAppleMaps()
        }
    }
    
    @objc private func ratingViewTapped() {
        // Google search for "<name> <address> reviews" — the knowledge panel
        // puts the review list up top. GoogleReviewsLink encodes the venue as
        // one query value (an "&" in the name used to split it in two).
        guard let url = GoogleReviewsLink.url(name: place.name, address: place.address) else { return }
        UIApplication.shared.open(url)
    }
    
    /// A button per link the store has set; with none, the row takes no room
    private func configureSocialLinks() {
        socialLinksRowView.configure(place.socialLinks)
        let shown = socialLinksRowView.buttonCount > 0
        socialLinksHeightConstraint?.constant = shown ? PlaceSocialLinksRowView.rowHeight : 0
        socialLinksTopConstraint?.constant = shown ? 10 : 0
    }

    @objc private func websiteButtonTapped() {
        if let websiteString = effectiveWebsite, let url = URL(string: websiteString) {
            UIApplication.shared.open(url)
        }
    }

    @objc private func phoneButtonTapped() {
        if let phoneString = effectivePhone {
            let cleanedPhone = phoneString.replacingOccurrences(of: " ", with: "").replacingOccurrences(of: "-", with: "").replacingOccurrences(of: "(", with: "").replacingOccurrences(of: ")", with: "")
            if let url = URL(string: "tel://\(cleanedPhone)") {
                UIApplication.shared.open(url)
            }
        }
    }
    
    @objc private func circleButtonTapped() {
        if let circle = self.circle {
            let circleDetailVC = CircleDetailViewController(circle: circle)
            navigationController?.pushViewController(circleDetailVC, animated: true)
        } else {
            showError("Circle information is still loading. Please try again in a moment.")
        }
    }
    
    /// Opens a store's widget on the Widgets tab; the tab adds it first if
    /// this customer doesn't have it yet.
    private func openStoreWidget(_ widgetId: String) {
        let post = { NotificationCenter.default.post(name: .navigateToHomeWidget, object: widgetId) }
        if presentingViewController != nil, navigationController?.viewControllers.first === self || navigationController == nil {
            dismiss(animated: true, completion: post)
        } else {
            post()
        }
    }

    @objc private func moreButtonTapped() {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []

        // Edit Place: your own save, or — for the store's team and admins —
        // any save, to correct the place's shared details (which only they
        // may change; everyone else flags bad info).
        if place.isAddedByCurrentUser || canEditDetails {
            actions.append((title: "Edit Place", style: .default, handler: { [weak self] in
                self?.editButtonTapped()
            }))
        }
        // A venue owner is here to run their STORE, not organize a personal
        // save — circle moves don't belong in their menu
        if place.isAddedByCurrentUser && !ownerEdit.isVenueOwner {
            actions.append((title: "Move to Different Circle", style: .default, handler: { [weak self] in
                self?.moveToCircleButtonTapped()
            }))
        }
        // The store's own widget (Wes, 2026-12-01: "lets not clutter the
        // placeview with yet another button"): adds it to the Widgets tab
        // and opens it there
        if let widget = placeVenueData?.storeWidget, StoreWidgetLink.isStoreWidgetId(widget.widgetId) {
            actions.append((title: StoreWidgetLink.placeMenuTitle(storeTitle: widget.title, added: widget.added == true),
                            style: .default, handler: { [weak self] in
                AnalyticsService.shared.logEvent("store_widget_place_menu", parameters: [
                    "widget_id": widget.widgetId, "added": widget.added == true ? "1" : "0"
                ])
                self?.openStoreWidget(widget.widgetId)
            }))
        }
        // Address and photos live in Edit Place (its address fields, "from
        // the pin", and the photo library) — no separate menu rows for them
        // (Wes, 2026-11-05). Owners use Manage Store.
        if !canEditDetails {
            actions.append((title: "Flag Incorrect Info", style: .default, handler: { [weak self] in
                self?.flagPlaceInfoTapped()
            }))
        }
        if !place.isAddedByCurrentUser && !ownerEdit.isVenueOwner {
            // Someone else's save: their photos/notes are UGC, so it needs the
            // report/unfollow/block path too (App Review 1.2)
            actions.append((title: "Report Inappropriate Content", style: .destructive, handler: { [weak self] in
                guard let self = self else { return }
                self.presentContentModerationSheet(
                    contentType: "place",
                    contentId: self.place.id,
                    ownerId: self.place.addedBy,
                    ownerName: self.place.addedByUser?.displayName,
                    onContentHidden: { [weak self] in
                        if let nav = self?.navigationController, nav.viewControllers.count > 1 {
                            nav.popViewController(animated: true)
                        } else {
                            self?.dismiss(animated: true)
                        }
                    }
                )
            }))
        }

        // Super-user: the store's codes (window sign, table tent, counter
        // card) from any place, claimed or not. A store nobody enrolled is
        // set up on the way; the Store page opens either way.
        if placeVenueData?.canPrintCodes == true {
            actions.append((title: "Store Admin", style: .default, handler: { [weak self] in
                self?.enrollStoreForPrinting()
            }))
            // A QR for the owner: scanning it makes the store theirs and walks
            // them through points, a first reward and their codes (2026-11-11)
            actions.append((title: "Store Setup Code for the Owner (QR or NFC)", style: .default, handler: { [weak self] in
                guard let self else { return }
                ScanCodeSheetViewController.presentStoreSetup(venueId: self.placeVenueData?.venue?.venueId,
                                                              globalPlaceId: self.place.globalPlaceId,
                                                              storeName: self.placeVenueData?.venue?.venueName ?? self.place.name,
                                                              from: self)
            }))
        }
        if ownerEdit.isVenueOwner {
            // Every edit lives in Manage Store (photos, details, hours…)
            if let venue = placeVenueData?.venue {
                actions.append((title: "Manage Store", style: .default, handler: { [weak self] in
                    self?.openVenueManagement(venue)
                }))
            }
            actions.append((title: ownerEdit.viewingAsCustomer ? "Back to Owner View" : "View as Customer", style: .default, handler: { [weak self] in
                self?.ownerEdit.toggleViewAsCustomer()
            }))
        }

        // Always available, and it never interrupts: this is where someone
        // goes looking for "can I do something with this place?". Hidden when
        // there's no photo — the composer opens on a picture or not at all.
        if !(place.photos ?? []).isEmpty {
            actions.append((title: "Send a Postcard from Here", style: .default, handler: { [weak self] in
                guard let self = self else { return }
                AnalyticsService.shared.logEvent("postcard_nudge_accepted", parameters: ["source": "place_detail"])
                PostcardComposerRouter.open(place: self.place, from: self)
            }))
        }

        // Last, and destructive: taking this place out of your circles.
        // "Unsave", not "Delete" — the venue itself stays for everyone else,
        // and only this person's copy of it goes (Wes, 2026-09-27).
        if place.isAddedByCurrentUser && !ownerEdit.isVenueOwner {
            actions.append((title: "Unsave Place", style: .destructive, handler: { [weak self] in
                self?.confirmUnsavePlace()
            }))
        }

        AlertPresenter.showActionSheet(
            actions: actions,
            from: self,
            sourceView: navigationItem.rightBarButtonItems?.first?.value(forKey: "view") as? UIView
        )
    }

    /// Removes the viewer's own save. The venue itself survives — other
    /// people's saves of it, and its likes and comments, are untouched —
    /// so the confirmation says what actually goes.
    private func confirmUnsavePlace() {
        let fromCircle = place.circleName.map { " from \($0)" } ?? ""
        AlertPresenter.showConfirmation(
            title: "Unsave Place",
            message: "Take \(place.name)\(fromCircle) out of your circles? Your notes, photos and rating on it go too. This can't be undone.",
            confirmTitle: "Unsave",
            isDestructive: true,
            from: self,
            onConfirm: { [weak self] in self?.performUnsavePlace() }
        )
    }

    private func performUnsavePlace() {
        let loading = AlertPresenter.showLoading(message: "Unsaving place...", from: self)
        PlaceService.shared.deletePlace(id: place.id) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success:
                        // The circle screen behind already listens for this
                        NotificationCenter.default.post(name: .placeDeleted,
                                                        object: nil,
                                                        userInfo: ["placeId": self.place.id])
                        // Pushed from a circle, presented from the map: leave the way we came
                        if let nav = self.navigationController, nav.viewControllers.count > 1 {
                            nav.popViewController(animated: true)
                        } else {
                            self.dismiss(animated: true)
                        }
                    case .failure(let error):
                        AlertPresenter.showError(error, from: self)
                    }
                }
            }
        }
    }
    
    @objc private func editButtonTapped() {
        let editPlaceVC = EditPlaceViewController(place: place)
        editPlaceVC.delegate = self
        let navController = UINavigationController(rootViewController: editPlaceVC)
        present(navController, animated: true)
    }

    @objc private func flagPlaceInfoTapped() {
        promptFlagPlaceInfo(placeId: place.id, placeName: place.name)
    }
    
    @objc private func moveToCircleButtonTapped() {
        let circleSelectionVC = CircleSelectionViewController(
            excludedCircleId: place.circleId ?? "",
            customTitle: "Select Circle to Move Place To"
        )
        circleSelectionVC.delegate = self
        present(circleSelectionVC, animated: true)
    }
    
    @objc private func likeButtonTapped() {
        // The heart always likes/unlikes; the count next to it opens who
        // liked it. (It used to open the list once anyone had liked the
        // place, so you could never like it yourself — Wes, 2026-10-02.)
        // Haptic feedback
        let generator = UIImpactFeedbackGenerator(style: .light)
        generator.prepare()
        generator.impactOccurred()
        
        // Call API to toggle like
        PlaceService.shared.likePlace(id: place.id) { [weak self] result in
            guard let self = self else { return }
            
            DispatchQueue.main.async {
                switch result {
                case .success(let updatedPlace):
                    // Update local place data
                    self.place = updatedPlace
                    
                    // Update UI
                    self.updateLikeButton()
                    
                    // Show animation
                    UIView.animate(withDuration: 0.1, animations: {
                        self.likeButton.transform = CGAffineTransform(scaleX: 1.3, y: 1.3)
                    }) { _ in
                        UIView.animate(withDuration: 0.1) {
                            self.likeButton.transform = .identity
                        }
                    }
                    
                case .failure(let error):
                    Logger.error("Failed to toggle like: \(error)")
                    self.showAlert(title: "Oops", message: "Failed to update like. Please try again.")
                }
            }
        }
    }
    
    @objc private func followButtonTapped() {
        let generator = UIImpactFeedbackGenerator(style: .light)
        generator.prepare()
        generator.impactOccurred()

        // Optimistic toggle; revert on failure
        let wasFollowing = isFollowingPlace
        isFollowingPlace = !wasFollowing
        placeFollowersCount += wasFollowing ? -1 : 1
        updateFollowButton()

        let completion: (Result<PlaceFollowResponse, Error>) -> Void = { [weak self] result in
            guard let self = self else { return }
            DispatchQueue.main.async {
                switch result {
                case .success(let response):
                    self.isFollowingPlace = response.following
                    self.placeFollowersCount = response.followersCount
                    self.updateFollowButton()
                    if !wasFollowing && response.following { self.offerAlertsAfterFollow() }
                case .failure(let error):
                    Logger.error("Failed to toggle follow: \(error)")
                    self.isFollowingPlace = wasFollowing
                    self.placeFollowersCount += wasFollowing ? 1 : -1
                    self.updateFollowButton()
                    self.showAlert(title: "Oops", message: "Failed to update follow. Please try again.")
                }
            }
        }
        if wasFollowing {
            PlaceService.shared.unfollowPlace(id: place.id, completion: completion)
        } else {
            PlaceService.shared.followPlace(id: place.id, completion: completion)
        }
    }

    @objc private func showLikesList() {
        let likeCount = place.likesCount ?? place.likes?.count ?? 0
        if likeCount > 0 {
            let likesVC = PlaceLikesViewController()
            likesVC.placeId = place.id
            likesVC.placeName = place.name
            navigationController?.pushViewController(likesVC, animated: true)
        }
    }

    // MARK: - Saved By

    private func loadPlaceSavers() {
        PlaceService.shared.fetchPlaceSavers(id: place.id) { [weak self] result in
            DispatchQueue.main.async {
                if case .success(let response) = result {
                    self?.configureSavedByRow(with: response)
                }
            }
        }
    }

    private func configureSavedByRow(with response: PlaceSaversResponse) {
        // Refresh the merged row text ("Added by X · saved by N people")
        savedByCount = response.totalCount
        configureCreatorInfo()

        // Facepile of up to 3 saver avatars
        savedByFacepileView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for user in response.savers.prefix(3) {
            let avatarView = UIImageView()
            avatarView.contentMode = .scaleAspectFill
            avatarView.clipsToBounds = true
            avatarView.layer.cornerRadius = 12
            avatarView.layer.borderWidth = 1.5
            avatarView.layer.borderColor = Constants.Colors.secondaryBackground.cgColor
            avatarView.backgroundColor = Constants.Colors.tertiaryBackground
            avatarView.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                avatarView.widthAnchor.constraint(equalToConstant: 24),
                avatarView.heightAnchor.constraint(equalToConstant: 24)
            ])
            avatarView.image = UIImage(systemName: "person.circle.fill")
            avatarView.tintColor = Constants.Colors.primary
            if let profilePicture = user.profilePicture {
                ImageService.shared.loadImage(from: profilePicture) { [weak avatarView] image in
                    DispatchQueue.main.async {
                        if let image = image {
                            avatarView?.image = image
                        }
                    }
                }
            }
            savedByFacepileView.addArrangedSubview(avatarView)
        }

        savedByView.isHidden = false
        savedByHeightConstraint?.constant = 40
    }

    @objc private func showSaversList() {
        // "Be the first": nobody has saved it, so the row saves it
        if place.isVenueRecordOnly && savedByCount == 0 && !addToCircleButton.isHidden {
            return addToCircleButtonTapped()
        }
        let saversVC = PlaceSaversViewController()
        saversVC.placeId = place.id
        saversVC.placeName = place.name
        navigationController?.pushViewController(saversVC, animated: true)
    }
    
    @objc func commentButtonTapped() {
        // Present comments view controller
        let commentsVC = PlaceCommentsViewController(place: place)
        commentsVC.onCommentsUpdated = { [weak self] updatedCommentCount in
            self?.updateCommentCount(updatedCommentCount)
            // Refresh inline comments
            self?.fetchCommentCount()
        }
        let navController = UINavigationController(rootViewController: commentsVC)
        present(navController, animated: true)
    }
    
    @objc private func streetViewToggleButtonTapped() {
        Logger.debug("🔘 PlaceDetailViewController: Street view toggle button tapped")
        Logger.debug("  - Current state - showingStreetView: \(showingStreetView)")
        Logger.debug("  - placePhotos.count: \(placePhotos.count)")
        Logger.debug("  - currentPhotoIndex: \(currentPhotoIndex)")
        
        // Toggle street view state
        if isStreetViewAvailable {
            showingStreetView.toggle()
            
            if showingStreetView {
                // Load street view if needed
                if streetViewImage == nil {
                    loadStreetViewImage()
                }
                streetViewToggleButton.setTitle("Photos", for: .normal)
                streetViewToggleButton.setImage(UIImage(systemName: "photo"), for: .normal)
            } else {
                streetViewToggleButton.setTitle("Look Around", for: .normal)
                streetViewToggleButton.setImage(UIImage(systemName: "eye.circle"), for: .normal)
            }
            
            // Update the media carousel
            updateMediaCarousel()
        }
    }
    
    private func checkStreetViewAvailability() {
        lookAround.checkAvailability()
    }
    
    private func loadStreetViewImage() {
        lookAround.loadImage()
    }
    
    private func autoLoadStreetView() {
        lookAround.autoLoad()
    }
    
    private func updateImageView() {
        if showingStreetView, let streetViewImage = streetViewImage {
            // Update media carousel with street view
            updateMediaCarousel()
            
            // Update button based on whether we have photos to go back to
            if !placePhotos.isEmpty || customImage != nil {
                streetViewToggleButton.setTitle("Photos", for: .normal)
                streetViewToggleButton.setImage(UIImage(systemName: "photo"), for: .normal)
            } else {
                // No photos, so button should show as "Hide Look Around" or similar
                streetViewToggleButton.setTitle("Close", for: .normal)
                streetViewToggleButton.setImage(UIImage(systemName: "xmark.circle"), for: .normal)
            }
        } else {
            // Reset to original photo or icon
            if !placePhotos.isEmpty && currentPhotoIndex < placePhotos.count {
                // Update media carousel
                updateMediaCarousel()
            } else if customImage != nil {
                // Update media carousel
                updateMediaCarousel()
            } else {
                // No photos available, show default icon
                configureDefaultImage()
            }
            
            if isStreetViewAvailable {
                streetViewToggleButton.setTitle("Look Around", for: .normal)
                streetViewToggleButton.setImage(UIImage(systemName: "eye.circle"), for: .normal)
            }
        }
    }
    
    private func configureDefaultImage() {
        // Check if we have a custom image (for Home/Work places or user-uploaded)
        if customImage != nil {
            // Update media carousel
            updateMediaCarousel()
            return
        }
        
        // Check if we have stored photo URLs
        if let photos = place.photos, !photos.isEmpty, let firstPhotoUrl = photos.first {
            // Load from URL if available
            loadPhotoFromURL(firstPhotoUrl)
            return
        }
        
        // If we have street view available and no photos, show it
        if streetViewImage != nil {
            // Update media carousel with street view
            updateMediaCarousel()
            showingStreetView = true
            streetViewToggleButton.isHidden = true // Hide toggle when street view is the only option
            return
        }
        
        // If no photos or street view, use category icon from centralized property
        // Update media carousel with default icon
        updateMediaCarousel()
    }
    
    // MARK: - Notes Handling
    
    @objc private func notesLabelTapped() {
        showNotesEditor()
    }
    
    @objc private func notesEditButtonTapped() {
        showNotesEditor()
    }
    
    @objc private func addNotesButtonTapped() {
        showNotesEditor()
    }
    
    @objc private func descriptionLabelTapped(_ gesture: UITapGestureRecognizer) {
        if let url = descriptionLabel.link(at: gesture.location(in: descriptionLabel)) {
            UIApplication.shared.open(url)
        }
    }
    
    private func createAttributedDescription(from text: String) -> NSAttributedString {
        let attributedString = NSMutableAttributedString(string: text)
        
        // Apply default attributes
        let defaultAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: Constants.FontSize.medium),
            .foregroundColor: Constants.Colors.gray
        ]
        attributedString.addAttributes(defaultAttributes, range: NSRange(location: 0, length: text.count))
        
        // "Website: https://…" lines: style the URL as clickable
        for link in PlaceDescriptionLinks.websiteLinks(in: text) {
            let urlAttributes: [NSAttributedString.Key: Any] = [
                .link: link.url,
                .foregroundColor: UIColor.systemBlue,
                .underlineStyle: NSUnderlineStyle.single.rawValue
            ]
            attributedString.addAttributes(urlAttributes, range: link.range)
        }
        
        return attributedString
    }
    
    /// Our private note may live on our OWN save record (see PlaceNotesEditController).
    func loadMySaveOfVenueIfNeeded() {
        notesEdit.loadMySaveOfVenueIfNeeded()
    }

    private func showNotesEditor() {
        notesEdit.presentEditor()
    }
    
    // MARK: - Photo Loading
    
    // Removed loadGooglePlacePhoto function to avoid unnecessary API calls
    // All place data including photos should be stored when the place is created
    
    private func loadPhotoFromURL(_ urlString: String) {
        // Media carousel now handles photo loading
        updateMediaCarousel()
    }
    
    private func setDefaultCategoryIcon() {
        // Media carousel now handles default icons
        updateMediaCarousel()
    }
    
    // MARK: - Image Handling for Home/Work
    
    @objc private func editImageButtonTapped(_ sender: UIButton) {
        presentAddMediaSheet(from: sender)
    }

    /// Is `source` something the user can see right now? An action sheet
    /// anchored to a hidden or scrolled-away view opens off screen: invisible,
    /// yet it still dims the page (Wes, 2026-10-02: "Add photo" at the bottom
    /// did nothing but grey out Add Note — it was anchored to the hidden top
    /// photo button).
    private func isVisibleAnchor(_ source: UIView?) -> Bool {
        guard let source, source.window != nil, source.alpha > 0.01 else { return false }
        var v: UIView? = source
        while let current = v { if current.isHidden { return false }; v = current.superview }
        let frame = source.convert(source.bounds, to: view)
        return view.bounds.inset(by: view.safeAreaInsets).intersects(frame)
    }

    @objc private func handleMomentUploaded() {
        loadPlaceMoments()
    }

    /// Share a Moment, with this place typed into its place picker
    private func presentAddClip() {
        let upload = ContentUploadViewController()
        upload.suggestedPlaceName = place.name
        let nav = UINavigationController(rootViewController: upload)
        nav.modalPresentationStyle = .fullScreen
        present(nav, animated: true)
    }

    private func presentAddMediaSheet(from source: UIView?) {
        let sender = source
        let actionSheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        
        // Use MediaCaptureService for photo and video
        actionSheet.addAction(UIAlertAction(title: "Take Photo", style: .default) { [weak self] _ in
            self?.mediaCaptureService.presentCamera(from: self!, for: .photo)
        })
        
        actionSheet.addAction(UIAlertAction(title: "Choose Photos", style: .default) { [weak self] _ in
            self?.presentMultiPhotoPicker()
        })

        // A clip is a Moment at this place (Wes, 2026-11-12): the Moment flow,
        // so the person picks who sees it, can tag and make it disappear, and it
        // plays in this page's carousel
        actionSheet.addAction(UIAlertAction(title: "Add a Video Clip", style: .default) { [weak self] _ in
            self?.presentAddClip()
        })
        
        // Owner-only entries: these mutate the place's own image via the
        // legacy path, so only the person who added the place gets them
        let isPlaceOwner = place.isAddedByCurrentUser || isHomeOrWorkPlace

        // Add street view option if available
        if isPlaceOwner && isStreetViewAvailable && streetViewImage != nil {
            actionSheet.addAction(UIAlertAction(title: "Use Street View", style: .default) { [weak self] _ in
                self?.useStreetViewAsCustomImage()
            })
        }

        // Only Home/Work keep a device-local picture to remove; every other
        // photo is managed in the place's Photos (See all)
        if isHomeOrWorkPlace && (customImage != nil || (place.photos != nil && !place.photos!.isEmpty)) {
            actionSheet.addAction(UIAlertAction(title: "Remove Photo", style: .destructive) { [weak self] _ in
                self?.removeCustomImage()
            })
        }
        
        actionSheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        
        // Anchor to the button that was actually tapped — modern iOS pins
        // action sheets to their source view, so anchoring to the top carousel
        // button made the sheet appear at the top of the screen when opened
        // from the photos-section buttons at the bottom
        // A source we can't see falls back to the bottom of the screen.
        if let popover = actionSheet.popoverPresentationController {
            if let sender, isVisibleAnchor(sender) {
                popover.sourceView = sender
                popover.sourceRect = sender.bounds
            } else {
                popover.sourceView = view
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - view.safeAreaInsets.bottom, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
        }

        present(actionSheet, animated: true)
    }
    
    // Old UIImagePickerController methods removed - now using MediaCaptureService
    
    private func removeCustomImage() {
        customImage = nil
        saveImage(nil)
        configureDefaultImage()
        editImageButton.setTitle("Add Photo", for: .normal)
        
        // Update photo section buttons
        addPhotoButton.isHidden = false
        photosEditButton.isHidden = true
    }
    
    private func useStreetViewAsCustomImage() {
        guard let streetViewImage = streetViewImage else { return }
        customImage = streetViewImage
        showingStreetView = false
        editImageButton.setTitle("Add Photo or Video", for: .normal)
        saveImage(streetViewImage)
        updateImageView()
        
        // Update photo section buttons
        addPhotoButton.isHidden = true
        photosEditButton.isHidden = false
        
        // Show success message
        showSuccess("Street view image set as the place photo.")
    }
    
    private func loadSavedImage() {
        let imageKey = "place_image_\(place.id)"
        if let imageData = UserDefaults.standard.data(forKey: imageKey),
           let image = UIImage(data: imageData) {
            customImage = image
            updateMediaCarousel()
        }
    }
    
    private func loadPlacePhotos() {
        // First check if place has photos from the API
        if let photos = place.photos, !photos.isEmpty {
            Logger.debug("🖼️ PlaceDetailViewController: Loading \(photos.count) photos for place: \(place.name)")
            Logger.debug("📸 DEBUG: Photo URLs from place object:")
            for (index, photo) in photos.enumerated() {
                Logger.debug("  Photo \(index + 1): \(photo)")
                // Check if it's a Google or Apple photo
                if photo.contains("firebasestorage") || photo.contains("googleapis") {
                    Logger.debug("    Type: Firebase Storage")
                } else {
                    Logger.debug("    Type: Unknown")
                }
            }
            
            // Load all photos from the API
            placePhotos.removeAll()
            Logger.debug("📸 DEBUG: Cleared placePhotos array, starting fresh load...")
            let loadGroup = DispatchGroup()
            
            for (index, photoUrl) in photos.enumerated() {
                guard URL(string: photoUrl) != nil else { 
                    Logger.debug("❌ PlaceDetailViewController: Invalid photo URL at index \(index): \(photoUrl)")
                    continue 
                }
                
                loadGroup.enter()
                ImageService.shared.loadImage(from: photoUrl) { [weak self] image in
                    if let image = image {
                        Logger.debug("✅ PlaceDetailViewController: Successfully loaded photo \(index)")
                        self?.placePhotos.append((image: image, url: photoUrl))
                    } else {
                        Logger.debug("❌ PlaceDetailViewController: Failed to load photo \(index)")
                    }
                    loadGroup.leave()
                }
            }
            
            loadGroup.notify(queue: .main) { [weak self] in
                guard let self = self else { return }
                
                Logger.debug("🏁 PlaceDetailViewController: Finished loading photos. Total loaded: \(self.placePhotos.count)")
                Logger.debug("📸 DEBUG: placePhotos array now contains \(self.placePhotos.count) UIImages")
                
                // Update media carousel
                Logger.debug("📸 DEBUG: Calling updateMediaCarousel()...")
                self.updateMediaCarousel()
                
                // Update UI if photos were loaded
                if !self.placePhotos.isEmpty {
                    self.editImageButton.setTitle("Add Photo or Video", for: .normal)
                    
                    // Update photo section buttons
                    if self.place.isAddedByCurrentUser || self.isHomeOrWorkPlace {
                        self.addPhotoButton.isHidden = true
                        self.photosEditButton.isHidden = false
                    }
                } else {
                    Logger.debug("⚠️ PlaceDetailViewController: No photos were successfully loaded")
                }
                
                // Update street view toggle button visibility
                self.updateToggleButtonVisibility()
            }
        } else if isHomeOrWorkPlace {
            // For home/work places, check local storage
            loadSavedImage()
            // Update button title if image exists
            if customImage != nil {
                editImageButton.setTitle("Add Photo or Video", for: .normal)
                // Update photo section buttons
                addPhotoButton.isHidden = true
                photosEditButton.isHidden = false
            }
            updateToggleButtonVisibility()
        } else {
            updateToggleButtonVisibility()
        }
    }
    
    private func updateToggleButtonVisibility() {
        // Show toggle button only if Apple Look Around is available
        // Photo navigation is now handled by MediaCarouselView
        let shouldShowToggle = isStreetViewAvailable
        
        Logger.debug("🔘 PlaceDetailViewController: Toggle button visibility check:")
        Logger.debug("  - isStreetViewAvailable: \(isStreetViewAvailable)")
        Logger.debug("  - shouldShowToggle: \(shouldShowToggle)")
        
        streetViewToggleButton.isHidden = !shouldShowToggle
        
        // Only show "Look Around" functionality
        if isStreetViewAvailable {
            streetViewToggleButton.setTitle("Look Around", for: .normal)
            streetViewToggleButton.setImage(UIImage(systemName: "eye.circle"), for: .normal)
        }
    }
    
    private func saveImage(_ image: UIImage?) {
        // For home/work places, save locally
        if isHomeOrWorkPlace {
            let imageKey = "place_image_\(place.id)"
            
            if let image = image,
               let imageData = image.jpegData(compressionQuality: 0.8) {
                UserDefaults.standard.set(imageData, forKey: imageKey)
            } else {
                UserDefaults.standard.removeObject(forKey: imageKey)
            }
        } else {
            // For regular places, upload to API
            guard let image = image else {
                // If removing image, we could implement photo removal here
                return
            }
            
            guard !isLoadingPhoto else { return }
            isLoadingPhoto = true
            
            // Show loading indicator
            editImageButton.isEnabled = false
            
            // Compress image
            guard let imageData = image.jpegData(compressionQuality: 0.8) else {
                isLoadingPhoto = false
                editImageButton.isEnabled = true
                showAlert(title: "Oops", message: "Failed to process image")
                return
            }
            
            // Upload to API
            var postcardNudgeEligible = false
            PlaceService.shared.updatePlace(
                id: place.id,
                addPhotos: [imageData],
                onPhotoNudgeEligible: { postcardNudgeEligible = $0 }
            ) { [weak self] result in
                DispatchQueue.main.async {
                    self?.isLoadingPhoto = false
                    self?.editImageButton.isEnabled = true
                    
                    switch result {
                    case .success(let updatedPlace):
                        // Update the local place object with the server response
                        self?.place = updatedPlace
                        
                        // The image we just uploaded is already in memory as 'image'
                        // No need to re-download it
                        self?.customImage = image
                        self?.updateMediaCarousel()
                        
                        // Update button titles
                        self?.editImageButton.setTitle("Change Photo", for: .normal)
                        
                        // Update photo section buttons
                        self?.addPhotoButton.isHidden = true
                        self?.photosEditButton.isHidden = false
                        
                        // A photo of their own is the best reason to offer a
                        // postcard, so that offer stands in for the success
                        // alert when it runs — two alerts in a row would be one
                        // too many.
                        let asked = self.map {
                            PostSaveOfferPresenter.offerAfterPhotoUpload(
                                place: updatedPlace,
                                photo: image,
                                eligible: postcardNudgeEligible,
                                from: $0
                            )
                        } ?? false
                        if !asked {
                            self?.showAlert(title: "Success", message: "Photo uploaded successfully")
                        }
                        
                        // Clear any existing photos array to force reload if view is refreshed
                        self?.placePhotos.removeAll()
                        if let photos = updatedPlace.photos, !photos.isEmpty {
                            self?.placePhotos.append((image: image, url: photos.last))
                        }
                        
                    case .failure(let error):
                        self?.showAlert(title: "Oops", message: FriendlyError.message(for: error))
                    }
                }
            }
        }
    }
    
    private func showAlert(title: String, message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
    
    // MARK: - Actions
    
    
    @objc private func updateAddressButtonTapped() {
        // Create and present the address search view controller
        let searchVC = PlaceAddressSearchViewController(
            placeName: place.name,
            currentLocation: place.location?.clLocation
        )
        searchVC.delegate = self
        
        let navController = UINavigationController(rootViewController: searchVC)
        present(navController, animated: true)
    }
    
    private func performAddressUpdate(_ newAddress: String, coordinate: CLLocationCoordinate2D? = nil) {
        // Show loading
        let loadingAlert = AlertPresenter.showLoading(message: "Saving new address and location...", from: self)
        present(loadingAlert, animated: true)
        
        // Call the API to update the address and coordinates
        PlaceService.shared.updatePlaceAddress(id: place.id, address: newAddress, coordinate: coordinate) { [weak self] result in
            guard let self = self else { return }
            
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success(let updatedPlace):
                        // Update the UI with new place data
                        self.place = updatedPlace
                        self.addressLabel.text = updatedPlace.address
                        
                        // Update map if location changed
                        if let location = updatedPlace.location?.clLocation {
                            self.mapView.removeAnnotations(self.mapView.annotations)
                            
                            let annotation = MKPointAnnotation()
                            annotation.coordinate = location.coordinate
                            annotation.title = updatedPlace.name
                            self.mapView.addAnnotation(annotation)
                            
                            let region = MKCoordinateRegion(
                                center: location.coordinate,
                                latitudinalMeters: 1000,
                                longitudinalMeters: 1000
                            )
                            self.mapView.setRegion(region, animated: true)
                        }
                        
                        // Show success message
                        self.showSuccess("Location and address have been updated successfully")
                        
                        // Post notification to refresh any lists
                        NotificationCenter.default.post(name: .placeUpdated, object: nil, userInfo: ["place": updatedPlace])
                        
                    case .failure(let error):
                        // Show error message
                        let errorMessage = "Failed to update address: \(error.localizedDescription)"
                        AlertPresenter.showError(title: "Unable to Update", message: errorMessage, from: self)
                    }
                }
            }
        }
    }
}

// MARK: - PlaceAddressSearchViewControllerDelegate
extension PlaceDetailViewController: PlaceAddressSearchViewControllerDelegate {
    func placeAddressSearchViewController(_ controller: PlaceAddressSearchViewController, didSelectMapItem mapItem: MKMapItem) {
        // Extract address and coordinates from the map item
        let placemark = mapItem.placemark
        
        // Format address
        let address = [
            placemark.subThoroughfare,
            placemark.thoroughfare,
            placemark.locality,
            placemark.administrativeArea,
            placemark.postalCode
        ].compactMap { $0 }.joined(separator: ", ")
        
        // Get coordinates
        let coordinate = placemark.coordinate
        
        // Update the place with new address and coordinates
        performAddressUpdate(address, coordinate: coordinate)
    }
    
    func placeAddressSearchViewControllerDidCancel(_ controller: PlaceAddressSearchViewController) {
        // Just dismiss, nothing else needed
    }
}

// MARK: - EditPlaceDelegate
extension PlaceDetailViewController: EditPlaceDelegate {
    func didUpdatePlace(_ updatedPlace: Place) {
        // Update the current place with the updated one
        self.place = updatedPlace
        
        // Refresh the UI with the updated place data
        configureUI()
        
        // Update the title in case place name changed
        title = place.name
        
        // Stay on the current screen to show the updated changes
        Logger.debug("🔄 Place updated: \(updatedPlace.name) with category: \(updatedPlace.displayCategory)")
    }
    
    func didDeletePlace(_ placeId: String) {
        // Navigate back to the circle detail view after deletion
        navigationController?.popViewController(animated: true)
    }
}

// MARK: - CircleSelectionDelegate
extension PlaceDetailViewController: CircleSelectionDelegate {
    func circleSelectionViewController(_ controller: CircleSelectionViewController, didSelectCircle circle: Circle) {
        // Show loading indicator
        let loadingAlert = AlertPresenter.showLoading(message: "Moving \(place.name) to \(circle.name)...", from: self)
        
        // Perform the move
        PlaceService.shared.movePlaceToCircle(placeId: place.id, targetCircleId: circle.id) { [weak self] result in
            guard let self = self else { return }
            
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success(let updatedPlace):
                        // Update the local place object
                        self.place = updatedPlace
                        self.circle = circle
                        
                        // Update the circle info in the UI
                        self.circleNameLabel.text = circle.name
                        
                        // Show success message
                        self.showSuccess("\(self.place.name) has been moved to \(circle.name)") {
                            // Pop back to the previous view controller since the place has moved
                            self.navigationController?.popViewController(animated: true)
                        }
                        
                    case .failure(let error):
                        self.showError(FriendlyError.message(for: error))
                    }
                }
            }
        }
    }
    
    func circleSelectionViewControllerDidCancel(_ controller: CircleSelectionViewController) {
        // User cancelled, nothing to do
    }
}

// MARK: - PHPickerViewControllerDelegate (Choose Photos)
extension PlaceDetailViewController: PHPickerViewControllerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        let providers = results.map(\.itemProvider).filter { $0.canLoadObject(ofClass: UIImage.self) }
        guard !providers.isEmpty else { return }
        // Load in parallel, keep the order they were picked in
        var images = [UIImage?](repeating: nil, count: providers.count)
        let group = DispatchGroup()
        for (index, provider) in providers.enumerated() {
            group.enter()
            provider.loadObject(ofClass: UIImage.self) { object, _ in
                DispatchQueue.main.async {
                    images[index] = object as? UIImage
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) { [weak self] in
            let loaded = images.compactMap { $0 }
            if loaded.count < providers.count {
                Logger.debug("📸 [PlaceDetailViewController] \(providers.count - loaded.count) picked photo(s) couldn't be read")
            }
            self?.uploadPhotos(loaded)
        }
    }
}

// MARK: - MediaCaptureServiceDelegate
extension PlaceDetailViewController: MediaCaptureServiceDelegate {
    func mediaCaptureService(_ service: MediaCaptureService, didCapture media: CapturedMedia) {
        switch media.type {
        case .photo(let image):
            handleCapturedPhoto(image)
        case .video:
            // Clips go through the Moment flow (presentAddClip), never here
            break
        }
    }
    
    func mediaCaptureService(_ service: MediaCaptureService, didFailWithError error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.isLoadingPhoto = false
            self?.updateImageView()
            self?.showError(error)
        }
    }
    
    func mediaCaptureServiceDidCancel(_ service: MediaCaptureService) {
        // User cancelled - no action needed
    }
    
    // MARK: - Media Handling (Using Shared Services)
    
    private func handleCapturedPhoto(_ image: UIImage) {
        uploadPhotos([image])
    }

    /// Adds photos to the place one at a time, each attached to the place's
    /// library as soon as it uploads, so one failure costs one photo. One
    /// progress alert for the batch, one refresh and one summary at the end;
    /// the postcard offer (for your own photo) stands in for the summary when
    /// everything went up.
    private func uploadPhotos(_ images: [UIImage]) {
        guard !images.isEmpty else { return }
        isLoadingPhoto = true
        updateImageView()
        let loading = showLoading(message: PlacePhotoBatchSummary.progress(current: 1, total: images.count))
        PlacePhotoBatchUploader.upload(images, to: place, progress: { current, total in
            loading.message = PlacePhotoBatchSummary.progress(current: current, total: total)
        }) { [weak self] added, failed in
            loading.dismiss(animated: true) {
                guard let self else { return }
                self.isLoadingPhoto = false
                self.updateImageView()
                if !added.isEmpty {
                    for item in added {
                        self.customImage = item.image
                        self.placePhotos.append((image: item.image, url: item.result.storageUrls["photoUrl"]))
                    }
                    self.addPhotoButton.isHidden = true
                    self.photosEditButton.isHidden = false
                    // Show the new photos at once; the refresh swaps in the
                    // attributed server copies when it lands
                    self.updateMediaCarousel()
                    self.globalPlace = nil
                    self.loadGlobalPlaceData()
                }
                if failed == 0, let first = added.first {
                    let asked = PostSaveOfferPresenter.offerAfterPhotoUpload(
                        place: self.place,
                        photo: first.image,
                        eligible: added.contains { $0.result.postcardNudgeEligible },
                        from: self
                    )
                    if asked { return }
                }
                guard let summary = PlacePhotoBatchSummary.result(added: added.count, failed: failed) else { return }
                if failed == 0 {
                    self.showSuccess(summary.message)
                } else {
                    AlertPresenter.showError(title: summary.title, message: summary.message, from: self)
                }
            }
        }
    }

    /// Choose several photos from the library at once (the camera and the
    /// video picker stay one at a time).
    private func presentMultiPhotoPicker() {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = PlacePhotoBatchSummary.selectionLimit
        configuration.selection = .ordered
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, animated: true)
    }

}

// MARK: - MediaCarouselViewDelegate
extension PlaceDetailViewController: MediaCarouselViewDelegate {
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapPhotoAt index: Int, items: [MediaItem]) {
        guard let viewer = CarouselPhotoViewerMap.viewer(for: items, tappedAt: index) else { return }
        presentPhotoViewer(urls: viewer.urls, startingAt: viewer.startIndex)
    }

    /// Every full-screen photo view of this place: the library's photos carry
    /// a heart there too, and a like refreshes the page (carousel, Photos section)
    func presentPhotoViewer(urls: [String], startingAt index: Int) {
        let viewer = StorefrontPhotoViewerViewController(
            urls: urls, startingAt: index,
            placeId: globalPlace?.id ?? place.globalPlaceId,
            libraryPhotos: globalPlace?.photos ?? [],
            onLikeChanged: { [weak self] in self?.loadGlobalPlaceData() })
        present(viewer, animated: true)
    }

    /// A clip opens with every moment at the place, starting at that one
    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapMoment moment: PlaceVideo) {
        let start = placeMoments.firstIndex { $0.id == moment.id } ?? 0
        let reels = VideoReelsViewController(reels: placeMoments.isEmpty ? [moment] : placeMoments, startIndex: start)
        reels.modalPresentationStyle = .fullScreen
        present(reels, animated: true)
    }

    func mediaCarouselView(_ carouselView: MediaCarouselView, didTapVideoAt index: Int, url: String) {
        // Play video when tapped
        guard let videoURL = URL(string: url) else { return }
        
        let player = AVPlayer(url: videoURL)
        let playerViewController = AVPlayerViewController()
        playerViewController.player = player
        
        present(playerViewController, animated: true) {
            player.play()
        }
    }

    func mediaCarouselView(_ carouselView: MediaCarouselView, didSetPhotoLiked liked: Bool, photo: AttributedPhoto) {
        guard let photoId = photo.photoId else { return }

        // The carousel already toggled the heart optimistically — persist it,
        // and re-sync from the server if the request fails
        GlobalPlaceService.shared.setPhotoLiked(
            placeId: place.globalPlaceId ?? place.id,
            photoId: photoId,
            liked: liked
        ) { [weak self] result in
            switch result {
            case .success(let response):
                // First like on someone else's photo earns a nickel — the
                // fractional deposit plays the leprechaun (no-op otherwise)
                if liked {
                    PiggyBankDepositView.play(credit: response.piggyBank)
                }
            case .failure(let error):
                Logger.debug("❌ [PlaceDetailViewController] Photo like failed, re-syncing: \(error)")
                DispatchQueue.main.async {
                    self?.loadGlobalPlaceData()
                }
            }
        }
    }
}

// MARK: - Add Place to Circle
extension PlaceDetailViewController {
    private func addPlaceToCircle(_ circle: Circle) {
        // Check if this is from a check-in (place not in any of user's circles)
        let currentUserId = AuthService.shared.getUserId() ?? ""
        let isFromCheckIn = place.circleId == nil || place.circleId!.isEmpty || // Check-in places might have empty circleId
                           (!userCircles.contains { $0.id == place.circleId } && // Not in user's circles
                            place.addedBy != currentUserId) // And not added by current user
        
        if isFromCheckIn {
            // New flow: Open AddPlaceViewController with pre-filled data
            let addPlaceVC = AddPlaceViewController(circleId: circle.id)
            let navController = UINavigationController(rootViewController: addPlaceVC)
            navController.modalPresentationStyle = .fullScreen
            
            present(navController, animated: true) {
                // Pre-fill with place data after presentation
                addPlaceVC.prefillWithPlace(self.place)
            }
        } else {
            // Existing flow: Copy place between user's circles
            // Show loading indicator
            let loadingAlert = AlertPresenter.showLoading(message: "Adding Place...", from: self)
            
            // Add the place to the selected circle
            PlaceService.shared.addExistingPlaceToCircle(placeId: place.id, circleId: circle.id) { [weak self] result in
                DispatchQueue.main.async {
                    loadingAlert.dismiss(animated: true) {
                        switch result {
                        case .success(let newPlace):
                            // Update to the new place copy that was created in the user's circle
                            self?.place = newPlace
                            
                            // Reload the UI with the new place
                            self?.configureUI()
                            
                            // Update the navigation title to show it's now in user's circle
                            self?.navigationItem.title = newPlace.name
                            
                            // Hide the add button since this place is now in user's circle
                            self?.setAddToCircleVisible(false)
                            self?.updateAddressTitleConstraint()
                            
                            // Show update info button if the place needs photos
                            let hasAPIPhotos = (newPlace.photos?.count ?? 0) > 0
                            let hasCustomImage = self?.customImage != nil
                            let showingStreetView = self?.showingStreetView ?? false
                            let isShowingDefaultIcon = !hasCustomImage && !hasAPIPhotos && !showingStreetView
                            let canSearchGooglePlaces = newPlace.googlePlaceId != nil || newPlace.location != nil
                            // self?.updateInfoButton.isHidden = !isShowingDefaultIcon || !canSearchGooglePlaces // Commented - automatic migration
                            
                            // Show success message
                            let alert = UIAlertController(
                                title: "Success",
                                message: "Place added to \(circle.name)",
                                preferredStyle: .alert
                            )
                            alert.addAction(UIAlertAction(title: "OK", style: .default))
                            self?.present(alert, animated: true)
                            
                            // Post notification to refresh circles if needed
                            NotificationCenter.default.post(name: .refreshCircles, object: nil)
                            
                        case .failure(let error):
                            // Provide more specific error messages
                            var errorMessage = "Failed to add place"
                            
                            if let placeError = error as? PlaceError {
                                errorMessage = placeError.errorDescription ?? errorMessage
                            } else if (error as NSError).code == 401 {
                                errorMessage = "You don't have permission to add places to this circle"
                            } else if (error as NSError).code == 404 {
                                errorMessage = "The place or circle was not found"
                            } else if (error as NSError).code == 400 {
                                errorMessage = "This place is already in the selected circle. If you just deleted it, please wait a moment and try again."
                            } else {
                                errorMessage = "Failed to add place: \(error.localizedDescription)"
                            }
                            
                            AlertPresenter.showError(message: errorMessage, from: self!)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Like and Comment Helpers
extension PlaceDetailViewController {
    private func updateFollowButton() {
        if isFollowingPlace {
            followButton.setTitle("Following", for: .normal)
            followButton.setStyle(.following)
        } else {
            followButton.setTitle("Follow", for: .normal)
            followButton.setStyle(.primary)
            followAlertsOn = false
        }
        updateAlertsBell()
    }

    /// Always shown: it's how you subscribe to a store's posts. Filled when
    /// alerts are on (Wes, 2026-10-21: subscribing should be right there).
    private func updateAlertsBell() {
        guard alertsBellButton.superview != nil, followButton.superview != nil else { return }
        if alertsBellWidth == nil {
            alertsBellWidth = alertsBellButton.widthAnchor.constraint(equalToConstant: 30)
            alertsBellGap = alertsBellButton.trailingAnchor.constraint(equalTo: followButton.leadingAnchor, constant: -Constants.Spacing.small)
            NSLayoutConstraint.activate([alertsBellWidth!, alertsBellGap!])
        }
        let shown = true
        alertsBellButton.isHidden = !shown
        alertsBellWidth?.constant = shown ? 30 : 0
        alertsBellGap?.constant = shown ? -Constants.Spacing.small : 0
        let symbol = followAlertsOn ? "bell.fill" : "bell"
        alertsBellButton.setImage(UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 18)), for: .normal)
        alertsBellButton.tintColor = followAlertsOn ? Constants.Colors.primary : Constants.Colors.secondaryLabel
        alertsBellButton.accessibilityValue = followAlertsOn ? "On" : "Off"
    }

    @objc private func alertsBellTapped() {
        // Alerts ride on following: not following yet, the bell does both
        guard isFollowingPlace else { return followThenAlerts() }
        setAlerts(!followAlertsOn)
    }

    /// The bell tapped before following: follow, then turn alerts on.
    private func followThenAlerts() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        isFollowingPlace = true
        placeFollowersCount += 1
        updateFollowButton()
        PlaceService.shared.followPlace(id: place.id) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let response):
                    self.isFollowingPlace = response.following
                    self.placeFollowersCount = response.followersCount
                    self.updateFollowButton()
                    if response.following { self.setAlerts(true) }
                case .failure(let error):
                    self.isFollowingPlace = false
                    self.placeFollowersCount -= 1
                    self.updateFollowButton()
                    self.showError(error)
                }
            }
        }
    }

    @objc private func followInfoTapped() {
        AlertPresenter.showInfo(
            title: "Follow and alerts",
            message: """
            Follow: \(place.name) goes into your Places I Follow circle, and its specials, events and news show in your feed and on the Locals tab.

            🔔 Alerts: tap the bell to also get them as notifications, at most one a day. Tap it again to stop. Tapping the bell follows the place too.

            You can turn off alerts from every store at once with Stores You Follow in Settings → Notifications.
            """,
            from: self
        )
    }

    /// Turn the store's alerts on or off (optimistic; reverts on failure).
    private func setAlerts(_ on: Bool) {
        let previous = followAlertsOn
        followAlertsOn = on
        updateAlertsBell()
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        PlaceService.shared.setPlaceAlerts(id: place.id, on: on) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let response):
                    self.followAlertsOn = response.alertsOn
                    self.updateAlertsBell()
                    if response.alertsOn {
                        self.showSuccess("You'll get alerts from \(self.place.name). At most one a day.")
                    }
                case .failure(let error):
                    self.followAlertsOn = previous
                    self.updateAlertsBell()
                    self.showError(error)
                }
            }
        }
    }

    /// Right after following: the opt-in, asked once. Following stays silent
    /// unless they say yes here or tap the bell later (Wes, 2026-10-17).
    private func offerAlertsAfterFollow() {
        guard isFollowingPlace, !followAlertsOn else { return }
        showConfirmation(
            title: "Get alerts from \(place.name)?",
            message: "Their new specials, events and news as notifications, at most one a day. You can change this anytime with the bell.",
            confirmTitle: "Turn on alerts",
            cancelTitle: "Not now"
        ) { [weak self] in
            self?.setAlerts(true)
        }
    }

    /// The "Welcome back" card over this page followed the store and turned
    /// its alerts on (StickerRewardCoordinator): show it, quietly
    func noteAlertsTurnedOn() {
        if !isFollowingPlace { placeFollowersCount += 1 }
        isFollowingPlace = true
        followAlertsOn = true
        updateFollowButton()
    }

    /// Seed follow state from a server-fresh place copy (list copies may not carry it)
    private func syncFollowState(from updatedPlace: Place) {
        if let following = updatedPlace.isFollowing {
            isFollowingPlace = following
        }
        if let alerts = updatedPlace.followAlerts {
            followAlertsOn = alerts
        }
        if let count = updatedPlace.followersCount {
            placeFollowersCount = count
        }
        updateFollowButton()
    }

    private func updateLikeButton() {
        let currentUserId = AuthService.shared.getUserId() ?? ""
        let isLiked = place.likes?.contains(currentUserId) ?? false
        
        // Update heart icon
        let heartImage = isLiked ? "heart.fill" : "heart"
        likeButton.setImage(UIImage(systemName: heartImage, withConfiguration: PlaceDetailViewController.actionIconConfig), for: .normal)
        likeButton.tintColor = isLiked ? UIColor.systemRed : .label
        
        // Update like count - blank instead of a noisy "0"
        let likeCount = place.likesCount ?? place.likes?.count ?? 0
        likeCountLabel.text = likeCount > 0 ? "\(likeCount)" : ""
    }
    
    private func fetchCommentCount() {
        PlaceService.shared.getPlaceComments(placeId: place.id) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let comments):
                    self?.updateCommentCount(comments.count)
                    self?.displayInlineComments(comments)
                case .failure(let error):
                    Logger.error("Failed to fetch comments: \(error)")
                    self?.commentCountLabel.text = ""
                    self?.commentsSection.isHidden = true
                }
            }
        }
    }
    
    private func displayInlineComments(_ comments: [PlaceComment]) {
        // Clear existing comment views
        commentsStackView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        displayedComments = comments
        
        // Show comments section if there are comments
        if comments.isEmpty {
            commentsSection.isHidden = true
            return
        }
        
        commentsSection.isHidden = false
        
        // Show only the first 3 comments
        let commentsToShow = Array(comments.prefix(3))
        
        // Update "View all" button text
        if comments.count > 3 {
            viewAllCommentsButton.setTitle("View all \(comments.count)", for: .normal)
            viewAllCommentsButton.isHidden = false
        } else {
            viewAllCommentsButton.isHidden = true
        }
        
        // Create comment views
        for comment in commentsToShow {
            let commentView = createInlineCommentView(comment)
            commentsStackView.addArrangedSubview(commentView)
        }
    }
    
    private func createInlineCommentView(_ comment: PlaceComment) -> UIView {
        let row = PlaceCommentRowView(comment: comment, showsMore: !comment.allowedActions(on: place).isEmpty)
        row.onLikeTapped = { [weak self, weak row] button in
            guard let self = self, let row = row else { return }
            self.toggleInlineCommentLike(commentId: comment.id, sender: button, row: row)
        }
        // Edit / Delete right on the card: with three comments or fewer there
        // is no "View all", so the comments screen is easy to miss
        row.onMoreTapped = { [weak self] anchor in
            guard let self = self else { return }
            // The list can have been reloaded since this row was built
            let current = self.displayedComments.first { $0.id == comment.id } ?? comment
            PlaceCommentMenu.present(
                for: current, on: self.place, from: self, sourceView: anchor,
                onEdited: { [weak self] _ in self?.fetchCommentCount() },
                onDelete: { [weak self] in
                    guard let self = self else { return }
                    PlaceCommentMenu.confirmDelete(current, on: self.place, from: self) { [weak self] in self?.fetchCommentCount() }
                }
            )
        }
        return row
    }
    
    private func updateCommentCount(_ count: Int) {
        commentCountLabel.text = count > 0 ? "\(count)" : ""
    }
    
    private func toggleInlineCommentLike(commentId: String, sender: UIButton, row: PlaceCommentRowView) {
        // Look the comment up fresh — the list can have been reloaded since
        // this row was built
        guard let comment = displayedComments.first(where: { $0.id == commentId }) else { return }
        
        // Haptic feedback
        let generator = UIImpactFeedbackGenerator(style: .light)
        generator.prepare()
        generator.impactOccurred()
        
        // Disable button during request
        sender.isEnabled = false
        
        PlaceService.shared.likeComment(placeId: place.id, commentId: comment.id) { [weak self] result in
            DispatchQueue.main.async {
                sender.isEnabled = true
                
                switch result {
                case .success(let (liked, likesCount, piggyBank)):
                    // Update heart and count
                    row.setLiked(liked, count: likesCount)

                    // FavCoins for the heart (leprechaun for the fraction)
                    PiggyBankDepositView.play(credit: piggyBank)
                    
                    // Show animation
                    UIView.animate(withDuration: 0.1, animations: {
                        sender.transform = CGAffineTransform(scaleX: 1.3, y: 1.3)
                    }) { _ in
                        UIView.animate(withDuration: 0.1) {
                            sender.transform = .identity
                        }
                    }
                    
                case .failure(let error):
                    Logger.error("Failed to like comment: \(error)")
                    self?.showError("Failed to update like. Please try again.")
                }
            }
        }
    }
}

// MARK: - PlaceVenueRewardsViewDelegate
extension PlaceDetailViewController: PartnerActionsRowViewDelegate {
    /// The row from what's known now: the catalog and Google's data right
    /// away, the store's own choices (menu, ordering, links, hidden buttons)
    /// when its card loads (Wes, 2026-11-06)
    func refreshPlaceActions() {
        let storefront = placeVenueData?.storefront
        let owned = storefront?.actions.map {
            PlaceActionPlanner.OwnerButtons(reserve: $0.reserve, order: $0.order, catering: $0.catering, book: $0.book,
                                            menu: $0.menu, hidden: Set($0.hide ?? []))
        }
        let here = LocationService.shared.lastKnownLocation
        let planner = PlaceActionPlanner(
            category: place.category, delivery: place.delivery, takeout: place.takeout, reservable: place.reservable,
            priceLevel: place.priceLevel, website: effectiveWebsite,
            distanceMeters: here.flatMap { me in place.location?.clLocation.map { me.distance(from: $0) } },
            owner: owned,
            hasInAppMenu: storefront?.menu.map { !$0.isEmpty } ?? false,
            takesOrders: orderingMenu(from: placeVenueData) != nil,
            publishedMenuLink: storefront?.offerings?.link,
            partnerGroups: partnerGroups)
        let actions = planner.actions()
        partnerActionsRowView.configure(with: actions)
        partnerActionsHeightConstraint?.constant = PartnerActionsRowView.height(for: actions.count)
        partnerActionsTopConstraint?.constant = actions.isEmpty ? 0 : Constants.Spacing.medium
        view.layoutIfNeeded()
    }

    func partnerActionsRow(_ view: PartnerActionsRowView, didTap action: PlaceAction, sourceView: UIView) {
        switch action.kind {
        case .inAppMenu:
            if orderingMenu(from: placeVenueData) != nil {
                orderTapped()
            } else if let data = placeVenueData, let venue = data.venue, let storefront = data.storefront,
                      let menu = storefront.menu, !menu.isEmpty {
                placeVenueView(venueRewardsView, didTapFullMenu: menu, label: storefront.offeringsLabel, ordering: nil, venue: venue)
            }
        case .link(let url):
            placeVenueView(venueRewardsView, didTapStorefrontLink: url, title: action.title)
        case .partner(let groupId):
            guard let group = partnerGroups.first(where: { $0.id == groupId }) else { return }
            openPartnerGroup(group, sourceView: sourceView)
        }
    }

    private func openPartnerGroup(_ group: PartnerActionGroup, sourceView: UIView) {
        let providers = PartnerActionsService.shared.usableProviders(in: group, for: place)
        guard !providers.isEmpty else { return }
        if providers.count == 1 {
            PartnerActionsService.shared.open(provider: providers[0], group: group, place: place, from: self)
            return
        }
        // Multi-provider group: pick via action sheet, anchored to the chip
        // so iPad presents a popover instead of crashing
        let actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = providers.map { provider in
            (title: provider.title, style: .default, handler: { [weak self] in
                guard let self = self else { return }
                PartnerActionsService.shared.open(provider: provider, group: group, place: self.place, from: self)
            })
        }
        AlertPresenter.showActionSheet(
            title: group.sheetTitle,
            actions: actions,
            from: self,
            sourceView: sourceView
        )
    }
}

extension PlaceDetailViewController: PlaceVenueRewardsViewDelegate {

    func placeVenueView(_ view: PlaceVenueRewardsView, didTapRedeem offer: RewardOffer, venue: PlaceVenue) {
        confirmAndRedeemOffer(offer, venueId: venue.venueId, venueName: venue.venueName) { [weak self] _ in
            // Refresh balance/affordability behind the voucher screen
            self?.loadVenueRewards()
        }
    }

    func placeVenueViewDidTapClaim(_ view: PlaceVenueRewardsView) {
        // Ownership is verified by a human: the claimer's contact info is
        // emailed to the admin, who approves or denies.
        AlertPresenter.showMultiFieldInput(
            title: "Claim \(place.name)",
            message: "Tell us how to reach you — we'll verify that you own this business and set you up as its owner.",
            fields: [
                (placeholder: "Your name", keyboardType: .default, initialText: nil),
                (placeholder: "Business email", keyboardType: .emailAddress, initialText: nil),
                (placeholder: "Phone (optional)", keyboardType: .phonePad, initialText: nil)
            ],
            confirmTitle: "Submit claim",
            from: self
        ) { [weak self] values in
            guard let self = self else { return }
            let contactName = values.count > 0 ? values[0]?.trimmingCharacters(in: .whitespacesAndNewlines) : nil
            let contactEmail = values.count > 1 ? values[1]?.trimmingCharacters(in: .whitespacesAndNewlines) : nil
            let contactPhone = values.count > 2 ? values[2]?.trimmingCharacters(in: .whitespacesAndNewlines) : nil

            guard let name = contactName, !name.isEmpty,
                  let email = contactEmail, !email.isEmpty, email.contains("@") else {
                self.showError("Please provide your name and a valid business email so we can verify your claim.")
                return
            }

            let loading = AlertPresenter.showLoading(message: "Submitting...", from: self)
            RewardsService.shared.claimPlace(
                placeId: self.place.globalPlaceId ?? self.place.id,
                googlePlaceId: self.place.googlePlaceId,
                contactName: name,
                contactEmail: email,
                contactPhone: contactPhone
            ) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        guard let self = self else { return }
                        switch result {
                        case .success:
                            self.showSuccess("Claim submitted — we'll be in touch after we verify your ownership.")
                            self.loadVenueRewards()
                        case .failure(let error):
                            self.showError(error)
                        }
                    }
                }
            }
        }
    }

    func placeVenueViewDidTapManage(_ view: PlaceVenueRewardsView, venue: PlaceVenue) {
        openVenueManagement(venue)
    }

    /// The rewards card's rows: the same store rewards page as Get Rewards
    func placeVenueViewDidTapRewards(_ view: PlaceVenueRewardsView) {
        getRewardsTapped()
    }

    func placeVenueView(_ view: PlaceVenueRewardsView, didTapAddToWallet venue: PlaceVenue) {
        WalletCardPresenter.present(venueId: venue.venueId, from: self)
    }

    func placeVenueViewDidTapStats(_ view: PlaceVenueRewardsView, venue: PlaceVenue) {
        let dashboardVC = VenueDashboardViewController(venueId: venue.venueId, venueName: venue.venueName)
        navigationController?.pushViewController(dashboardVC, animated: true)
    }

    // MARK: Storefront taps

    /// Reserve / Order / Catering / Book, and "see the full menu" — the
    /// owner's own links, opened in an in-app Safari sheet so a partner site
    /// that app-links away can't strand the person outside FavCircles.
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapStorefrontLink url: String, title: String) {
        guard let link = URL(string: url), ["http", "https"].contains(link.scheme?.lowercased() ?? "") else { return }
        AnalyticsService.shared.logEvent("storefront_link_tapped", parameters: ["place_id": place.id, "button": title])
        let safari = SFSafariViewController(url: link)
        safari.preferredControlTintColor = Constants.Colors.primary
        present(safari, animated: true)
    }

    func placeVenueView(_ view: PlaceVenueRewardsView, didTapFullMenu menu: StorefrontMenu, label: String,
                        ordering: StoreOrdering?, venue: PlaceVenue) {
        let menuVC = PlaceMenuViewController(menu: menu, label: label, placeName: place.name,
                                             ordering: ordering?.enabled == true ? ordering : nil, venueId: venue.venueId,
                                             photoURL: place.photos?.first)
        let nav = UINavigationController(rootViewController: menuVC)
        nav.modalPresentationStyle = .pageSheet
        present(nav, animated: true)
    }

    /// The store's waitlist: join, or see your place in line (2026-11-09)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapWaitlist waitlist: StoreWaitlist, entry: WaitlistEntry?, venue: PlaceVenue) {
        presentWaitlist(waitlist, entry: entry, venueId: venue.venueId, venueName: venue.venueName)
    }

    /// The join / your-spot sheet, from the store card or right after a scan
    /// (Wes, 2026-12-04), with "Order ahead while you wait" where the store
    /// takes orders online. `onClose` runs when the sheet goes away.
    func presentWaitlist(_ waitlist: StoreWaitlist, entry: WaitlistEntry?, venueId: String, venueName: String,
                         needsScan: Bool = false, onClose: (() -> Void)? = nil) {
        let status = WaitlistStatusViewController(venueId: venueId, venueName: venueName, waitlist: waitlist, entry: entry,
                                                  needsScan: needsScan)
        status.onChanged = { [weak self] _ in self?.venueLoader.loadVenueRewards() }
        status.onClose = onClose
        status.orderAhead = (isAvailable: { [weak self] in
                                 guard let self else { return false }
                                 return self.placeVenueData?.isOwner != true && self.orderingMenu(from: self.placeVenueData) != nil
                             },
                             open: { [weak self] in self?.orderTapped() })
        if let presentation = status.sheetPresentationController {
            presentation.detents = [.medium(), .large()]
            presentation.prefersGrabberVisible = true
        }
        present(status, animated: true)
    }

    /// Bring a friend (2026-11-09): one bubble — the store's link with the inviter on it
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapInviteFriend referral: StoreReferral, venue: PlaceVenue) {
        guard let urlString = referral.inviteUrl, let url = URL(string: urlString) else { return }
        let item = LinkPreviewItem(url: url, title: StoreReferralCopy.shareTitle(storeName: venue.venueName, referral: referral), image: nil)
        let sheet = UIActivityViewController(activityItems: [item], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = view.bounds
        }
        present(sheet, animated: true)
    }

    /// "Send your receipt": a delivery order's points (2026-11-06)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapSendReceipt venue: PlaceVenue, mode: String?) {
        let send = SendReceiptViewController(venueId: venue.venueId, venueName: venue.venueName, mode: mode)
        send.onEarned = { [weak self] in self?.loadVenueRewards() }
        present(UINavigationController(rootViewController: send), animated: true)
    }

    func placeVenueView(_ view: PlaceVenueRewardsView, didTapStorefrontPhotos urls: [String], startingAt index: Int) {
        guard !urls.isEmpty else { return }
        AnalyticsService.shared.logEvent("storefront_photos_opened", parameters: ["place_id": place.id, "count": urls.count])
        presentPhotoViewer(urls: urls, startingAt: index)
    }

    /// Owner bar → the store's Orders (the same screen Manage Store opens)
    /// The menu to order from, when the store takes orders in the app and has one
    private func orderingMenu(from data: PlaceVenueData?) -> (menu: StorefrontMenu, label: String, ordering: StoreOrdering, venue: PlaceVenue)? {
        guard let data, let venue = data.venue, let storefront = data.storefront,
              let ordering = storefront.ordering, ordering.enabled,
              let menu = storefront.menu, !menu.isEmpty else { return nil }
        return (menu, storefront.offeringsLabel, ordering, venue)
    }

    @objc private func orderTapped() {
        guard let target = orderingMenu(from: placeVenueData) else { return }
        placeVenueView(venueRewardsView, didTapFullMenu: target.menu, label: target.label, ordering: target.ordering, venue: target.venue)
    }

    /// The order banner: that order's status screen
    private func openMyOrder(_ order: StoreOrder) {
        navigationController?.pushViewController(OrderStatusViewController(order: order), animated: true)
    }

    func placeVenueViewDidTapOrders(_ view: PlaceVenueRewardsView, venue: PlaceVenue) {
        let orders = VenueOrdersViewController(venueId: venue.venueId)
        navigationController?.pushViewController(orders, animated: true)
    }

    func placeVenueViewDidToggleCustomerView(_ view: PlaceVenueRewardsView) {
        ownerEdit.toggleViewAsCustomer()
    }

    func placeVenueViewDidTapUpgrade(_ view: PlaceVenueRewardsView) {
        let paywallVC = OwnerPaywallViewController()
        paywallVC.venueId = placeVenueData?.venue?.venueId
        paywallVC.onSubscribed = { [weak self] in
            // Reload so the teaser disappears and the store card reflects
            // the unlocked state
            self?.loadVenueRewards()
        }
        navigationController?.pushViewController(paywallVC, animated: true)
    }

    /// The owner's single nav affordance: preview the page as a customer.
    /// Toggles with the same button (eye ⇄ eye.slash).
    @objc func ownerPreviewNavButtonTapped() {
        ownerEdit.toggleViewAsCustomer()
    }

    private func addOwnerPreviewNavButtonIfNeeded() {
        let alreadyAdded = navigationItem.rightBarButtonItems?.contains {
            $0.accessibilityLabel == "View as Customer"
        } ?? false
        guard !alreadyAdded else { return }

        let previewButton = UIBarButtonItem(
            image: UIImage(systemName: "eye"),
            style: .plain,
            target: self,
            action: #selector(ownerPreviewNavButtonTapped)
        )
        previewButton.accessibilityLabel = "View as Customer"
        navigationItem.rightBarButtonItems = (navigationItem.rightBarButtonItems ?? []) + [previewButton]
    }

    private var ownerPreviewNavButton: UIBarButtonItem? {
        navigationItem.rightBarButtonItems?.first { $0.accessibilityLabel == "View as Customer" }
    }

    private func openVenueManagement(_ venue: PlaceVenue, quickAction: VenueManageViewController.QuickAction? = nil) {
        // The owner usually got HERE from the manage screen ("Your place
        // page"). Pushing another copy grows the stack in a loop — pop back
        // to the existing one instead (carrying any quick action with us).
        if let stack = navigationController?.viewControllers,
           let existing = stack.compactMap({ $0 as? VenueManageViewController })
               .last(where: { $0.venueId == venue.venueId }) {
            existing.pendingQuickAction = quickAction
            navigationController?.popToViewController(existing, animated: true)
            return
        }
        let loading = AlertPresenter.showLoading(message: "Loading...", from: self)
        RewardsService.shared.getMyVenues { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let venues):
                        if let match = venues.first(where: { $0.venueId == venue.venueId }) {
                            let manageVC = VenueManageViewController(venue: match)
                            manageVC.pendingQuickAction = quickAction
                            self.navigationController?.pushViewController(manageVC, animated: true)
                        } else {
                            // Super-users manage venues they don't own — fall back to the full list
                            self.pushVenueManageFromAllVenues(venueId: venue.venueId)
                        }
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    /// Super-user: open the store page, where both QR codes print and email,
    /// giving the place its venue record (codes, no owner) first if it has none.
    private func enrollStoreForPrinting() {
        let placeId = place.globalPlaceId ?? place.id
        let loading = AlertPresenter.showLoading(message: "Opening the store's codes...", from: self)
        RewardsService.shared.enrollPlaceVenue(placeId: placeId, googlePlaceId: place.googlePlaceId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let enrolled):
                        // The page now has a store: the owner bar and Manage Store appear
                        self.venueLoader.loadVenueRewards()
                        let storeVC = VenueAdminDetailViewController(venue: enrolled.venue)
                        storeVC.onVenueChanged = { [weak self] in self?.venueLoader.loadVenueRewards() }
                        self.navigationController?.pushViewController(storeVC, animated: true)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func pushVenueManageFromAllVenues(venueId: String) {
        RewardsService.shared.listVenues { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch result {
                case .success(let venues):
                    if let match = venues.first(where: { $0.venueId == venueId }) {
                        let manageVC = VenueManageViewController(venue: match)
                        self.navigationController?.pushViewController(manageVC, animated: true)
                    } else {
                        self.showError("Could not load this venue's management page.")
                    }
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    // MARK: - Owner: cover photo

    func presentCoverPhotoPicker() {
        let photos = globalPlace?.photos ?? []
        guard !photos.isEmpty else {
            AlertPresenter.showError(
                title: "No Photos Yet",
                message: "Add photos to this place first — then pick which one leads the page.",
                from: self
            )
            return
        }
        guard let venueId = placeVenueData?.venue?.venueId else { return }

        let picker = CoverPhotoPickerViewController(
            photoUrls: photos.map { $0.url },
            currentCoverUrl: globalPlace?.coverPhotoUrl
        )
        picker.onSelect = { [weak self] url in
            guard let self = self else { return }
            RewardsService.shared.setVenueCoverPhoto(venueId: venueId, url: url) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success:
                        // Re-fetch so the carousel reorders with the new cover
                        self.loadGlobalPlaceData()
                        self.showSuccess("Cover photo updated")
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
        let nav = UINavigationController(rootViewController: picker)
        present(nav, animated: true)
    }
}

// MARK: - Owner customer preview (PlaceOwnerPreview)
extension PlaceDetailViewController: PlaceOwnerPreviewDelegate {
    /// The eye button itself flips (eye ⇄ eye.slash) so the way back is
    /// always visible; the store card re-renders for the chosen audience.
    func ownerPreviewDidToggle(_ viewingAsCustomer: Bool) {
        venueRewardsView.viewAsCustomer = viewingAsCustomer
        if let data = placeVenueData {
            layoutStoreCards(data)
            UIView.animate(withDuration: 0.25) { self.view.layoutIfNeeded() }
        } else {
            venueRewardsView.configure(with: placeVenueData)
        }
        refreshActionBar()
        ownerPreviewNavButton?.image = UIImage(systemName: viewingAsCustomer ? "eye.slash" : "eye")
    }

    // MARK: - On tap now (Brew Journal, 2026-12-07)

    /// One GET when the page opens, only for places with a venue record; a
    /// failure or an empty list leaves the section hidden.
    private func loadTapList() {
        guard let globalPlaceId = place.globalPlaceId, !globalPlaceId.isEmpty else { return }
        TapListService.shared.placeTaps(globalPlaceId: globalPlaceId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let data) = result, !data.taps.isEmpty else { return }
                self.onTapBeers = data.taps
                self.tapListView.configure(taps: data.taps)
                self.updateAboutCardVisibility()
            }
        }
    }

    private func openTapList() {
        guard let globalPlaceId = place.globalPlaceId else { return }
        let list = PlaceTapListViewController(globalPlaceId: globalPlaceId, placeName: place.name, taps: onTapBeers,
                                              photoURL: place.photos?.first)
        navigationController?.pushViewController(list, animated: true)
    }

    /// About card collapses entirely when none of description, hours or the
    /// saver's rating have content (hidden arranged subviews already
    /// collapse in-stack).
    func updateAboutCardVisibility() {
        // The combined card always has the address and the map
        let aboutIsEmpty = !usesCombinedInfoCard && descriptionLabel.isHidden && hoursLabel.isHidden && userRatingLabel.isHidden
            && goodToKnowLabel.isHidden && closedNoticeLabel.isHidden && tapListView.isHidden
        aboutTitleLabel.isHidden = aboutIsEmpty
        aboutCardView.isHidden = aboutIsEmpty
        aboutTopConstraint?.constant = aboutIsEmpty ? 0 : Constants.Spacing.medium
        aboutHeightConstraint?.isActive = aboutIsEmpty
    }
}

// MARK: - VenueRewardsLoaderDelegate

extension PlaceDetailViewController: VenueRewardsLoaderDelegate {
    func currentPlace(for loader: VenueRewardsLoader) -> Place { place }

    func loader(_ loader: VenueRewardsLoader, didLoadPartnerActionGroups groups: [PartnerActionGroup]) {
        partnerGroups = groups
        refreshPlaceActions()
    }

    func loader(_ loader: VenueRewardsLoader, didLoadVenueData data: PlaceVenueData) {
        if pullRefresh.isRefreshing { pullRefresh.endRefreshing() }
        placeVenueData = data
        getRewardsButton.isHidden = RewardsAvailability(data) == .none
        // "Order" up top at a store that takes orders (customers only; the
        // team has Manage Store). Same menu as the store card's button.
        orderButton.isHidden = data.isOwner == true || orderingMenu(from: data) == nil
        refreshPlaceActions()
        refreshActionBar()
        // The customer's open order, above everything else on the page
        // The customer's open reward ticket and open orders, first thing on the page
        let ticket = data.isOwner == true ? nil : data.venue.flatMap {
            RewardsService.shared.activeTicket(venueId: $0.venueId, venueName: $0.venueName)
        }
        orderBannerView.configure(orders: data.isOwner == true ? [] : (data.myOrders ?? [data.myOrder].compactMap { $0 }),
                                  ticket: ticket)
        orderBannerGap?.constant = orderBannerView.isHidden ? 0 : Constants.Spacing.small
        let hasVenue = data.venue != nil
        let showCard = layoutStoreCards(data)
        view.layoutIfNeeded()
        if scrollsToStoreRewards && showCard {
            scrollsToStoreRewards = false
            let shown = ownerTopCardView.isHidden ? venueRewardsView : ownerTopCardView
            let card = shown.convert(shown.bounds, to: scrollView)
            let top = scrollView.adjustedContentInset.top
            let maxY = max(-top, scrollView.contentSize.height - scrollView.bounds.height + scrollView.adjustedContentInset.bottom)
            scrollView.setContentOffset(CGPoint(x: 0, y: min(maxY, card.minY - top - Constants.Spacing.small)), animated: true)
        }

        // Owners get the eye that previews the page as customers see it
        // (the owner bar on the store card has the same toggle). Editing
        // lives in Manage Store, reached from that bar.
        ownerEdit.isVenueOwner = data.isOwner == true
        if hasVenue && data.isOwner == true {
            addOwnerPreviewNavButtonIfNeeded()
        }
    }

    func loaderVenueLookupFailed(_ loader: VenueRewardsLoader) {
        if pullRefresh.isRefreshing { pullRefresh.endRefreshing() }
        // Additive section — a failed lookup just leaves it collapsed
        venueRewardsView.configure(with: nil)
    }

    func loader(_ loader: VenueRewardsLoader, didLoadDetailRights canEdit: Bool) {
        canEditDetails = canEdit
    }

    func loader(_ loader: VenueRewardsLoader, didLoadGlobalPlace globalPlace: GlobalPlace) {
        self.globalPlace = globalPlace
        // Refresh media carousel with attribution data
        updateMediaCarousel()
    }

    func loaderGlobalPlaceLookupFailed(_ loader: VenueRewardsLoader) {
        // Continue with legacy Place model - no attribution data
        // But update media carousel to ensure photos are shown
        updateMediaCarousel()
    }
}

// MARK: - PlaceLookAroundControllerDelegate

extension PlaceDetailViewController: PlaceLookAroundControllerDelegate {
    func currentPlace(for controller: PlaceLookAroundController) -> Place { place }

    func lookAroundAvailabilityDidChange(_ controller: PlaceLookAroundController) {
        updateToggleButtonVisibility()
    }

    func lookAroundImageDidLoad(_ controller: PlaceLookAroundController) {
        if showingStreetView == true {
            updateImageView()
        }
    }

    func lookAroundDidAutoLoad(_ controller: PlaceLookAroundController) {
        // Only show street view automatically if there are no photos
        let hasPhotos = (place.photos != nil && !place.photos!.isEmpty) || customImage != nil

        if !hasPhotos {
            // No photos available, show street view
            showingStreetView = true
            updateImageView()
            streetViewToggleButton.isHidden = true // Hide toggle when street view is the only option
            // Hide update info button since we now have street view
            // self.updateInfoButton.isHidden = true // Commented - automatic migration
            Logger.debug("PlaceDetailViewController: Auto-showing street view for place without photos")
        } else {
            // Has photos, just store street view for toggle option
            updateToggleButtonVisibility()
            Logger.debug("PlaceDetailViewController: Street view loaded but not shown (place has photos)")
        }
    }
}

// MARK: - PlaceNotesEditControllerDelegate

extension PlaceDetailViewController: PlaceNotesEditControllerDelegate {
    func currentPlace(for controller: PlaceNotesEditController) -> Place { place }
    func mySaveOfVenue(for controller: PlaceNotesEditController) -> Place? { mySaveOfVenue }

    func notesEdit(_ controller: PlaceNotesEditController, didLoadMySave mine: Place) {
        mySaveOfVenue = mine
        // My own rating line appears once my copy of the venue is known
        updateUserRatingLine()
        updateAboutCardVisibility()
        // Refresh just the notes section with our own note
        if let myNotes = mine.privateNotes, !myNotes.isEmpty {
            notesLabel.text = myNotes
            notesLabel.isHidden = false
            addNotesButton.isHidden = true
            notesEditButton.isHidden = false
        }
    }

    func notesEdit(_ controller: PlaceNotesEditController, didSave privateNotes: String, updatedPlace: Place) {
        // Keep the in-memory model in sync — the notes editor
        // seeds from the target record, so a stale copy would
        // show (and then re-save) the old text
        if updatedPlace.id == place.id {
            place = updatedPlace
        } else {
            mySaveOfVenue = updatedPlace
        }

        // Only the saver has a note, and only they ever see it
        let notesText = privateNotes

        if !notesText.isEmpty {
            notesLabel.text = notesText
            notesLabel.textColor = Constants.Colors.gray
            notesLabel.font = UIFont.systemFont(ofSize: Constants.FontSize.medium)
            notesLabel.isHidden = false
            addNotesButton.isHidden = true
            notesEditButton.isHidden = false
        } else {
            notesLabel.isHidden = true
            addNotesButton.isHidden = false
            notesEditButton.isHidden = true
        }
    }
}

// MARK: - Guide: what you can do with the place you just added

extension PlaceDetailViewController {
    /// Right after adding a place from the tour's guide (ScreenGuide,
    /// 2026-11-07): check in, photos, directions and friends, share, then back
    /// to the tour
    func runOwnPlaceGuideIfSent() {
        guard place.isAddedByCurrentUser, OnboardingManager.shared.takeGuide(.ownPlace) else { return }
        let copy = ScreenGuideCopy.stops(.ownPlace, placeName: place.name)
        let scrollTo = { [weak self] (view: UIView) in
            guard let self else { return }
            let rect = view.convert(view.bounds, to: self.scrollView).insetBy(dx: 0, dy: -120)
            self.scrollView.scrollRectToVisible(rect, animated: false)
        }
        let top = { [weak self] in
            guard let self else { return }
            self.scrollView.setContentOffset(CGPoint(x: 0, y: -self.scrollView.adjustedContentInset.top), animated: false)
        }
        let visible = { (view: UIView) -> UIView? in view.isHidden || view.window == nil ? nil : view }
        ScreenGuide.run([
            ScreenGuide.Stop(copy: copy[0], target: { [weak self] in self.flatMap { visible($0.checkInGuideTarget) } }, prepare: top),
            ScreenGuide.Stop(copy: copy[1], target: { [weak self] in self.flatMap { visible($0.addPhotoButton) } }, prepare: top),
            ScreenGuide.Stop(copy: copy[2], target: { [weak self] in self.flatMap { visible($0.directionsGuideTarget) } },
                             prepare: { [weak self] in if let self { scrollTo(self.directionsGuideTarget) } }),
            ScreenGuide.Stop(copy: copy[3], target: { nil }, prepare: top)
        ], finish: ScreenGuideCopy.finish(.ownPlace), in: self,
           onBack: { [weak self] in if let self { ScreenGuide.backToTour(from: self) } })
    }
}

// MARK: - Guide: a place someone suggested to you

extension PlaceDetailViewController {
    /// Opened from "X suggested Y for you" by someone new (Wes, 2026-11-25:
    /// "bring me to the placeview of the place and direct me to save it and
    /// learn more about the place view ... with the skip button as a way
    /// out"). What the page is, Save, how to get there, then on to a place
    /// of their own or back to the tour.
    func runSuggestedPlaceGuideIfSent() {
        guard let fromName = OnboardingManager.shared.takeSuggestedPlaceGuide(placeId: place.id) else { return }
        let copy = ScreenGuideCopy.stops(.suggestedPlace, placeName: place.name, fromName: fromName)
        let top = { [weak self] in
            guard let self else { return }
            self.scrollView.setContentOffset(CGPoint(x: 0, y: -self.scrollView.adjustedContentInset.top), animated: false)
        }
        let scrollTo = { [weak self] (view: UIView) in
            guard let self else { return }
            let rect = view.convert(view.bounds, to: self.scrollView).insetBy(dx: 0, dy: -120)
            self.scrollView.scrollRectToVisible(rect, animated: false)
        }
        let visible = { (view: UIView) -> UIView? in view.isHidden || view.window == nil ? nil : view }
        ScreenGuide.run([
            ScreenGuide.Stop(copy: copy[0], target: { nil }, prepare: top),
            ScreenGuide.Stop(copy: copy[1], target: { [weak self] in self.flatMap { visible($0.addToCircleButton) } },
                             prepare: { [weak self] in if let self { scrollTo(self.addToCircleButton) } }),
            ScreenGuide.Stop(copy: copy[2], target: { [weak self] in self.flatMap { visible($0.directionsGuideTarget) } },
                             prepare: { [weak self] in if let self { scrollTo(self.directionsGuideTarget) } })
        ], finish: ScreenGuideCopy.finish(.suggestedPlace), in: self, skipTitle: "Skip",
           onNext: { [weak self] in if let self { ScreenGuide.addPlace(from: self) } },
           onBack: { [weak self] in if let self { ScreenGuide.backToTour(from: self) } })
    }
}

// MARK: - "Share a place" walkthrough (a scanned guide QR, 2026-11-11)

extension PlaceDetailViewController: ScanGuideHost {
    func runScanGuideIfSent() {
        guard OnboardingManager.shared.takeGuide(.sharePlace) else { return }
        let copy = ScreenGuideCopy.stops(.sharePlace, placeName: place.name)
        let shareButton = { [weak self] () -> UIView? in
            self?.navigationItem.rightBarButtonItems?
                .first(where: { $0.accessibilityLabel == "Share" })?
                .value(forKey: "view") as? UIView
        }
        ScreenGuide.run([
            ScreenGuide.Stop(copy: copy[0], target: shareButton),
            ScreenGuide.Stop(copy: copy[1], target: shareButton),
            ScreenGuide.Stop(copy: copy[2], target: { nil })
        ], finish: ScreenGuideCopy.finish(.sharePlace), in: self, onBack: {})
    }
}

// MARK: - Guide: the store they joined at in the App Clip (2026-11-26)

extension PlaceDetailViewController {
    /// Their store's page, its bell, their rewards there (where live), then
    /// `then` carries on into the first run. Skip also carries on.
    func runStoreWelcomeGuide(rewardsLive: Bool, then: @escaping () -> Void) {
        let copy = StoreWelcomeGuideCopy.stops(storeName: place.name, rewardsLive: rewardsLive)
        let top = { [weak self] in
            guard let self else { return }
            self.scrollView.setContentOffset(CGPoint(x: 0, y: -self.scrollView.adjustedContentInset.top), animated: false)
        }
        let scrollTo = { [weak self] (view: UIView) in
            guard let self else { return }
            let rect = view.convert(view.bounds, to: self.scrollView).insetBy(dx: 0, dy: -120)
            self.scrollView.scrollRectToVisible(rect, animated: false)
        }
        let visible = { (view: UIView) -> UIView? in view.isHidden || view.window == nil || view.bounds.height < 1 ? nil : view }
        var stops = [
            ScreenGuide.Stop(copy: copy[0], target: { nil }, prepare: top),
            ScreenGuide.Stop(copy: copy[1], target: { [weak self] in self.flatMap { visible($0.alertsBellButton) } },
                             prepare: { [weak self] in if let self { scrollTo(self.alertsBellButton) } })
        ]
        if copy.count > 2 {
            stops.append(ScreenGuide.Stop(copy: copy[2], target: { [weak self] in self.flatMap { visible($0.venueRewardsView) } },
                                          prepare: { [weak self] in if let self { scrollTo(self.venueRewardsView) } }))
        }
        var finished = false
        let carryOn = {
            guard !finished else { return }
            finished = true
            top()
            then()
        }
        ScreenGuide.run(stops, finish: StoreWelcomeGuideCopy.finish, in: self, skipTitle: "Skip",
                        onBack: carryOn, onSkip: carryOn, onAbandon: carryOn)
    }
}

// MARK: - Where the store card goes (2026-12-14)

extension PlaceDetailViewController {
    /// The store's own team sees its card first, under the photo; everyone
    /// else (and the team in "View as customer") sees it under the map.
    /// Returns whether the store card shows at all.
    @discardableResult
    fileprivate func layoutStoreCards(_ data: PlaceVenueData) -> Bool {
        // The card shows for enrolled venues AND for the venue-less
        // "Is this your store?" claim states — collapsing on
        // !hasVenue alone clipped the claim card to zero height
        let hasVenue = data.venue != nil
        let showsClaimCard = (data.claim?.canClaim == true) || (data.claim?.myClaimStatus != nil)
        let showCard = hasVenue || showsClaimCard
        let onTop = showCard && hasVenue && data.isOwner == true && !venueRewardsView.viewAsCustomer
            && (ClientConfigService.shared.config.placePage?.ownerCardTop ?? true)

        if onTop {
            ownerTopCardView.viewAsCustomer = false
            ownerTopCardView.configure(with: data)
        }
        ownerTopCardHeight?.isActive = !onTop
        ownerTopCardGap?.constant = onTop ? Constants.Spacing.small : 0
        ownerTopCardView.isHidden = !onTop

        venueRewardsView.configure(with: data)
        let lowerShows = showCard && !onTop
        venueRewardsView.isHidden = !lowerShows
        venueRewardsHeightConstraint?.isActive = !lowerShows
        // Docks tight under the map — the claim card and the map
        // both describe the physical location, so they read as one
        venueRewardsTopConstraint?.constant = lowerShows ? Constants.Spacing.small : 0
        return showCard
    }
}
