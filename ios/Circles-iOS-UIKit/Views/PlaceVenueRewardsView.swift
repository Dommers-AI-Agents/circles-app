import UIKit

protocol PlaceVenueRewardsViewDelegate: AnyObject {
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapRedeem offer: RewardOffer, venue: PlaceVenue)
    func placeVenueViewDidTapClaim(_ view: PlaceVenueRewardsView)
    func placeVenueViewDidTapManage(_ view: PlaceVenueRewardsView, venue: PlaceVenue)
    func placeVenueViewDidTapUpgrade(_ view: PlaceVenueRewardsView)
    func placeVenueViewDidTapStats(_ view: PlaceVenueRewardsView, venue: PlaceVenue)
    /// A customer tapped the rewards part of the card: this store's rewards page
    func placeVenueViewDidTapRewards(_ view: PlaceVenueRewardsView)
    /// A customer tapped "Add to Apple Wallet": this store's card (2026-11-01)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapAddToWallet venue: PlaceVenue)
    /// "Ordered for delivery? Send your receipt" (2026-11-06)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapSendReceipt venue: PlaceVenue, mode: String?)
    /// Owner bar: the store's Orders screen
    func placeVenueViewDidTapOrders(_ view: PlaceVenueRewardsView, venue: PlaceVenue)
    /// Owner bar: flip between the owner's view and the customer's
    func placeVenueViewDidToggleCustomerView(_ view: PlaceVenueRewardsView)
    // Storefront: the owner's buttons, menu, featured items and photos
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapStorefrontLink url: String, title: String)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapStorefrontPhotos urls: [String], startingAt index: Int)
    /// The store's full menu (sections of items)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapFullMenu menu: StorefrontMenu, label: String,
                        ordering: StoreOrdering?, venue: PlaceVenue)
    /// "Join the line" / "You're #3 in line": the store's waitlist (2026-11-09)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapWaitlist waitlist: StoreWaitlist, entry: WaitlistEntry?, venue: PlaceVenue)
    /// "Invite a friend · you both get points": the store's referral link (2026-11-09)
    func placeVenueView(_ view: PlaceVenueRewardsView, didTapInviteFriend referral: StoreReferral, venue: PlaceVenue)
}

/// The rewards section of a place page: the venue's announcements and offers,
/// plus an ownership footer (claim / pending / manage). Collapses to zero
/// height when the place has no enrolled venue.
class PlaceVenueRewardsView: UIView {

    weak var delegate: PlaceVenueRewardsViewDelegate?

    /// Owner previewing their own page as a customer sees it — suppresses all
    /// owner chrome for this render. Caller re-configures after toggling.
    var viewAsCustomer = false

    private var data: PlaceVenueData?

    private let containerStack: UIStackView = {
        let stack = UIStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.spacing = 10
        stack.isLayoutMarginsRelativeArrangement = true
        stack.layoutMargins = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        return stack
    }()

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = Constants.Colors.secondaryBackground
        layer.cornerRadius = 12
        clipsToBounds = true
        isHidden = true

        addSubview(containerStack)
        // Bottom is breakable so an external height==0 (collapsed) constraint
        // wins without conflicts while the section is empty
        let bottomConstraint = containerStack.bottomAnchor.constraint(equalTo: bottomAnchor)
        bottomConstraint.priority = UILayoutPriority(999)
        NSLayoutConstraint.activate([
            containerStack.topAnchor.constraint(equalTo: topAnchor),
            containerStack.leadingAnchor.constraint(equalTo: leadingAnchor),
            containerStack.trailingAnchor.constraint(equalTo: trailingAnchor),
            bottomConstraint
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Configuration

    func configure(with data: PlaceVenueData?) {
        self.data = data
        containerStack.arrangedSubviews.forEach { $0.removeFromSuperview() }

        guard let data = data else {
            isHidden = true
            return
        }

        guard let venue = data.venue else {
            // No rewards venue — but a business can still be claimed by its
            // owner, so show a slim "Is this your store?" card when relevant
            if let footer = makeClaimOnlyFooter(data.claim) {
                isHidden = false
                containerStack.addArrangedSubview(footer)
            } else {
                isHidden = true
            }
            return
        }
        isHidden = false

        // The owner's own store is visually unmistakable: primary border,
        // "Your Store" header, and a prominent Manage CTA up top
        let isOwner = data.isOwner == true && !viewAsCustomer
        layer.borderWidth = isOwner ? 1.5 : 0
        layer.borderColor = isOwner ? Constants.Colors.primary.withAlphaComponent(0.35).cgColor : nil

        // Rewards exist only once the store is claimed and its owner is on
        // Business. An enrolled store without that (no owner yet, lapsed) is
        // not a rewards program: no "Rewards at" header, no earn line. With
        // nothing of the owner's to show either, the card is the same slim
        // "Is this your store?" an unenrolled place gets.
        let rewardsLive = data.rewardsLive != false
        let storefront = data.storefront
        // The store's buttons (Reserve, Order…) live in the place page's
        // action row now (PlaceActionPlanner, 2026-11-06), not on this card
        let hasStorefrontContent = !(storefront?.menu?.isEmpty ?? true)
            || !(storefront?.offerings?.isEmpty ?? true)
            || !(storefront?.gallery.isEmpty ?? true)
        if !isOwner, data.isOwner != true, !rewardsLive, !hasStorefrontContent {
            if let footer = makeClaimOnlyFooter(data.claim) {
                containerStack.addArrangedSubview(footer)
            } else {
                isHidden = true
            }
            return
        }

        // Customers see their points at this store right in the header
        let balanceHere = (!isOwner && rewardsLive) ? data.venueBalance : nil
        let header = RewardsAvailability.storeCardHeader(venueName: venue.venueName, isOwner: isOwner, rewardsLive: rewardsLive)
        // The store's own terms (Wes, 2026-10-29): how far this balance is from the next reward
        let nextRewardLine: String? = (!isOwner && rewardsLive)
            ? RewardsAvailability(data).details.flatMap(RewardsAvailability.nextReward).map(RewardsAvailability.nextRewardLine)
            : nil
        // A customer's rewards rows (header, posts, offers) open this store's
        // rewards page (Wes, 2026-10-30); Redeem and the other buttons keep
        // their own taps.
        let opensRewards = !isOwner && rewardsLive
        let headerRow = makeHeader(venue, header: header, isOwner: isOwner, balanceHere: balanceHere,
                                   nextRewardLine: nextRewardLine, showsChevron: opensRewards)
        if opensRewards { attachRewardsTap(to: headerRow) }
        containerStack.addArrangedSubview(headerRow)
        // A reward they redeemed and haven't been handed yet shows at the
        // top of the page (PlaceOrderBannerView), not down here
        // The owner's one strip: what needs them, how the store is doing,
        // and the way into Manage Store (the same screen the profile's store
        // icon opens). Editing happens there, not on the page (2026-10-23).
        if isOwner {
            containerStack.addArrangedSubview(makeOwnerBar(data, venue: venue))
        } else if data.isOwner == true && viewAsCustomer {
            containerStack.addArrangedSubview(makeCustomerPreviewBar())
        }

        // Server filters expired announcements; re-filter as a stale-cache defense
        let announcements = (data.announcements ?? []).filter { !$0.isExpired }
        announcements.forEach { announcement in
            let row = makeAnnouncementRow(announcement)
            if isOwner { attachManageTap(to: row, venue: venue) } else if opensRewards { attachRewardsTap(to: row) }
            containerStack.addArrangedSubview(row)
        }

        let offers = data.offers ?? []
        if !offers.isEmpty && !announcements.isEmpty {
            containerStack.addArrangedSubview(makeSeparator())
        }
        offers.forEach { offer in
            // Per-store loyalty: offers here are paid with points earned
            // HERE (venueBalance); the account total is display only.
            let row = makeOfferRow(offer, venue: venue, balance: data.venueBalance ?? data.balance ?? 0, isOwner: isOwner)
            if opensRewards { attachRewardsTap(to: row) }
            containerStack.addArrangedSubview(row)
        }

        // The customer's card for this store in Apple Wallet: points on the
        // lock screen near the store, updated after every scan
        // A delivery order earns too, when the store takes receipts
        if opensRewards && data.takesDeliveryReceipts {
            let b = UIButton.smallActionButton(title: ReceiptCopy.entryTitle, style: .secondary)
            b.setImage(UIImage(systemName: "bag.badge.plus"), for: .normal)
            b.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.titleLabel?.minimumScaleFactor = 0.8
            b.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueView(self, didTapSendReceipt: venue, mode: data.deliveryReceipts)
            }, for: .touchUpInside)
            containerStack.addArrangedSubview(b)
        }
        if opensRewards && WalletCardPresenter.isAvailable {
            containerStack.addArrangedSubview(WalletCardPresenter.makeButton { [weak self] in
                guard let self else { return }
                self.delegate?.placeVenueView(self, didTapAddToWallet: venue)
            })
        }
        // Bring a friend (2026-11-09): the store pays both when the friend's first purchase is scanned
        if let referral = data.referral, referral.enabled, referral.inviteUrl != nil, data.isOwner != true || viewAsCustomer {
            let invite = UIButton.secondaryButton(title: StoreReferralCopy.inviteButton(referral))
            invite.setImage(UIImage(systemName: "person.badge.plus"), for: .normal)
            invite.imageEdgeInsets = UIEdgeInsets(top: 0, left: -6, bottom: 0, right: 6)
            invite.titleLabel?.adjustsFontSizeToFitWidth = true
            invite.titleLabel?.minimumScaleFactor = 0.8
            invite.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueView(self, didTapInviteFriend: referral, venue: venue)
            }, for: .touchUpInside)
            containerStack.addArrangedSubview(invite)
        }

        if let storefront = data.storefront {
            let hasLoyaltyRows = !announcements.isEmpty || !offers.isEmpty
            let fullMenu = storefront.menu.flatMap { $0.isEmpty ? nil : $0 }
            if hasLoyaltyRows, fullMenu != nil || !(storefront.offerings?.isEmpty ?? true) {
                containerStack.addArrangedSubview(makeSeparator())
            }
            if let fullMenu {
                containerStack.addArrangedSubview(makeFullMenuButton(fullMenu, label: storefront.offeringsLabel,
                                                                     ordering: storefront.ordering, venue: venue))
            }
            if let waitlist = storefront.waitlist, waitlist.enabled, data.isOwner != true || viewAsCustomer {
                containerStack.addArrangedSubview(makeWaitlistButton(waitlist, entry: data.myWaitlist,
                                                                     canJoin: data.waitlistCanJoin != false, venue: venue))
            }
            if let offerings = storefront.offerings, !offerings.isEmpty {
                if !offerings.featured.isEmpty {
                    containerStack.addArrangedSubview(makeFeaturedStrip(offerings.featured, label: storefront.offeringsLabel))
                }
                if let row = makeMenuRow(offerings, label: storefront.offeringsLabel) {
                    containerStack.addArrangedSubview(row)
                }
            }
            if !storefront.gallery.isEmpty {
                containerStack.addArrangedSubview(makeGalleryStrip(storefront.gallery))
            }
        }
        // Claim states are for non-owners only; the owner CTA lives in the header
        if !isOwner, let footer = makeOwnershipFooter(data, venue: venue) {
            containerStack.addArrangedSubview(makeSeparator())
            containerStack.addArrangedSubview(footer)
        }
    }

    // MARK: - Rows

    private func makeHeader(_ venue: PlaceVenue, header: RewardsAvailability.StoreCardHeader, isOwner: Bool = false, balanceHere: Int? = nil, nextRewardLine: String? = nil, showsChevron: Bool = false) -> UIView {
        let row = UIView()
        row.translatesAutoresizingMaskIntoConstraints = false

        let icon = UIImageView(image: UIImage(systemName: isOwner ? "storefront.fill" : "storefront"))
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.tintColor = Constants.Colors.primary
        icon.contentMode = .scaleAspectFit

        let titleLabel = UILabel()
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = header.title
        titleLabel.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textColor = isOwner ? Constants.Colors.primary : .label
        titleLabel.numberOfLines = 1

        let earnLabel = UILabel()
        earnLabel.translatesAutoresizingMaskIntoConstraints = false
        let earnText = header.showsEarnLine ? venue.earnRate.map { "Earn \($0) pts per purchase" } : nil
        if let balanceHere {
            let balanceText = "You have \(balanceHere) pts here"
            let line = NSMutableAttributedString(string: balanceText, attributes: [
                .font: UIFont.systemFont(ofSize: 13, weight: .semibold),
                .foregroundColor: Constants.Colors.primary
            ])
            if let earnText {
                line.append(NSAttributedString(string: " · \(earnText)", attributes: [
                    .font: UIFont.systemFont(ofSize: 13),
                    .foregroundColor: UIColor.secondaryLabel
                ]))
            }
            earnLabel.attributedText = line
        } else {
            earnLabel.text = earnText
            earnLabel.font = UIFont.systemFont(ofSize: 13)
            earnLabel.textColor = .secondaryLabel
        }
        earnLabel.numberOfLines = 1
        if let nextRewardLine {
            // "25 more points for a free coffee · about 1 more visit", under the balance
            earnLabel.numberOfLines = 0
            let joined = NSMutableAttributedString()
            if let existing = earnLabel.attributedText { joined.append(existing) }
            else if let text = earnLabel.text { joined.append(NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: 13), .foregroundColor: UIColor.secondaryLabel])) }
            joined.append(NSAttributedString(string: "\n\(nextRewardLine)", attributes: [
                .font: UIFont.systemFont(ofSize: 13, weight: .medium),
                .foregroundColor: UIColor.label
            ]))
            earnLabel.attributedText = joined
        }

        row.addSubview(icon)
        row.addSubview(titleLabel)
        row.addSubview(earnLabel)

        // Says the header opens the store's rewards page
        let chevron = UIImageView(image: UIImage(systemName: "chevron.right",
                                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)))
        chevron.translatesAutoresizingMaskIntoConstraints = false
        chevron.tintColor = .tertiaryLabel
        chevron.isHidden = !showsChevron
        chevron.setContentHuggingPriority(.required, for: .horizontal)
        row.addSubview(chevron)
        if showsChevron {
            row.accessibilityTraits.insert(.button)
            row.accessibilityHint = "Opens your rewards at this store"
        }

        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: row.leadingAnchor),
            icon.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            icon.widthAnchor.constraint(equalToConstant: 20),
            icon.heightAnchor.constraint(equalToConstant: 20),

            chevron.trailingAnchor.constraint(equalTo: row.trailingAnchor),
            chevron.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),

            titleLabel.topAnchor.constraint(equalTo: row.topAnchor),
            titleLabel.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 8),
            titleLabel.trailingAnchor.constraint(equalTo: showsChevron ? chevron.leadingAnchor : row.trailingAnchor, constant: showsChevron ? -6 : 0),

            earnLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 2),
            earnLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            earnLabel.trailingAnchor.constraint(equalTo: row.trailingAnchor),
            earnLabel.bottomAnchor.constraint(equalTo: row.bottomAnchor)
        ])

        return row
    }

    private func makeAnnouncementRow(_ announcement: VenueAnnouncement) -> UIView {
        let row = UIView()
        row.translatesAutoresizingMaskIntoConstraints = false

        // An event shows when it happens instead of when the post comes down
        let icon = UIImageView(image: UIImage(systemName: announcement.event == nil ? "megaphone.fill" : "calendar"))
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.tintColor = announcement.event == nil ? .systemOrange : Constants.Colors.primary
        icon.contentMode = .scaleAspectFit

        let titleLabel = UILabel()
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = announcement.title
        titleLabel.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 2

        let messageLabel = UILabel()
        messageLabel.translatesAutoresizingMaskIntoConstraints = false
        messageLabel.text = announcement.message
        messageLabel.font = UIFont.systemFont(ofSize: 13)
        messageLabel.textColor = .secondaryLabel
        messageLabel.numberOfLines = 0

        let expiryLabel = UILabel()
        expiryLabel.translatesAutoresizingMaskIntoConstraints = false
        if let event = announcement.event {
            let when = NearbyEventFormatter.dateLine(localDate: event.localDate, localTime: event.localTime)
            expiryLabel.text = event.isFree == true ? "\(when) · Free" : when
        } else if let expiry = announcement.expiryDate {
            let formatter = DateFormatter()
            formatter.dateStyle = .medium
            formatter.timeStyle = .none
            expiryLabel.text = "Until \(formatter.string(from: expiry))"
        }
        expiryLabel.font = UIFont.systemFont(ofSize: 12)
        expiryLabel.textColor = .tertiaryLabel
        expiryLabel.numberOfLines = 1

        row.addSubview(icon)
        row.addSubview(titleLabel)
        row.addSubview(messageLabel)
        row.addSubview(expiryLabel)

        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: row.leadingAnchor),
            icon.topAnchor.constraint(equalTo: row.topAnchor, constant: 1),
            icon.widthAnchor.constraint(equalToConstant: 18),
            icon.heightAnchor.constraint(equalToConstant: 18),

            titleLabel.topAnchor.constraint(equalTo: row.topAnchor),
            titleLabel.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 8),
            titleLabel.trailingAnchor.constraint(equalTo: row.trailingAnchor),

            messageLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 2),
            messageLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            messageLabel.trailingAnchor.constraint(equalTo: row.trailingAnchor),

            expiryLabel.topAnchor.constraint(equalTo: messageLabel.bottomAnchor, constant: 2),
            expiryLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            expiryLabel.trailingAnchor.constraint(equalTo: row.trailingAnchor),
            expiryLabel.bottomAnchor.constraint(equalTo: row.bottomAnchor)
        ])

        return row
    }

    /// The owner bar (2026-10-23):
    ///   2 new orders                       Manage Store ›
    ///   14 saves · 3 visits · Free plan
    ///   [See orders] [View as customer] [Get Business]
    private func makeOwnerBar(_ data: PlaceVenueData, venue: PlaceVenue) -> UIView {
        let stats = data.ownerStats
        let input = OwnerBarSummary.Input(
            orderingEnabled: stats?.orderingEnabled == true,
            newOrders: stats?.newOrders ?? 0,
            saves: stats?.saves ?? 0,
            visits: stats?.visits ?? 0,
            premium: data.ownerPremium != false
        )

        let headline = UILabel()
        headline.text = OwnerBarSummary.headline(input)
        headline.font = UIFont.systemFont(ofSize: 17, weight: .bold)
        headline.textColor = OwnerBarSummary.needsAttention(input) ? Constants.Colors.primary : .label
        headline.adjustsFontSizeToFitWidth = true
        headline.minimumScaleFactor = 0.8

        let manage = UIButton.smallActionButton(title: "Manage Store \u{203A}", style: .primary)
        manage.setContentHuggingPriority(.required, for: .horizontal)
        manage.setContentCompressionResistancePriority(.required, for: .horizontal)
        manage.accessibilityLabel = "Manage Store"
        manage.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.delegate?.placeVenueViewDidTapManage(self, venue: venue)
        }, for: .touchUpInside)

        let top = UIStackView(arrangedSubviews: [headline, manage])
        top.axis = .horizontal
        top.alignment = .center
        top.spacing = 8

        // How the store is doing; tapping it opens the full stats
        let detail = UILabel()
        detail.text = OwnerBarSummary.detail(input) + "  \u{203A}"
        detail.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        detail.textColor = .secondaryLabel
        detail.isUserInteractionEnabled = true
        detail.accessibilityTraits = .button
        detail.accessibilityHint = "Opens your store\u{2019}s stats"
        detail.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(statsTapped)))

        var buttons: [UIView] = []
        if input.orderingEnabled {
            let orders = UIButton.smallActionButton(title: input.newOrders > 0 ? "See orders" : "Orders",
                                                    style: input.newOrders > 0 ? .primary : .secondary)
            orders.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueViewDidTapOrders(self, venue: venue)
            }, for: .touchUpInside)
            buttons.append(orders)
        }
        let preview = UIButton.smallActionButton(title: "View as customer", style: .secondary)
        preview.setImage(UIImage(systemName: "eye"), for: .normal)
        preview.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.delegate?.placeVenueViewDidToggleCustomerView(self)
        }, for: .touchUpInside)
        buttons.append(preview)
        if !input.premium {
            let upgrade = UIButton.smallActionButton(title: "Get Business", style: .secondary)
            upgrade.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueViewDidTapUpgrade(self)
            }, for: .touchUpInside)
            buttons.append(upgrade)
        }
        let actions = UIStackView(arrangedSubviews: buttons)
        actions.axis = .horizontal
        actions.spacing = 8
        actions.distribution = .fillProportionally

        let bar = UIStackView(arrangedSubviews: [top, detail, actions])
        bar.axis = .vertical
        bar.spacing = 6
        bar.setCustomSpacing(10, after: detail)
        return bar
    }

    /// The owner previewing their page as customers see it: one quiet line
    /// with the way back
    private func makeCustomerPreviewBar() -> UIView {
        let label = UILabel()
        label.text = "Viewing as a customer"
        label.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = .secondaryLabel
        let back = UIButton.smallActionButton(title: "Back to owner view", style: .secondary)
        back.setContentHuggingPriority(.required, for: .horizontal)
        back.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.delegate?.placeVenueViewDidToggleCustomerView(self)
        }, for: .touchUpInside)
        let row = UIStackView(arrangedSubviews: [label, back])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        return row
    }

    @objc private func statsTapped() {
        guard let venue = data?.venue else { return }
        delegate?.placeVenueViewDidTapStats(self, venue: venue)
    }

    /// Owner shortcut: tapping a content row jumps straight into management
    private func attachManageTap(to row: UIView, venue: PlaceVenue) {
        row.isUserInteractionEnabled = true
        row.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(manageRowTapped)))
    }

    private func attachRewardsTap(to row: UIView) {
        row.isUserInteractionEnabled = true
        let tap = UITapGestureRecognizer(target: self, action: #selector(rewardsRowTapped))
        // A Redeem button inside the row keeps its own tap
        tap.cancelsTouchesInView = false
        row.addGestureRecognizer(tap)
    }

    @objc private func rewardsRowTapped() {
        delegate?.placeVenueViewDidTapRewards(self)
    }

    @objc private func manageRowTapped() {
        guard let venue = data?.venue else { return }
        delegate?.placeVenueViewDidTapManage(self, venue: venue)
    }

    private func makeOfferRow(_ offer: RewardOffer, venue: PlaceVenue, balance: Int, isOwner: Bool = false) -> UIView {
        let row = UIView()
        row.translatesAutoresizingMaskIntoConstraints = false

        let titleLabel = UILabel()
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = offer.title
        titleLabel.font = UIFont.systemFont(ofSize: 14)
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 2

        let costLabel = UILabel()
        costLabel.translatesAutoresizingMaskIntoConstraints = false
        costLabel.font = UIFont.systemFont(ofSize: 12)
        costLabel.textColor = .secondaryLabel

        // Owners see their offer's cost + a chevron into management, not a
        // Redeem button gated on their own point balance
        let trailingView: UIView
        if isOwner {
            costLabel.text = "\(offer.pointsCost) pts"
            let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
            chevron.translatesAutoresizingMaskIntoConstraints = false
            chevron.tintColor = .tertiaryLabel
            chevron.contentMode = .scaleAspectFit
            chevron.widthAnchor.constraint(equalToConstant: 14).isActive = true
            chevron.heightAnchor.constraint(equalToConstant: 14).isActive = true
            trailingView = chevron
            attachManageTap(to: row, venue: venue)
        } else {
            let affordable = balance >= offer.pointsCost
            costLabel.text = affordable
                ? "\(offer.pointsCost) pts"
                : "\(offer.pointsCost) pts · \(offer.pointsCost - balance) more needed"

            let redeemButton = UIButton.smallActionButton(
                title: "Redeem",
                style: affordable ? .primary : .secondary
            )
            // Room around the word: it was clipped at both ends (2026-11-02)
            redeemButton.contentEdgeInsets = UIEdgeInsets(top: 7, left: 14, bottom: 7, right: 14)
            redeemButton.isEnabled = affordable
            redeemButton.alpha = affordable ? 1.0 : 0.5
            redeemButton.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                self.delegate?.placeVenueView(self, didTapRedeem: offer, venue: venue)
            }, for: .touchUpInside)
            trailingView = redeemButton
        }
        trailingView.setContentHuggingPriority(.required, for: .horizontal)
        trailingView.setContentCompressionResistancePriority(.required, for: .horizontal)

        row.addSubview(titleLabel)
        row.addSubview(costLabel)
        row.addSubview(trailingView)

        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: row.topAnchor),
            titleLabel.leadingAnchor.constraint(equalTo: row.leadingAnchor),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingView.leadingAnchor, constant: -10),

            costLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 2),
            costLabel.leadingAnchor.constraint(equalTo: row.leadingAnchor),
            costLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingView.leadingAnchor, constant: -10),
            costLabel.bottomAnchor.constraint(equalTo: row.bottomAnchor),

            trailingView.centerYAnchor.constraint(equalTo: row.centerYAnchor),
            trailingView.trailingAnchor.constraint(equalTo: row.trailingAnchor)
        ])

        return row
    }

    // MARK: - Ownership footer (exactly one state)

    private func makeOwnershipFooter(_ data: PlaceVenueData, venue: PlaceVenue) -> UIView? {
        // Owners never reach here — their CTA is the Manage Store button in
        // the header block (configure skips the footer when isOwner)
        guard let claim = data.claim, claim.canClaim else { return nil }
        return makeClaimStateRow(claim)
    }

    /// Card shown when the place has no rewards venue but can be claimed
    private func makeClaimOnlyFooter(_ claim: PlaceVenueClaim?) -> UIView? {
        guard let claim = claim, claim.canClaim || claim.myClaimStatus != nil else { return nil }
        return makeClaimStateRow(claim)
    }

    private func makeClaimStateRow(_ claim: PlaceVenueClaim) -> UIView {
        switch claim.myClaimStatus {
        case "pending":
            return makeFooterRow(text: "Your ownership claim is pending review", buttonTitle: nil, action: nil)
        case "approved":
            return makeFooterRow(text: "Your ownership claim was approved", buttonTitle: nil, action: nil)
        case "denied":
            return makeFooterRow(
                text: "Your ownership claim was declined",
                buttonTitle: "Request again"
            ) { [weak self] in
                guard let self = self else { return }
                self.delegate?.placeVenueViewDidTapClaim(self)
            }
        default:
            return makeFooterRow(
                text: "Is this your store?",
                buttonTitle: "Claim your store"
            ) { [weak self] in
                guard let self = self else { return }
                self.delegate?.placeVenueViewDidTapClaim(self)
            }
        }
    }

    private func makeFooterRow(text: String, buttonTitle: String?, action: (() -> Void)?) -> UIView {
        let row = UIView()
        row.translatesAutoresizingMaskIntoConstraints = false

        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = text
        label.font = UIFont.systemFont(ofSize: 13)
        label.textColor = .secondaryLabel
        label.numberOfLines = 2

        row.addSubview(label)

        var constraints = [
            label.topAnchor.constraint(equalTo: row.topAnchor),
            label.leadingAnchor.constraint(equalTo: row.leadingAnchor),
            label.bottomAnchor.constraint(equalTo: row.bottomAnchor)
        ]

        if let buttonTitle = buttonTitle, let action = action {
            let button = UIButton.smallActionButton(title: buttonTitle, style: .primary)
            button.setContentHuggingPriority(.required, for: .horizontal)
            button.setContentCompressionResistancePriority(.required, for: .horizontal)
            button.addAction(UIAction { _ in action() }, for: .touchUpInside)
            row.addSubview(button)
            constraints.append(contentsOf: [
                label.trailingAnchor.constraint(lessThanOrEqualTo: button.leadingAnchor, constant: -10),
                button.centerYAnchor.constraint(equalTo: row.centerYAnchor),
                button.trailingAnchor.constraint(equalTo: row.trailingAnchor)
            ])
        } else {
            constraints.append(label.trailingAnchor.constraint(equalTo: row.trailingAnchor))
        }

        NSLayoutConstraint.activate(constraints)
        return row
    }

    // MARK: - Storefront rows

    /// Reserve · Order · Catering · Book, as pills. nil when none are set.
    /// Horizontal cards: photo, name, price. The thing that makes the page
    /// look like a real place rather than a listing.
    private func makeFeaturedStrip(_ items: [StorefrontFeaturedItem], label: String) -> UIView {
        let container = UIStackView()
        container.axis = .vertical
        container.spacing = 8
        let title = UILabel()
        title.text = "From the \(label.lowercased())"
        title.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        title.textColor = .secondaryLabel
        container.addArrangedSubview(title)

        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let strip = UIStackView()
        strip.axis = .horizontal
        strip.spacing = 10
        strip.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(strip)
        let photoUrls = items.compactMap { $0.photoUrl }
        for item in items {
            let card = makeFeaturedCard(item)
            if let url = item.photoUrl, let index = photoUrls.firstIndex(of: url) {
                card.isUserInteractionEnabled = true
                card.addGestureRecognizer(FeaturedTap(target: self, action: #selector(featuredTapped(_:)), urls: photoUrls, index: index))
            }
            strip.addArrangedSubview(card)
        }
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            strip.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            strip.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            strip.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
            scroll.heightAnchor.constraint(equalToConstant: 176)
        ])
        container.addArrangedSubview(scroll)
        return container
    }

    private func makeFeaturedCard(_ item: StorefrontFeaturedItem) -> UIView {
        let card = UIView()
        card.translatesAutoresizingMaskIntoConstraints = false
        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 10
        card.clipsToBounds = true
        let image = UIImageView()
        image.translatesAutoresizingMaskIntoConstraints = false
        image.contentMode = .scaleAspectFill
        image.clipsToBounds = true
        image.backgroundColor = .tertiarySystemFill
        if let url = item.photoUrl {
            ImageService.shared.loadImage(from: url) { loaded in
                DispatchQueue.main.async { image.image = loaded }
            }
        }
        let name = UILabel()
        name.translatesAutoresizingMaskIntoConstraints = false
        name.text = item.name
        name.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        name.textColor = .label
        name.numberOfLines = 2
        let price = UILabel()
        price.translatesAutoresizingMaskIntoConstraints = false
        price.text = [item.price, item.tags.first].compactMap { $0 }.joined(separator: " · ")
        price.font = UIFont.systemFont(ofSize: 12)
        price.textColor = .secondaryLabel
        price.numberOfLines = 1
        card.addSubview(image)
        card.addSubview(name)
        card.addSubview(price)
        NSLayoutConstraint.activate([
            card.widthAnchor.constraint(equalToConstant: 150),
            image.topAnchor.constraint(equalTo: card.topAnchor),
            image.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            image.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            image.heightAnchor.constraint(equalToConstant: 110),
            name.topAnchor.constraint(equalTo: image.bottomAnchor, constant: 6),
            name.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 8),
            name.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -8),
            price.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 2),
            price.leadingAnchor.constraint(equalTo: name.leadingAnchor),
            price.trailingAnchor.constraint(equalTo: name.trailingAnchor),
            price.bottomAnchor.constraint(lessThanOrEqualTo: card.bottomAnchor, constant: -8)
        ])
        return card
    }

    /// "See the full menu" — a link, or the owner's photos of the printed one.
    /// "See the menu · 42 items": the full, searchable menu
    private func makeFullMenuButton(_ menu: StorefrontMenu, label: String, ordering: StoreOrdering?, venue: PlaceVenue) -> UIView {
        let orders = ordering?.enabled == true
        let title = orders
            ? "Order ahead \u{00B7} see the \(label.lowercased())"
            : "See the \(label.lowercased()) \u{00B7} \(menu.itemCount) item\(menu.itemCount == 1 ? "" : "s")"
        let button = UIButton.primaryButton(title: title)
        button.setImage(UIImage(systemName: orders ? "bag" : "menucard"), for: .normal)
        button.tintColor = .white
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -6, bottom: 0, right: 6)
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.delegate?.placeVenueView(self, didTapFullMenu: menu, label: label, ordering: ordering, venue: venue)
        }, for: .touchUpInside)
        return button
    }

    /// The store's waitlist: join, or your place in line (2026-11-09).
    /// Joining takes a scan of the store's code in the last hour (Wes,
    /// 2026-12-04): without one the row says to scan, and does nothing.
    private func makeWaitlistButton(_ waitlist: StoreWaitlist, entry: WaitlistEntry?, canJoin: Bool, venue: PlaceVenue) -> UIView {
        let open = entry.flatMap { $0.isOpen ? $0 : nil }
        if open == nil, !canJoin {
            let icon = UIImageView(image: UIImage(systemName: "qrcode.viewfinder"))
            icon.tintColor = .secondaryLabel
            icon.setContentHuggingPriority(.required, for: .horizontal)
            let label = UILabel()
            label.text = WaitlistCopy.scanToJoinRow
            label.font = .systemFont(ofSize: 15)
            label.textColor = .secondaryLabel
            label.numberOfLines = 0
            let row = UIStackView(arrangedSubviews: [icon, label])
            row.spacing = 8
            row.alignment = .center
            row.isLayoutMarginsRelativeArrangement = true
            row.layoutMargins = UIEdgeInsets(top: 8, left: 4, bottom: 8, right: 4)
            return row
        }
        let button = UIButton.secondaryButton(title: open.map(WaitlistCopy.placeRow) ?? WaitlistCopy.joinButton)
        button.setImage(UIImage(systemName: open == nil ? "person.3.sequence" : "clock.badge.checkmark"), for: .normal)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -6, bottom: 0, right: 6)
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.delegate?.placeVenueView(self, didTapWaitlist: waitlist, entry: open, venue: venue)
        }, for: .touchUpInside)
        return button
    }

    private func makeMenuRow(_ offerings: StorefrontOfferings, label: String) -> UIView? {
        let hasLink = !(offerings.link ?? "").isEmpty
        let photos = offerings.files.filter { $0.kind == "image" }.map(\.url)
        guard hasLink || !photos.isEmpty else { return nil }
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 8
        row.distribution = .fillEqually
        if hasLink, let url = offerings.link {
            let b = UIButton.smallActionButton(title: "See the full \(label.lowercased())", style: .secondary)
            b.setImage(UIImage(systemName: "doc.text"), for: .normal)
            b.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
            b.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueView(self, didTapStorefrontLink: url, title: label)
            }, for: .touchUpInside)
            row.addArrangedSubview(b)
        }
        if !photos.isEmpty {
            let b = UIButton.smallActionButton(title: photos.count == 1 ? "\(label) photo" : "\(label) photos (\(photos.count))", style: .secondary)
            b.setImage(UIImage(systemName: "photo.on.rectangle"), for: .normal)
            b.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
            b.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.delegate?.placeVenueView(self, didTapStorefrontPhotos: photos, startingAt: 0)
            }, for: .touchUpInside)
            row.addArrangedSubview(b)
        }
        return row
    }

    /// The owner's own photos, as a thumbnail strip.
    private func makeGalleryStrip(_ photos: [StorefrontGalleryPhoto]) -> UIView {
        let container = UIStackView()
        container.axis = .vertical
        container.spacing = 8
        let title = UILabel()
        title.text = "Photos from the owner"
        title.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        title.textColor = .secondaryLabel
        container.addArrangedSubview(title)
        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let strip = UIStackView()
        strip.axis = .horizontal
        strip.spacing = 6
        strip.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(strip)
        let urls = photos.map(\.url)
        for (index, photo) in photos.enumerated() {
            let iv = UIImageView()
            iv.translatesAutoresizingMaskIntoConstraints = false
            iv.contentMode = .scaleAspectFill
            iv.clipsToBounds = true
            iv.layer.cornerRadius = 8
            iv.backgroundColor = .tertiarySystemFill
            iv.isUserInteractionEnabled = true
            iv.addGestureRecognizer(FeaturedTap(target: self, action: #selector(featuredTapped(_:)), urls: urls, index: index))
            ImageService.shared.loadImage(from: photo.url) { loaded in
                DispatchQueue.main.async { iv.image = loaded }
            }
            NSLayoutConstraint.activate([iv.widthAnchor.constraint(equalToConstant: 96), iv.heightAnchor.constraint(equalToConstant: 96)])
            strip.addArrangedSubview(iv)
        }
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            strip.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            strip.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            strip.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
            scroll.heightAnchor.constraint(equalToConstant: 96)
        ])
        container.addArrangedSubview(scroll)
        return container
    }

    /// A tap that remembers which photo set it belongs to.
    private final class FeaturedTap: UITapGestureRecognizer {
        let urls: [String]
        let index: Int
        init(target: Any?, action: Selector?, urls: [String], index: Int) {
            self.urls = urls
            self.index = index
            super.init(target: target, action: action)
        }
    }

    @objc private func featuredTapped(_ tap: UITapGestureRecognizer) {
        guard let tap = tap as? FeaturedTap else { return }
        delegate?.placeVenueView(self, didTapStorefrontPhotos: tap.urls, startingAt: tap.index)
    }

    private func makeSeparator() -> UIView {
        let separator = UIView()
        separator.translatesAutoresizingMaskIntoConstraints = false
        separator.backgroundColor = .separator
        separator.heightAnchor.constraint(equalToConstant: 0.5).isActive = true
        return separator
    }
}
