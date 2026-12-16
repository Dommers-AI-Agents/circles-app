import UIKit

/// The store owner's page for one store (managers and super-users see it too),
/// grouped the way an owner thinks: at a glance, the place page, the loyalty
/// program, announcements, the window sticker, owner & team, help. Which rows
/// show and which need Business lives in VenueManageLayout; the copy in
/// VenueManageCopy. Reached from OwnerVenuesViewController, the place page and
/// the super-user store page.
class VenueManageViewController: BaseViewController {

    // MARK: - Properties

    // Internal: the place page pops back to an existing manage screen for the
    // same venue instead of pushing a duplicate
    let venueId: String

    /// Compose flow to fire as soon as the screen appears — set by the place
    /// page's inline "📣 Announcement" / "🎁 New Offer" quick actions
    enum QuickAction {
        case addAnnouncement
        case addOffer
    }
    var pendingQuickAction: QuickAction?
    private let venueName: String
    private var offers: [RewardOffer]
    private var announcements: [VenueAnnouncement]
    private var earnRate: Int
    private var savePoints: Int
    private var registerCode: String
    private var contactName: String?
    private var contactEmail: String?
    private let windowCode: String
    private let windowStickerUrl: String?
    // Business-tier gate (offers/announcements/earn rate/register QR) —
    // per-venue: the subscription only covers the store it was bought for.
    // Seeded from the venue payload when present, otherwise optimistic to
    // avoid flashing locks; the server enforces regardless.
    private var ownerPremium: Bool
    /// The store widget's free 90 days unlock loyalty setup (2026-11-30)
    private var widgetLoyaltyUntil: String?
    private var widgetLoyalty: Bool { VenueManageLayout.widgetLoyaltyOpen(until: widgetLoyaltyUntil) }
    private var managerCount: Int = 0
    /// Orders waiting to be accepted (the Orders row leads with it)
    private var newOrders: Int
    /// Delivery receipts: the store's setting and how many wait (2026-11-06)
    private var deliveryMode: DeliveryReceiptMode
    /// Automatic nudges — win-back, birthday, almost there (2026-11-09)
    private var automations: StoreAutomations
    /// The waitlist's setting and how many wait (2026-11-09)
    private var waitlist: StoreWaitlist
    /// Bring a friend: the referral points (2026-11-09)
    private var referrals: StoreReferralSettings
    private var waitlistWaiting = 0
    private var waitlistObserver: NSObjectProtocol?
    private var pendingReceipts: Int
    private var ordersObserver: NSObjectProtocol?
    private let stats: AdminVenueStats?
    /// Online-only brand store: no window sticker, register card, hours or cover
    private let isVirtual: Bool
    /// Summary line for the hours row, once the place has been read
    private var hoursSummary: String?
    /// How many photos the place has, once it has been read
    private var photoCount: Int?
    /// The store as it came in: the owner tour opens with it (2026-12-12)
    private let adminVenue: AdminVenue
    /// How far the owner tour got (its row leads the screen until it's done)
    private var ownerTourProgress: StoreOwnerTourProgress?

    /// The wash, the store's photo and its name over the tools (2026-12-08)
    private lazy var chrome = RichListChrome(compactTitle: venueName)
    /// The table header: the store's name (rich) over the Business banner
    private let headerStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .vertical
        return stack
    }()
    private var bannerContainer: UIView?
    private var showingStorePhoto = false

    private typealias Row = VenueManageLayout.Row

    /// Rebuilt on every reload so offers/announcements added in place show up
    private var layout: [(section: VenueManageLayout.Section, rows: [Row])] = []

    private func rebuildLayout() {
        layout = VenueManageLayout.sections(.init(
            isVirtual: isVirtual,
            hasPlace: venuePlaceId != nil,
            hasStats: stats != nil,
            offerCount: offers.count,
            announcementCount: announcements.count,
            orderingOn: storefront?.ordering?.enabled == true,
            waitlistOn: waitlist.enabled,
            paymentsOffered: storefront?.ordering?.paymentsOffered == true,
            ownerTourPending: ownerTourProgress.map { !$0.isComplete } ?? false
        ))
    }

    private func reload() {
        rebuildLayout()
        tableView.reloadData()
        updateHero()
    }

    // MARK: - Header (2026-12-08)

    /// The store's name and what's going on there, over the wash
    private func updateHero() {
        guard chrome.isRich else { return }
        chrome.hero.configure(
            title: venueName,
            subtitle: VenueManageCopy.heroSummary(premium: businessHeaderState, newOrders: newOrders,
                                                  waiting: waitlist.enabled ? waitlistWaiting : 0,
                                                  saves: stats?.saves, followers: stats?.followers),
            symbol: showingStorePhoto ? nil : (isVirtual ? "bag.fill" : "storefront.fill"),
            tint: RichStyle.Tint.forKey(venueName)
        )
        sizeTableHeader(force: true)
    }

    /// The store's photo across the top of the wash
    private func showStorePhoto(_ url: String?) {
        guard chrome.isRich, !showingStorePhoto, let url, !url.isEmpty else { return }
        showingStorePhoto = true
        chrome.hero.topInset = 96
        chrome.backdrop.showPhoto(from: url)
        updateHero()
    }

    /// The hero (rich) and the Business banner share the table header
    private func sizeTableHeader(force: Bool = false) {
        let width = tableView.bounds.width
        guard width > 0, !headerStack.arrangedSubviews.isEmpty else { return }
        let height = headerStack.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
        let size = CGSize(width: width, height: height)
        guard force || headerStack.frame.size != size || tableView.tableHeaderView !== headerStack else { return }
        headerStack.frame = CGRect(origin: .zero, size: size)
        tableView.tableHeaderView = headerStack
    }

    // MARK: - Storefront (menu, buttons, photos)

    /// Loaded once on appear; the editors hand back the saved copy.
    private var storefront: VenueStorefront?

    private func loadStorefront() {
        RewardsService.shared.fetchStorefront(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let storefront) = result else { return }
                self.storefront = storefront
                // No place page (online-only): the store's own photos lead
                if self.venuePlaceId == nil { self.showStorePhoto(storefront.gallery.first?.url) }
                self.reload()
                self.refreshNewOrders()
            }
        }
    }

    private func openStorefrontRow(_ row: Row) {
        let onSaved: (VenueStorefront) -> Void = { [weak self] saved in
            self?.storefront = saved
            self?.reload()
        }
        switch row {
        case .storefrontButtons:
            let vc = VenueStorefrontActionsViewController(venueId: venueId, actions: storefront?.actions)
            vc.onSaved = onSaved
            navigationController?.pushViewController(vc, animated: true)
        case .menu:
            let vc = VenueStorefrontOfferingsViewController(venueId: venueId, label: storefront?.offeringsLabel ?? "Menu", offerings: storefront?.offerings)
            vc.onSaved = onSaved
            navigationController?.pushViewController(vc, animated: true)
        case .fullMenu:
            let vc = VenueMenuEditorViewController(venueId: venueId, label: storefront?.offeringsLabel ?? "Menu", menu: storefront?.menu)
            vc.websiteMenuURL = storefront?.actions?.menu
            vc.onSaved = onSaved
            navigationController?.pushViewController(vc, animated: true)
        case .orders where storefront?.ordering?.enabled == true:
            navigationController?.pushViewController(VenueOrdersViewController(venueId: venueId), animated: true)
        case .orders, .onlineOrdering:
            let vc = VenueOrderingSettingsViewController(venueId: venueId, venueName: venueName, storefront: storefront)
            // A menu added from the ordering screen updates the store's rows too
            vc.onMenuSaved = { [weak self] fresh in
                self?.storefront = fresh
                self?.reload()
            }
            vc.onSaved = { [weak self] _ in
                // Re-read the storefront so the rows show the new setting
                guard let self else { return }
                RewardsService.shared.fetchStorefront(venueId: self.venueId) { result in
                    DispatchQueue.main.async {
                        if case .success(let fresh) = result { self.storefront = fresh }
                        self.reload()
                    }
                }
            }
            navigationController?.pushViewController(vc, animated: true)
        case .orderPage:
            let vc = VenueOrderPageViewController(venueId: venueId, venueName: venueName, page: storefront?.orderingPage,
                                                  orderingOn: storefront?.ordering?.enabled == true)
            vc.site = storefront?.site
            vc.siteOptions = storefront?.siteOptions
            vc.onSiteSaved = { [weak self] fresh in
                self?.storefront = fresh
                self?.reload()
            }
            vc.onChanged = { [weak self] _ in
                guard let self else { return }
                RewardsService.shared.fetchStorefront(venueId: self.venueId) { result in
                    DispatchQueue.main.async {
                        if case .success(let fresh) = result { self.storefront = fresh }
                        self.reload()
                    }
                }
            }
            navigationController?.pushViewController(vc, animated: true)
        case .gallery:
            let vc = VenueStorefrontGalleryViewController(venueId: venueId, photos: storefront?.gallery ?? [])
            vc.onSaved = onSaved
            navigationController?.pushViewController(vc, animated: true)
        default:
            break
        }
    }

    // MARK: - UI Elements

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 56
        return table
    }()

    // MARK: - Init

    init(venue: AdminVenue) {
        self.adminVenue = venue
        self.venueId = venue.venueId
        self.venueName = venue.venueName
        self.newOrders = venue.newOrders ?? 0
        self.deliveryMode = DeliveryReceiptMode(rawValue: venue.deliveryReceipts ?? "off") ?? .off
        self.automations = venue.automations ?? .off
        self.waitlist = venue.waitlist ?? StoreWaitlist()
        self.referrals = venue.referrals ?? .off
        self.pendingReceipts = venue.pendingReceipts ?? 0
        self.offers = venue.offers ?? []
        self.announcements = venue.announcements ?? []
        self.earnRate = venue.earnRate ?? 25
        self.savePoints = venue.savePoints ?? 25
        self.registerCode = venue.registerCode
        self.contactName = venue.contactName
        self.contactEmail = venue.contactEmail
        self.windowCode = venue.windowCode
        self.windowStickerUrl = venue.windowStickerUrl
        self.venuePlaceId = venue.globalPlaceId ?? venue.googlePlaceId
        self.managerCount = venue.managerUserIds?.count ?? 0
        self.stats = venue.stats
        self.isVirtual = venue.isVirtual == true
        // Default LOCKED until the server confirms — an optimistic-true here
        // showed free owners unlocked tools that then 403'd on tap
        self.ownerPremium = venue.ownerPremium ?? false
        self.widgetLoyaltyUntil = venue.storeWidgetLoyaltyUntil
        super.init(nibName: nil, bundle: nil)
    }

    /// Place identity for the "view public page" jump (globalPlaceId preferred)
    private let venuePlaceId: String?

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Lifecycle

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        refreshNewOrders()
        refreshWaitlistCount()
        refreshOwnerTourRow()
        runStoreManageGuideIfSent()
        if let action = pendingQuickAction {
            pendingQuickAction = nil
            switch action {
            case .addAnnouncement: addAnnouncement()
            case .addOffer: addOffer()
            }
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = venueName
        view.backgroundColor = .systemBackground

        // Round trip to the public place page - the same page customers see
        if venuePlaceId != nil {
            let viewPageButton = UIBarButtonItem(
                image: UIImage(systemName: "eye"),
                style: .plain,
                target: self,
                action: #selector(viewPublicPageTapped)
            )
            viewPageButton.accessibilityLabel = "View public page"
            navigationItem.rightBarButtonItem = viewPageButton
        }

        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "ManageCell")
        tableView.register(StatGridCell.self, forCellReuseIdentifier: StatGridCell.reuseId)
        rebuildLayout()

        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        if chrome.isRich {
            // The hero shares the header with the Business banner, so the
            // table lets go of it before it moves into the stack
            tableView.tableHeaderView = nil
            headerStack.addArrangedSubview(chrome.hero)
            updateHero()
        }

        refreshOwnerPremium()
        loadStorefront()
        loadHoursSummary()
        loadOwnerTourProgress()
        ordersObserver = NotificationCenter.default.addObserver(
            forName: VenueOrdersViewController.ordersChanged, object: nil, queue: .main
        ) { [weak self] _ in self?.refreshNewOrders() }
        // A party joined while this screen is up (the push posts this)
        waitlistObserver = NotificationCenter.default.addObserver(
            forName: .waitlistChanged, object: nil, queue: .main
        ) { [weak self] _ in self?.refreshWaitlistCount() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        sizeTableHeader()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        // Whatever the owner did here, Home's store card asks afresh. Here,
        // not in deinit: Home appears (and decides whether to ask) first.
        OwnedStoreCache.markStale()
    }

    deinit {
        if let ordersObserver { NotificationCenter.default.removeObserver(ordersObserver) }
        if let waitlistObserver { NotificationCenter.default.removeObserver(waitlistObserver) }
    }

    /// How many parties are in line, while the waitlist is on. The row used
    /// to learn this only from the Waitlist screen itself, so it said "no
    /// one waiting" until you opened that screen and came back (Wes,
    /// 2026-12-01).
    private func refreshWaitlistCount() {
        guard waitlist.enabled || waitlistWaiting > 0 else { return }
        WaitlistService.shared.storeLine(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let data) = result else { return }
                guard data.settings != self.waitlist || data.line.count != self.waitlistWaiting else { return }
                self.waitlist = data.settings
                self.waitlistWaiting = data.line.count
                self.reload()
            }
        }
    }

    /// How many orders are waiting, while the store takes orders
    private func refreshNewOrders() {
        guard storefront?.ordering?.enabled == true || newOrders > 0 else { return }
        OrderService.shared.storeOrders(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let orders) = result else { return }
                let waiting = orders.filter { $0.status == "placed" }.count
                guard waiting != self.newOrders else { return }
                self.newOrders = waiting
                self.reload()
            }
        }
    }

    // MARK: - Business gate

    private func refreshOwnerPremium() {
        RewardsService.shared.getRewardsProfile { [weak self] result in
            guard let self = self, case .success(let profile) = result else { return }
            if profile.isSuperUser {
                DispatchQueue.main.async { self.applyOwnerPremium(true) }
                return
            }
            // Per-venue: the subscription covers only the store it was bought
            // for, so ask for this venue's own flag rather than the account.
            RewardsService.shared.getMyVenues { [weak self] venuesResult in
                DispatchQueue.main.async {
                    guard let self = self, case .success(let venues) = venuesResult else { return }
                    let mine = venues.first { $0.venueId == self.venueId }
                    self.widgetLoyaltyUntil = mine?.storeWidgetLoyaltyUntil
                    self.applyOwnerPremium(mine?.ownerPremium ?? false)
                }
            }
        }
    }

    private func applyOwnerPremium(_ premium: Bool) {
        ownerPremium = premium
        // Header only on server confirmation — ownerPremium may start
        // optimistic, and neither state should flash before it's known.
        updateBusinessHeader(premium: premium)
        // The plan row reads the confirmed state, so reload either way
        reload()
    }

    func presentOwnerPaywall() {
        let paywallVC = OwnerPaywallViewController()
        paywallVC.venueId = venueId
        paywallVC.onSubscribed = { [weak self] in
            // Server truth, not local optimism: the purchase path now awaits
            // the backend verify (and the backend busts its user cache), so
            // this refresh comes back premium — and if activation is still in
            // flight, the screen stays honest instead of unlocking rows that
            // would 403.
            self?.refreshOwnerPremium()
        }
        navigationController?.pushViewController(paywallVC, animated: true)
    }

    // MARK: - Business status header

    /// nil until the server has confirmed the venue's premium state
    private var businessHeaderState: Bool?

    /// Top-of-screen subscription feedback, server-confirmed only. Subscribed:
    /// a green "Business active" banner — otherwise the only signal owners get
    /// is the *absence* of locks, which is easy to miss. Not subscribed: the
    /// bold Business upsell; tapping it opens the paywall for this venue.
    private func updateBusinessHeader(premium: Bool) {
        guard businessHeaderState != premium else { return }
        businessHeaderState = premium

        let content: UIView
        if premium {
            content = makeBusinessActiveBanner()
        } else {
            let promo = BusinessUpsellBanner()
            promo.onTap = { [weak self] in self?.presentOwnerPaywall() }
            content = promo
        }

        let container = UIView()
        container.addSubview(content)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: container.topAnchor, constant: 8),
            content.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 20),
            content.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -20),
            content.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        ])

        // Below the store's name (rich); sizeTableHeader gives it its frame
        bannerContainer?.removeFromSuperview()
        bannerContainer = container
        headerStack.addArrangedSubview(container)
        updateHero()
        sizeTableHeader(force: true)
    }

    private func makeBusinessActiveBanner() -> UIView {
        let banner = UIView()
        banner.backgroundColor = UIColor.systemGreen.withAlphaComponent(chrome.isRich ? 0.18 : 0.12)
        banner.layer.cornerRadius = chrome.isRich ? 16 : 10
        banner.layer.cornerCurve = .continuous
        banner.translatesAutoresizingMaskIntoConstraints = false

        let icon = UIImageView(image: UIImage(systemName: "checkmark.seal.fill"))
        icon.tintColor = .systemGreen
        icon.contentMode = .scaleAspectFit
        icon.translatesAutoresizingMaskIntoConstraints = false

        let titleLabel = UILabel()
        titleLabel.text = "FavCircles Business active"
        titleLabel.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = Constants.Colors.label
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        let subtitleLabel = UILabel()
        subtitleLabel.text = "This store's offers, announcements, loyalty, and full stats are unlocked."
        subtitleLabel.font = UIFont.systemFont(ofSize: 13)
        subtitleLabel.textColor = .secondaryLabel
        subtitleLabel.numberOfLines = 0
        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false

        banner.addSubview(icon)
        banner.addSubview(titleLabel)
        banner.addSubview(subtitleLabel)
        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: banner.leadingAnchor, constant: 12),
            icon.centerYAnchor.constraint(equalTo: banner.centerYAnchor),
            icon.widthAnchor.constraint(equalToConstant: 26),
            icon.heightAnchor.constraint(equalToConstant: 26),

            titleLabel.topAnchor.constraint(equalTo: banner.topAnchor, constant: 10),
            titleLabel.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 10),
            titleLabel.trailingAnchor.constraint(equalTo: banner.trailingAnchor, constant: -12),

            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 2),
            subtitleLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            subtitleLabel.trailingAnchor.constraint(equalTo: titleLabel.trailingAnchor),
            subtitleLabel.bottomAnchor.constraint(equalTo: banner.bottomAnchor, constant: -10)
        ])
        return banner
    }

    // MARK: - Public page

    @objc private func viewPublicPageTapped() {
        guard let placeId = venuePlaceId else { return }
        let loading = AlertPresenter.showLoading(message: "Loading...", from: self)
        PlaceService.shared.fetchPlaceById(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let place):
                        let placeVC = PlaceDetailViewController(place: place)
                        self.navigationController?.pushViewController(placeVC, animated: true)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    // MARK: - Earn rate

    private func editEarnRate() {
        showTextInput(
            title: "Points per purchase",
            message: "How many points customers earn each time they scan your register card after buying something.",
            placeholder: "e.g. 25",
            initialText: "\(earnRate)",
            keyboardType: .numberPad
        ) { [weak self] value in
            guard let self = self,
                  let value = value?.trimmingCharacters(in: .whitespacesAndNewlines),
                  let rate = Int(value), rate > 0 else { return }

            let loading = AlertPresenter.showLoading(message: "Updating...", from: self)
            RewardsService.shared.updateEarnRate(venueId: self.venueId, earnRate: rate) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        guard let self = self else { return }
                        switch result {
                        case .success(let newRate):
                            self.earnRate = newRate
                            self.reload()
                        case .failure(let error):
                            self.showError(error)
                        }
                    }
                }
            }
        }
    }

    /// Joining / saving points: the owner sets them (Wes, 2026-10-30)
    private func editBonusPoints(field: String, title: String, message: String, current: Int) {
        showTextInput(title: title, message: message, placeholder: "e.g. 25", initialText: "\(current)", keyboardType: .numberPad) { [weak self] value in
            guard let self, let text = value?.trimmingCharacters(in: .whitespacesAndNewlines), let points = Int(text), points >= 0 else { return }
            let loading = AlertPresenter.showLoading(message: "Updating\u{2026}", from: self)
            RewardsService.shared.updateBonusPoints(venueId: self.venueId, field: field, points: points) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        guard let self else { return }
                        switch result {
                        case .success(let saved):
                            self.savePoints = saved.savePoints ?? self.savePoints
                            self.reload()
                        case .failure(let error):
                            self.showError(error)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Offers & announcements

    private func addOffer() { openOfferForm(nil) }
    private func manageOffer(_ offer: RewardOffer) { openOfferForm(offer) }

    private func openOfferForm(_ offer: RewardOffer?) {
        let form = VenueOfferFormViewController(venueId: venueId, earnRate: earnRate, offer: offer)
        form.onSaved = { [weak self] offers in
            self?.offers = offers
            self?.reload()
        }
        form.onPosted = { [weak self] post, alertedLine in
            guard let self else { return }
            StorePostShareController.offer(post: post, alertedLine: alertedLine, venueName: self.venueName, placeId: self.venuePlaceId, from: self)
        }
        navigationController?.pushViewController(form, animated: true)
    }

    private func addAnnouncement() { openAnnouncementForm(nil) }
    private func manageAnnouncement(_ announcement: VenueAnnouncement) { openAnnouncementForm(announcement) }

    private func openAnnouncementForm(_ announcement: VenueAnnouncement?) {
        let form = VenueAnnouncementFormViewController(venueId: venueId, announcement: announcement)
        form.onSaved = { [weak self] announcements in
            self?.announcements = announcements
            self?.reload()
        }
        form.onPosted = { [weak self] post, alertedLine in
            guard let self else { return }
            StorePostShareController.offer(post: post, alertedLine: alertedLine, venueName: self.venueName, placeId: self.venuePlaceId, from: self)
        }
        navigationController?.pushViewController(form, animated: true)
    }

    // MARK: - Business info (free tier)

    private func editContactName() {
        showTextInput(
            title: "Contact Name",
            message: "Who should FavCircles reach about this venue?",
            placeholder: "Name",
            initialText: contactName
        ) { [weak self] value in
            guard let self = self,
                  let value = value?.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
            self.saveVenueInfo(contactName: value, contactEmail: nil)
        }
    }

    private func editContactEmail() {
        showTextInput(
            title: "Contact Email",
            message: "Monthly reports and printable QR codes are sent here.",
            placeholder: "you@business.com",
            initialText: contactEmail,
            keyboardType: .emailAddress
        ) { [weak self] value in
            guard let self = self,
                  let value = value?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !value.isEmpty else { return }
            self.saveVenueInfo(contactName: nil, contactEmail: value)
        }
    }

    private func saveVenueInfo(contactName: String?, contactEmail: String?) {
        let loading = AlertPresenter.showLoading(message: "Saving...", from: self)
        RewardsService.shared.updateVenueInfo(
            venueId: venueId,
            contactName: contactName,
            contactEmail: contactEmail
        ) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let venue):
                        self.contactName = venue.contactName
                        self.contactEmail = venue.contactEmail
                        self.reload()
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    // MARK: - Window QR (free tier)

    private func showWindowQR() {
        // Fall back to the documented sticker link shape when an older
        // my-venues payload has no explicit URL
        let url = windowStickerUrl ?? "\(ShareLinks.base)/s/\(windowCode)"
        let qrVC = VenueQRViewController(venueName: venueName, stickerUrl: url, kind: .window, venueId: venueId)
        navigationController?.pushViewController(qrVC, animated: true)
    }

    // MARK: - Register QR

    private func rotateRegisterCode() {
        showTextInput(
            title: "Generate New Register QR",
            message: "Your current printed register card stops working IMMEDIATELY once the new code is generated. Set the points customers earn per purchase with the new card:",
            initialText: "\(earnRate)",
            keyboardType: .numberPad
        ) { [weak self] value in
            guard let self = self else { return }
            let rate = Int(value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")

            self.showConfirmation(
                title: "Replace register QR?",
                message: "The old card becomes invalid the moment the new code is created. Print and display the new one right away.",
                confirmTitle: "Generate",
                isDestructive: true
            ) { [weak self] in
                self?.performRotation(earnRate: rate)
            }
        }
    }

    private func performRotation(earnRate: Int?) {
        let loading = AlertPresenter.showLoading(message: "Generating new code...", from: self)
        RewardsService.shared.rotateRegisterCode(venueId: venueId, earnRate: earnRate) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let rotated):
                        self.registerCode = rotated.registerCode
                        self.earnRate = rotated.earnRate
                        self.reload()
                        self.showConfirmation(
                            title: "New register code: \(rotated.registerCode)",
                            message: "Email the printable QR codes to yourself now?",
                            confirmTitle: "Email me the QR"
                        ) { [weak self] in
                            self?.emailQR()
                        }
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func emailQR() {
        let loading = AlertPresenter.showLoading(message: "Sending QR codes...", from: self)
        RewardsService.shared.emailVenueQR(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let email):
                        AlertPresenter.showSuccess("QR codes sent to \(email)", from: self)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    // MARK: - Place page: hours & cover photo

    private func loadHoursSummary() {
        guard let placeId = venuePlaceId, !isVirtual else { return }
        GlobalPlaceService.shared.getGlobalPlace(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let response) = result else { return }
                let place = response.globalPlace
                self.photoCount = place.photos?.count
                self.showStorePhoto(place.coverPhotoUrl ?? place.photos?.first?.url)
                self.applyHoursSummary(place.googleData?.openingHours)
            }
        }
    }

    private func applyHoursSummary(_ hours: [OpeningHour]?) {
        let draft = VenueHoursDraft(hours: hours)
        let openDays = draft.days.filter { !$0.isClosed }.count
        hoursSummary = (hours ?? []).isEmpty
            ? "Add your hours so customers know when to come"
            : "Open \(openDays) day\(openDays == 1 ? "" : "s") a week"
        reload()
    }

    /// Name, category, description, phone, website, address
    private func openDetails() {
        guard let placeId = venuePlaceId else { return }
        navigationController?.pushViewController(VenueDetailsViewController(placeId: placeId), animated: true)
    }

    private func openHours() {
        guard let placeId = venuePlaceId else { return }
        let hoursVC = VenueHoursViewController(venueId: venueId, placeId: placeId)
        // Scanning the hours sign is a Business tool
        hoursVC.scanVenueId = ownerPremium ? venueId : nil
        hoursVC.onSaved = { [weak self] hours in
            self?.applyHoursSummary(hours)
            self?.showSuccess("Hours updated on your place page")
        }
        navigationController?.pushViewController(hoursVC, animated: true)
    }

    /// The place's one photo library, opened in Arrange: order, cover, remove
    private func openPhotoLibrary() {
        guard let placeId = venuePlaceId else { return }
        let gallery = PlaceGalleryViewController(placeId: placeId, placeName: venueName, arranging: true)
        navigationController?.pushViewController(gallery, animated: true)
    }

    /// Same flow as the place page's owner menu: pick which photo leads the page
    private func openCoverPhoto() {
        guard let placeId = venuePlaceId else { return }
        let loading = AlertPresenter.showLoading(message: "Loading photos...", from: self)
        GlobalPlaceService.shared.getGlobalPlace(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let response):
                        let place = response.globalPlace
                        let urls = (place.photos ?? []).map(\.url)
                        guard !urls.isEmpty else {
                            AlertPresenter.showError(
                                title: "No Photos Yet",
                                message: "Add photos to your place first — then pick which one leads the page.",
                                from: self
                            )
                            return
                        }
                        let picker = CoverPhotoPickerViewController(photoUrls: urls, currentCoverUrl: place.coverPhotoUrl)
                        picker.onSelect = { [weak self] url in self?.saveCoverPhoto(url) }
                        self.present(UINavigationController(rootViewController: picker), animated: true)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    private func saveCoverPhoto(_ url: String?) {
        RewardsService.shared.setVenueCoverPhoto(venueId: venueId, url: url) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success: self?.showSuccess("Cover photo updated")
                case .failure(let error): self?.showError(error)
                }
            }
        }
    }

    // MARK: - Register card

    private func showRegisterCard() {
        let qrVC = VenueQRViewController(
            venueName: venueName,
            stickerUrl: "\(ShareLinks.base)/s/\(registerCode)",
            screenTitle: "Register Card QR",
            caption: VenueAdminCopy.registerCardExplanation(earnRate: earnRate, loyaltyActive: ownerPremium || widgetLoyalty),
            kind: .register,
            venueId: venueId
        )
        navigationController?.pushViewController(qrVC, animated: true)
    }

    // MARK: - Plan & more

    private func openPlan() {
        if businessHeaderState == true {
            if let url = URL(string: "https://apps.apple.com/account/subscriptions") {
                UIApplication.shared.open(url)
            }
        } else {
            presentOwnerPaywall()
        }
    }

    private func openOwnerGuide() {
        guard let topic = HelpContentProvider.shared.topic(withId: "store-video-tutorial") else { return }
        navigationController?.pushViewController(HelpTopicViewController(topic: topic), animated: true)
    }

    private func openBrandStorefront() {
        guard let userId = AuthService.shared.getUserId() else { return }
        RewardsService.shared.getStorefront(userId: userId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let editor = StorefrontEditViewController()
                if case .success(let data) = result {
                    editor.initialStorefront = data.storefront
                    editor.initialFindUsAtCircleId = nil
                }
                self.navigationController?.pushViewController(editor, animated: true)
            }
        }
    }

    private func openManagers() {
        let managersVC = VenueManagersViewController(venueId: venueId, venueName: venueName)
        managersVC.onManagersChanged = { [weak self] count in
            self?.managerCount = count
            self?.reload()
        }
        navigationController?.pushViewController(managersVC, animated: true)
    }
}



// MARK: - UITableViewDataSource / Delegate

extension VenueManageViewController: UITableViewDataSource, UITableViewDelegate {

    private func row(at indexPath: IndexPath) -> Row? {
        guard layout.indices.contains(indexPath.section) else { return nil }
        let rows = layout[indexPath.section].rows
        return rows.indices.contains(indexPath.row) ? rows[indexPath.row] : nil
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func numberOfSections(in tableView: UITableView) -> Int {
        layout.count
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        layout[section].rows.count
    }

    /// Uppercase title plus an ⓘ that explains the group in plain words —
    /// store owners shouldn't have to guess what anything is for.
    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        let info = VenueManageCopy.header(layout[section].section, isVirtual: isVirtual)

        let header = UIView()

        let label = UILabel()
        label.text = info.title.uppercased()
        label.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        label.textColor = .secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        // Rich: the group's glyph in its color before the name
        if chrome.isRich {
            let (symbol, tint) = sectionSymbol(layout[section].section)
            let text = NSMutableAttributedString()
            if let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)) {
                text.append(NSAttributedString(attachment: NSTextAttachment(image: image.withTintColor(tint, renderingMode: .alwaysOriginal))))
                text.append(NSAttributedString(string: "  "))
            }
            text.append(NSAttributedString(string: info.title.uppercased(), attributes: [
                .font: UIFont.systemFont(ofSize: 13, weight: .bold),
                .foregroundColor: Constants.Colors.secondaryLabel,
                .kern: 0.8
            ]))
            label.attributedText = text
        }

        let infoButton = UIButton(type: .detailDisclosure)
        infoButton.tintColor = Constants.Colors.primary
        infoButton.tag = section
        infoButton.addTarget(self, action: #selector(sectionInfoTapped(_:)), for: .touchUpInside)
        infoButton.accessibilityLabel = "About \(info.title)"
        infoButton.translatesAutoresizingMaskIntoConstraints = false

        header.addSubview(label)
        header.addSubview(infoButton)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 16),
            label.bottomAnchor.constraint(equalTo: header.bottomAnchor, constant: -6),
            label.topAnchor.constraint(greaterThanOrEqualTo: header.topAnchor, constant: 6),

            infoButton.centerYAnchor.constraint(equalTo: label.centerYAnchor),
            infoButton.leadingAnchor.constraint(equalTo: label.trailingAnchor, constant: 2),
            infoButton.trailingAnchor.constraint(lessThanOrEqualTo: header.trailingAnchor, constant: -16)
        ])
        return header
    }

    @objc private func sectionInfoTapped(_ sender: UIButton) {
        guard layout.indices.contains(sender.tag) else { return }
        let info = VenueManageCopy.header(layout[sender.tag].section, isVirtual: isVirtual)
        AlertPresenter.showInfo(title: info.title, message: info.explanation, from: self)
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        VenueManageCopy.footer(layout[section].section, isVirtual: isVirtual)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        guard let row = row(at: indexPath) else { return UITableViewCell() }

        if row == .statTiles {
            let cell = tableView.dequeueReusableCell(withIdentifier: StatGridCell.reuseId, for: indexPath) as! StatGridCell
            if let stats = stats {
                cell.configure(tiles: VenueManageCopy.statTiles(stats))
            }
            cell.selectionStyle = .none
            VenueRichRows.card(cell)
            return cell
        }

        let cell = tableView.dequeueReusableCell(withIdentifier: "ManageCell", for: indexPath)
        var config = cell.defaultContentConfiguration()
        config.imageProperties.tintColor = Constants.Colors.primary
        cell.accessoryType = .disclosureIndicator
        let symbol = describe(row, into: &config)
        // Rich: every tool gets its colored tile (paused and expired go grey)
        VenueRichRows.style(cell, &config, symbol: symbol, tint: tint(for: row))

        // Business-tier tools show a lock for free owners (loyalty setup opens
        // during a store widget's free 90 days)
        if VenueManageLayout.isLocked(row, premium: ownerPremium, widgetLoyalty: widgetLoyalty) {
            let lock = UIImageView(image: UIImage(systemName: "lock.fill"))
            lock.tintColor = .systemGray2
            cell.accessoryView = lock
        } else {
            cell.accessoryView = nil
        }

        config.secondaryTextProperties.color = .secondaryLabel
        config.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
        cell.contentConfiguration = config
        return cell
    }

    /// Title, detail and symbol for one row; returns the symbol
    @discardableResult
    private func describe(_ row: Row, into config: inout UIListContentConfiguration) -> String? {
        var symbolName: String?
        func set(_ text: String, _ detail: String?, _ symbol: String) {
            config.text = text
            config.secondaryText = detail
            config.image = UIImage(systemName: symbol)
            symbolName = symbol
        }
        func addRow(_ text: String) {
            set(text, nil, "plus.circle.fill")
            config.textProperties.color = Constants.Colors.primary
        }

        switch row {
        case .statTiles:
            break
        case .fullStats:
            set("Stats", "Monthly trends for saves, visits and redemptions", "chart.bar.fill")
        case .insights:
            set("Insights", "New vs. returning customers, busiest hours, your FavCircles score, reviews to answer", "chart.xyaxis.line")
        case .savers:
            set("Who saved your place", VenueManageCopy.saversLine(stats?.saves), "bookmark.fill")
        case .followers:
            set("Followers", VenueManageCopy.followersLine(stats?.followers), "person.2.fill")
        case .activity:
            set("Purchases & redemptions", VenueManageCopy.activityLine(visits: stats?.visits, redemptions: stats?.redemptions), "list.bullet.rectangle")

        case .viewPage:
            set("View your place page", "Exactly what customers see", "eye")
        case .details:
            set("Store details", "Name, category, description, phone, website and address", "pencil.and.list.clipboard")
        case .hours:
            set("Opening hours", hoursSummary ?? "Set the hours shown on your page", "clock")
        case .photos:
            set("Photos", VenueManageCopy.photosLine(photoCount), "photo.on.rectangle.angled")
        case .storefrontButtons:
            let count = storefront?.actions?.buttons.count ?? 0
            set("Buttons",
                count > 0 ? "\(count) button\(count == 1 ? "" : "s") on your page" : "Menu, Reserve, Order, Catering, Book \u{2014} links customers tap",
                "hand.tap")
        case .fullMenu:
            let label = storefront?.offeringsLabel ?? "Menu"
            let menu = storefront?.menu
            if let menu, !menu.isEmpty {
                set("Full \(label.lowercased())",
                    "\(menu.itemCount) item\(menu.itemCount == 1 ? "" : "s") in \(menu.sections.count) section\(menu.sections.count == 1 ? "" : "s") \u{00B7} customers can search it",
                    "list.bullet.rectangle.portrait")
            } else {
                // No menu yet: the row IS the scan button's name (Wes, 2026-10-21)
                set("Import your \(label.lowercased())", "From a photo, a PDF or your website: every item goes on your page", "square.and.arrow.down")
            }
        case .orders:
            if storefront?.ordering?.enabled == true {
                let waiting = newOrders
                set(waiting > 0 ? "\(waiting) new order\(waiting == 1 ? "" : "s")" : "Orders",
                    waiting > 0 ? "Waiting for you to accept" : "New orders to accept, and what\u{2019}s ready for pickup", "bag")
            } else {
                set("Orders", "Let customers order ahead from your menu and pay at pickup", "bag")
            }
        case .onlineOrdering:
            let o = storefront?.ordering
            set("Online ordering", o?.enabled == true ? "On \u{00B7} usually ready in \(o?.leadMinutes ?? 15) min" : "Off \u{00B7} let customers order ahead and pay at pickup", "switch.2")
        case .payments:
            let online = storefront?.ordering?.payment?.isOnline == true
            let via = (storefront?.ordering?.payment?.provider ?? "square").capitalized
            set("Payments", online ? "Customers pay online through \(via)" : "Connect Square, Stripe or Clover so customers pay when they order", "creditcard")
        case .orderPage:
            let url = storefront?.orderingPage?.url.replacingOccurrences(of: "https://", with: "")
            set("Your website", url ?? "Your store's page on the web \u{2014} photos, hours, what's on, menu, waitlist", "globe")
        case .tapList:
            set("Tap list", "What's on tap now \u{2014} shown on your place page and in Brew Journal", "mug")
        case .menu:
            let label = storefront?.offeringsLabel ?? "Menu"
            let o = storefront?.offerings
            var parts: [String] = []
            if let featured = o?.featured.count, featured > 0 { parts.append("\(featured) featured") }
            if let pages = o?.files.count, pages > 0 { parts.append("\(pages) photo\(pages == 1 ? "" : "s")") }
            if !(o?.link ?? "").isEmpty { parts.append("link") }
            set("Featured items",
                parts.isEmpty ? "A few items with a picture and a price, plus photos of your printed \(label.lowercased())" : parts.joined(separator: " · "),
                "menucard")
        case .gallery:
            let count = storefront?.gallery.count ?? 0
            set("Your photos",
                count > 0 ? "\(count) photo\(count == 1 ? "" : "s") — yours, not Google's" : "Food, the room, the team. Yours, not Google's.",
                "photo.on.rectangle.angled")

        case .earnRate:
            set("Points per purchase", "\(earnRate) points each time a customer scans", "dollarsign.circle")
        case .savePoints:
            set("Points for saving your store", savePoints > 0 ? "\(savePoints) points when a customer saves your store after a register scan" : "Off", "bookmark")
        case .automations:
            set("Bring them back", StoreAutomationsCopy.summary(automations), "bell.and.waves.left.and.right")
        case .referrals:
            set("Bring a friend", StoreReferralCopy.summary(referrals), "person.badge.plus")
        case .coupons:
            set(StoreCouponCopy.rowTitle, StoreCouponCopy.rowSubtitle, "ticket")
        case .waitlist:
            set(waitlist.enabled && waitlistWaiting > 0 ? "Waitlist (\(waitlistWaiting))" : "Waitlist",
                WaitlistCopy.rowSummary(enabled: waitlist.enabled, waiting: waitlistWaiting), "person.3.sequence")
        case .deliveryOrders:
            let waiting = pendingReceipts > 0 ? " \u{00B7} \(pendingReceipts) waiting" : ""
            set(pendingReceipts > 0 ? "Delivery receipts to approve (\(pendingReceipts))" : "Delivery orders earn points",
                deliveryMode == .off ? "Off: let DoorDash and Uber Eats customers send their receipt" : deliveryMode.title + waiting,
                "bag.badge.plus")
        case .offer(let index):
            let offer = offers[index]
            let isActive = offer.active != false
            set(offer.title, "\(offer.pointsCost) points\(isActive ? "" : " · paused")", isActive ? "gift" : "gift.fill")
            config.textProperties.color = isActive ? .label : .secondaryLabel
            config.imageProperties.tintColor = isActive ? Constants.Colors.primary : .systemGray3
        case .addOffer:
            addRow("Add an offer")
        case .showRegisterCard:
            set("Register card QR", "Code \(registerCode) · show or share it", "qrcode")
        case .replaceRegisterCard:
            set("Make a new register card", "Turns the printed card off right away", "arrow.triangle.2.circlepath")
        case .loyaltyCodes:
            set("Loyalty codes", "Single-use codes for orders and event handouts", "ticket")
        case .rewardsUsed:
            set("Rewards used", "Who redeemed what, and whether staff gave it", "checkmark.seal")
        case .customers:
            set("Customers", "Who earns here, and taking someone off your rewards", "person.text.rectangle")
        case .feedback:
            set("Private feedback", "Stars and notes customers sent only to you", "envelope.badge")

        case .announcement(let index):
            let announcement = announcements[index]
            let expired = announcement.isExpired
            var detail = announcement.message
            if let expiry = announcement.expiryDate {
                let formatter = DateFormatter()
                formatter.dateStyle = .medium
                formatter.timeStyle = .none
                detail += expired
                    ? " · expired \(formatter.string(from: expiry))"
                    : " · until \(formatter.string(from: expiry))"
            }
            if let reach = announcement.alerted { detail += " · sent to \(reach.sent)" }
            set(announcement.title, detail, expired ? "megaphone" : "megaphone.fill")
            config.textProperties.color = expired ? .secondaryLabel : .label
            config.imageProperties.tintColor = expired ? .systemGray3 : .systemOrange
        case .addAnnouncement:
            addRow("Post an announcement")

        case .showWindowSticker:
            set("Window sticker QR", "Show or share the scan-to-save code", "qrcode.viewfinder")
        case .clipWelcome:
            set("App Clip screens", "What customers see after they scan: welcome, rows, points, photo", "appclip")
        case .nfcStickers:
            set("NFC stickers", "Tap-to-open stickers for tables and coasters", "wave.3.right")
        case .emailStickers:
            set("Email me printable QR codes", contactEmail.map { "Sent to \($0)" } ?? "Window sticker and register card", "envelope")

        case .contactName:
            set("Contact name", contactName?.isEmpty == false ? contactName : "Add your name", "person.crop.circle")
        case .contactEmail:
            set("Contact email", contactEmail?.isEmpty == false ? contactEmail : "Add an email", "envelope.badge")
        case .managers:
            set("Managers", VenueManageCopy.managersLine(managerCount), "person.2.badge.gearshape")
        case .plan:
            let line = VenueManageCopy.planLine(premium: businessHeaderState)
            set(line.title, line.detail, businessHeaderState == true ? "checkmark.seal.fill" : "sparkles")
            if businessHeaderState == true { config.imageProperties.tintColor = .systemGreen }

        case .ownerTour:
            let total = StoreOwnerChapter.allCases.count
            set("Owner tour", StoreOwnerTourCopy.rowDetail(done: ownerTourProgress?.doneCount ?? 0, total: total), "list.bullet.rectangle.portrait")
        case .aiSetup:
            set(StoreAISetupCopy.rowTitle, StoreAISetupCopy.rowDetail, "bubble.left.and.text.bubble.right")
        case .ownerGuide:
            set("Store owner guide", "A 4-minute video tour of everything here", "play.rectangle")
        case .brandStorefront:
            set("Brand storefront", "How your brand appears on your profile", "storefront")
        case .storeWidget:
            set("Your store widget", "Your app inside FavCircles: customers pin it to their Home Screen", "app.badge")
        case .addBusiness:
            set("Add another location", "Claim another store you run", "plus.square.on.square")
        }
        return symbolName
    }

    /// Each tool's tile color: money green, people pink, codes indigo...
    /// Paused offers and expired announcements go grey.
    private func tint(for row: Row) -> UIColor {
        typealias T = RichStyle.Tint
        switch row {
        case .statTiles, .fullStats: return T.blue
        case .insights: return T.purple
        case .savers: return T.pink
        case .followers: return T.teal
        case .activity: return T.indigo
        case .viewPage: return T.blue
        case .details: return T.teal
        case .hours: return T.orange
        case .photos, .gallery: return T.pink
        case .storefrontButtons: return T.purple
        case .fullMenu, .menu: return T.orange
        case .tapList: return T.yellow
        case .orders: return newOrders > 0 ? T.red : T.green
        case .onlineOrdering: return T.green
        case .payments: return T.green
        case .waitlist: return T.mint
        case .orderPage: return T.indigo
        case .earnRate, .savePoints: return T.yellow
        case .deliveryOrders: return T.orange
        case .automations: return T.purple
        case .referrals: return T.pink
        case .coupons: return T.orange
        case .offer(let index):
            return offers.indices.contains(index) && offers[index].active != false ? T.pink : T.gray
        case .addOffer, .addAnnouncement: return T.blue
        case .showRegisterCard, .showWindowSticker: return T.indigo
        case .replaceRegisterCard: return T.red
        case .loyaltyCodes: return T.purple
        case .rewardsUsed: return T.green
        case .customers: return T.teal
        case .feedback: return T.orange
        case .announcement(let index):
            return announcements.indices.contains(index) && !announcements[index].isExpired ? T.orange : T.gray
        case .clipWelcome: return T.blue
        case .nfcStickers: return T.mint
        case .emailStickers: return T.teal
        case .contactName, .contactEmail: return T.blue
        case .managers: return T.purple
        case .plan: return businessHeaderState == true ? T.green : T.yellow
        case .ownerTour: return T.orange
        case .aiSetup: return T.purple
        case .ownerGuide: return T.red
        case .brandStorefront: return T.indigo
        case .storeWidget: return T.blue
        case .addBusiness: return T.teal
        }
    }

    /// Each group's glyph and color in its header
    private func sectionSymbol(_ section: VenueManageLayout.Section) -> (String, UIColor) {
        typealias T = RichStyle.Tint
        switch section {
        case .ordersNow: return ("bolt.fill", T.red)
        case .glance: return ("chart.bar.fill", T.blue)
        case .placePage: return ("storefront.fill", T.teal)
        case .menuOrdering: return ("menucard.fill", T.orange)
        case .loyalty: return ("gift.fill", T.pink)
        case .customers: return ("person.2.fill", T.purple)
        case .announcements: return ("megaphone.fill", T.orange)
        case .codes: return ("qrcode", T.indigo)
        case .team: return ("person.crop.circle.fill", T.blue)
        case .more: return ("questionmark.circle.fill", T.gray)
        }
    }

    func tableView(_ tableView: UITableView, shouldHighlightRowAt indexPath: IndexPath) -> Bool {
        row(at: indexPath) != .statTiles
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard let row = row(at: indexPath) else { return }

        // Free owners get the paywall for any Business tool (loyalty setup
        // opens during a store widget's free 90 days)
        if VenueManageLayout.isLocked(row, premium: ownerPremium, widgetLoyalty: widgetLoyalty) {
            presentOwnerPaywall()
            return
        }

        switch row {
        case .statTiles:
            break
        case .fullStats:
            navigationController?.pushViewController(VenueDashboardViewController(venueId: venueId, venueName: venueName), animated: true)
        case .insights:
            navigationController?.pushViewController(VenueInsightsViewController(venueId: venueId, venueName: venueName, placeId: venuePlaceId), animated: true)
        case .savers:
            navigationController?.pushViewController(VenueAudienceViewController(venueId: venueId, mode: .savers), animated: true)
        case .followers:
            navigationController?.pushViewController(VenueAudienceViewController(venueId: venueId, mode: .followers), animated: true)
        case .activity:
            navigationController?.pushViewController(VenueActivityViewController(venueId: venueId), animated: true)

        case .viewPage:
            viewPublicPageTapped()
        case .details:
            openDetails()
        case .hours:
            openHours()
        case .photos:
            openPhotoLibrary()
        case .storefrontButtons, .menu, .fullMenu, .orders, .onlineOrdering, .orderPage, .gallery:
            openStorefrontRow(row)
        case .tapList:
            navigationController?.pushViewController(VenueTapListViewController(venueId: venueId, venueName: venueName), animated: true)
        case .payments:
            let vc = VenuePaymentsViewController(venueId: venueId, venueName: venueName)
            vc.onChanged = { [weak self] in
                guard let self else { return }
                RewardsService.shared.fetchStorefront(venueId: self.venueId) { result in
                    DispatchQueue.main.async {
                        if case .success(let fresh) = result { self.storefront = fresh }
                        self.reload()
                    }
                }
            }
            navigationController?.pushViewController(vc, animated: true)

        case .earnRate:
            editEarnRate()
        case .savePoints:
            editBonusPoints(field: "savePoints", title: "Points for saving your store",
                            message: "Points a customer gets the first time they save your store after scanning your register QR code. 0 turns it off.", current: savePoints)
        case .offer(let index):
            manageOffer(offers[index])
        case .addOffer:
            addOffer()
        case .showRegisterCard:
            showRegisterCard()
        case .replaceRegisterCard:
            rotateRegisterCode()
        case .loyaltyCodes:
            navigationController?.pushViewController(VenueCodesViewController(venueId: venueId, venueName: venueName), animated: true)
        case .rewardsUsed:
            navigationController?.pushViewController(VenueRewardTicketsViewController(venueId: venueId), animated: true)
        case .coupons:
            navigationController?.pushViewController(VenueCouponsViewController(venueId: venueId, venueName: venueName), animated: true)
        case .referrals:
            let vc = VenueReferralsViewController(venueId: venueId, settings: referrals)
            vc.onChanged = { [weak self] settings in
                guard let self, settings != self.referrals else { return }
                self.referrals = settings
                self.reload()
            }
            navigationController?.pushViewController(vc, animated: true)
        case .waitlist:
            let vc = VenueWaitlistViewController(venueId: venueId, settings: waitlist)
            vc.onChanged = { [weak self] settings, waiting in
                guard let self, settings != self.waitlist || waiting != self.waitlistWaiting else { return }
                self.waitlist = settings
                self.waitlistWaiting = waiting
                self.reload()
            }
            navigationController?.pushViewController(vc, animated: true)
        case .automations:
            let vc = VenueAutomationsViewController(venueId: venueId, settings: automations)
            vc.onChanged = { [weak self] settings in
                guard let self, settings != self.automations else { return }
                self.automations = settings
                self.tableView.reloadData()
            }
            navigationController?.pushViewController(vc, animated: true)
        case .deliveryOrders:
            let vc = VenueReceiptsViewController(venueId: venueId, mode: deliveryMode)
            vc.onChanged = { [weak self] mode, waiting in
                guard let self, mode != self.deliveryMode || waiting != self.pendingReceipts else { return }
                self.deliveryMode = mode
                self.pendingReceipts = waiting
                self.reload()
            }
            navigationController?.pushViewController(vc, animated: true)
        case .customers:
            navigationController?.pushViewController(VenueCustomersViewController(venueId: venueId, venueName: venueName), animated: true)
        case .feedback:
            navigationController?.pushViewController(VenueFeedbackViewController(venueId: venueId), animated: true)

        case .announcement(let index):
            manageAnnouncement(announcements[index])
        case .addAnnouncement:
            addAnnouncement()

        case .showWindowSticker:
            showWindowQR()
        case .clipWelcome:
            navigationController?.pushViewController(VenueClipWelcomeViewController(venueId: venueId), animated: true)
        case .nfcStickers:
            navigationController?.pushViewController(VenueNFCStickersViewController(venueId: venueId, venueName: venueName), animated: true)
        case .emailStickers:
            emailQR()

        case .contactName:
            editContactName()
        case .contactEmail:
            editContactEmail()
        case .managers:
            openManagers()
        case .plan:
            openPlan()

        case .ownerTour:
            openOwnerTour()
        case .aiSetup:
            StoreAISetupViewController.present(venue: adminVenue,
                                               goals: StoreOwnerGoal.parse(ownerTourProgress?.goals ?? adminVenue.ownerGoals), from: self)
        case .ownerGuide:
            openOwnerGuide()
        case .brandStorefront:
            openBrandStorefront()
        case .storeWidget:
            navigationController?.pushViewController(StoreWidgetEditViewController(venueId: venueId, venueName: venueName), animated: true)
        case .addBusiness:
            navigationController?.pushViewController(ClaimBusinessViewController(), animated: true)
        }
    }
}

// MARK: - Store setup walkthrough (a store setup QR, 2026-11-11)

extension VenueManageViewController: ScanGuideHost {
    func runScanGuideIfSent() { runStoreManageGuideIfSent() }

    /// After a store setup QR made the store theirs: the page, points, a
    /// first reward, the QR to put up. Each bubble scrolls its row into view.
    func runStoreManageGuideIfSent() {
        guard OnboardingManager.shared.takeGuide(.storeManage) else { return }
        let copy = ScreenGuideCopy.stops(.storeManage, placeName: venueName)
        let indexPath = { [weak self] (wanted: Row) -> IndexPath? in
            guard let self else { return nil }
            for (section, entry) in self.layout.enumerated() {
                if let row = entry.rows.firstIndex(of: wanted) { return IndexPath(row: row, section: section) }
            }
            return nil
        }
        let reveal = { [weak self] (wanted: Row) in
            guard let self, let path = indexPath(wanted) else { return }
            self.tableView.scrollToRow(at: path, at: .middle, animated: false)
        }
        let cell = { [weak self] (wanted: Row) -> UIView? in
            guard let self, let path = indexPath(wanted) else { return nil }
            return self.tableView.cellForRow(at: path)
        }
        let top = { [weak self] in
            guard let self else { return }
            self.tableView.setContentOffset(CGPoint(x: 0, y: -self.tableView.adjustedContentInset.top), animated: false)
        }
        ScreenGuide.run([
            ScreenGuide.Stop(copy: copy[0], target: { nil }, prepare: top),
            ScreenGuide.Stop(copy: copy[1], target: { cell(.earnRate) }, prepare: { reveal(.earnRate) }),
            ScreenGuide.Stop(copy: copy[2], target: { cell(.addOffer) }, prepare: { reveal(.addOffer) }),
            ScreenGuide.Stop(copy: copy[3], target: { cell(.showRegisterCard) }, prepare: { reveal(.showRegisterCard) })
        ], finish: ScreenGuideCopy.finish(.storeManage), in: self, onBack: {})
    }
}

// MARK: - The owner tour (2026-12-12)

extension VenueManageViewController {

    /// The tour's progress for this store: its row leads until it's done
    func loadOwnerTourProgress() {
        guard StoreOwnerTourPreference.isOn else { return }
        // Only stores whose tour was started (from a setup code, or the row
        // in Help & more) show it leading the screen
        guard let local = StoreOwnerTourStore.local(venueId: venueId) else {
            ownerTourProgress = nil
            return
        }
        ownerTourProgress = local
        StoreOwnerTourStore.load(venueId: venueId, storeName: venueName) { [weak self] progress in
            guard let self else { return }
            self.ownerTourProgress = progress
            self.reload()
        }
    }

    /// Back from the outline (or a chapter): the row's progress and place
    private func refreshOwnerTourRow() {
        guard StoreOwnerTourPreference.isOn, let local = StoreOwnerTourStore.local(venueId: venueId),
              local != ownerTourProgress else { return }
        ownerTourProgress = local
        reload()
    }

    private func openOwnerTour() {
        StoreOwnerTour.shared.openOutline(venue: adminVenue, from: self)
    }

    /// One chapter of the owner tour over this screen: each bubble scrolls its
    /// row into view and points at it. The last bubble's button (finished),
    /// "Outline" on any bubble, or a bubble that can't show (not
    /// finished) all call `then`, which takes them back to the outline.
    func runOwnerTourChapter(_ chapter: StoreOwnerChapter, hasWebsite: Bool,
                             onNextStep: @escaping () -> Void, then: @escaping (_ finished: Bool) -> Void) {
        OnboardingManager.shared.endScanGuide()
        let shown = layout.flatMap(\.rows)
        let stops = StoreOwnerTourCopy.stops(chapter, storeName: venueName, rowsShown: shown)
        let indexPath = { [weak self] (wanted: Row) -> IndexPath? in
            guard let self else { return nil }
            for (section, entry) in self.layout.enumerated() {
                if let row = entry.rows.firstIndex(of: wanted) { return IndexPath(row: row, section: section) }
            }
            return nil
        }
        let top = { [weak self] in
            guard let self else { return }
            self.tableView.setContentOffset(CGPoint(x: 0, y: -self.tableView.adjustedContentInset.top), animated: false)
        }
        let guideStops = stops.map { stop -> ScreenGuide.Stop in
            let copy = ScreenGuideCopy.Stop(title: stop.title, message: stop.message)
            guard let row = stop.row else { return ScreenGuide.Stop(copy: copy, target: { nil }, prepare: top) }
            return ScreenGuide.Stop(copy: copy, target: { [weak self] in
                guard let self, let path = indexPath(row) else { return nil }
                return self.tableView.cellForRow(at: path)
            }, prepare: { [weak self] in
                guard let self, let path = indexPath(row) else { return }
                self.tableView.scrollToRow(at: path, at: .middle, animated: false)
            })
        }
        var ended = false
        let end = { (finished: Bool) in
            guard !ended else { return }
            ended = true
            then(finished)
        }
        ScreenGuide.run(guideStops, finish: StoreOwnerTourCopy.finish(chapter, hasWebsite: hasWebsite, businessOn: ownerPremium), in: self,
                        skipTitle: "Outline",
                        onNext: {
                            guard !ended else { return }
                            ended = true
                            onNextStep()
                        },
                        onBack: { end(true) }, onSkip: { end(false) }, onAbandon: { end(false) })
    }
}
