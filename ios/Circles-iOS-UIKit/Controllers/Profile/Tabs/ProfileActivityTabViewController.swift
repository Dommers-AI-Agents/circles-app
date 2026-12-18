import UIKit

/// Profile › Activity: everything the signed-in user did, in one place —
/// check-ins (private ones too), places added, moments, postcards and
/// Fridge Mail sent, and the day's social actions folded into one line.
/// A month-at-a-glance card sits on top; chips filter the timeline.
///
/// Sits inside the profile's outer scroll view like the grid tabs, so it
/// never scrolls itself: it reports its height through
/// `onContentHeightChanged` and the host sizes the slot. Own profile only.
final class ProfileActivityTabViewController: BaseViewController {
    private(set) var isActiveTab = false
    var onContentHeightChanged: ((CGFloat) -> Void)?

    private let summaryView = ProfileActivitySummaryView()
    private let chipsScroll = UIScrollView()
    private let chipsRow = UIStackView()
    private var chipButtons: [ProfileActivityTimeline.Filter: UIButton] = [:]
    private let tableView = UITableView(frame: .zero, style: .plain)
    private lazy var moreButton = UIButton.secondaryButton(title: "Show more")
    private let emptyLabel: UILabel = {
        let l = UILabel()
        l.font = UIFont.systemFont(ofSize: 15)
        l.textColor = Constants.Colors.secondaryLabel
        l.textAlignment = .center
        l.numberOfLines = 0
        l.isHidden = true
        return l
    }()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let stack = UIStackView()
    private var tableHeight: NSLayoutConstraint?
    private var contentSizeObservation: NSKeyValueObservation?

    private var filter: ProfileActivityTimeline.Filter = .all
    private var items: [OwnActivityItem] = []
    private var sections: [ProfileActivityTimeline.DaySection] = []
    private var nextCursor: String?
    private var hasMore = false
    private var isLoading = false
    private var summary: OwnActivitySummary?
    private var lastLoadedAt: Date?
    private var expandedDigests: Set<String> = []
    /// The page's rows in the Home feed's shape, by id: drawn with the Home
    /// feed's cards while the lively feed is on (Wes, 2026-12-18)
    private var cardsById: [String: Activity] = [:]
    /// Cards need the lively feed; the person can still pick the compact list
    private var cardsAvailable: Bool { ActivityFeedPreference.isLively }
    private var showsCards: Bool { cardsAvailable && ProfileActivityLayoutPreference.prefersCards }
    /// True while cards ↔ list redraws: the host resizes without animating
    var isSwitchingLayout: Bool { Date() < switchSettlesAt }
    private var switchSettlesAt = Date.distantPast
    /// Where the switch button sat on screen when tapped; kept there until
    /// the new layout has settled (a refetch can come in later)
    private var pinnedButtonY: CGFloat?
    /// Each row's measured height, per look ("c:<id>" cards, "r:<id>" rows):
    /// the table's guesses are what made it shift while switching (Wes,
    /// 2026-12-18: "it still jumps when you switch from compact to cards")
    private var measuredHeights: [String: CGFloat] = [:]
    private lazy var layoutButton: UIButton = {
        let b = UIButton.iconButton(systemName: "list.bullet", pointSize: 15)
        b.tintColor = Constants.Colors.primary
        b.backgroundColor = Constants.Colors.secondaryBackground
        b.layer.cornerRadius = 16
        b.addTarget(self, action: #selector(layoutTapped), for: .touchUpInside)
        return b
    }()

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        buildLayout()
        summaryView.onTapCount = { [weak self] filter in self?.select(filter) }
        summaryView.onShare = { [weak self] in self?.shareRecap() }
        summaryView.onShowHistory = { [weak self] in
            AnalyticsService.shared.logEvent("activity_history_opened", parameters: [:])
            self?.navigationController?.pushViewController(ActivityMonthHistoryViewController(), animated: true)
        }
        // The lively-feed switch (server or Settings → Data) flips these cards too
        NotificationCenter.default.addObserver(self, selector: #selector(livelinessChanged), name: ActivityFeedPreference.changed, object: nil)
        contentSizeObservation = tableView.observe(\.contentSize, options: [.new]) { [weak self] table, _ in
            DispatchQueue.main.async { self?.tableDidResize(table.contentSize.height) }
        }
    }

    private func buildLayout() {
        stack.axis = .vertical
        stack.spacing = Constants.Spacing.small
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        let summaryWrap = UIView()
        summaryWrap.addSubview(summaryView)
        NSLayoutConstraint.activate([
            summaryView.topAnchor.constraint(equalTo: summaryWrap.topAnchor, constant: Constants.Spacing.small),
            summaryView.leadingAnchor.constraint(equalTo: summaryWrap.leadingAnchor, constant: Constants.Spacing.medium),
            summaryView.trailingAnchor.constraint(equalTo: summaryWrap.trailingAnchor, constant: -Constants.Spacing.medium),
            summaryView.bottomAnchor.constraint(equalTo: summaryWrap.bottomAnchor)
        ])
        summaryView.configure(with: nil)

        chipsScroll.showsHorizontalScrollIndicator = false
        chipsRow.axis = .horizontal
        chipsRow.spacing = 8
        chipsRow.translatesAutoresizingMaskIntoConstraints = false
        chipsScroll.addSubview(chipsRow)
        for filter in ProfileActivityTimeline.Filter.allCases {
            let button = UIButton.pillButton(title: filter.title)
            button.titleLabel?.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
            button.contentEdgeInsets = UIEdgeInsets(top: 7, left: 14, bottom: 7, right: 14)
            button.layer.cornerRadius = 16
            button.tag = ProfileActivityTimeline.Filter.allCases.firstIndex(of: filter) ?? 0
            button.addTarget(self, action: #selector(chipTapped(_:)), for: .touchUpInside)
            chipsRow.addArrangedSubview(button)
            chipButtons[filter] = button
        }
        NSLayoutConstraint.activate([
            chipsRow.topAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.topAnchor),
            chipsRow.bottomAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.bottomAnchor),
            chipsRow.leadingAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            chipsRow.trailingAnchor.constraint(equalTo: chipsScroll.contentLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            chipsRow.heightAnchor.constraint(equalTo: chipsScroll.frameLayoutGuide.heightAnchor),
            chipsScroll.heightAnchor.constraint(equalToConstant: 34)
        ])
        paintChips()

        tableView.isScrollEnabled = false
        tableView.clipsToBounds = true   // rows never draw over the chips above
        tableView.backgroundColor = .clear
        tableView.separatorStyle = .none
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 72
        tableView.sectionHeaderTopPadding = 0
        tableView.register(ProfileActivityRowCell.self, forCellReuseIdentifier: ProfileActivityRowCell.reuseIdentifier)
        tableView.register(ActivityHeroCell.self, forCellReuseIdentifier: ActivityHeroCell.identifier)
        tableView.dataSource = self
        tableView.delegate = self
        tableHeight = tableView.heightAnchor.constraint(equalToConstant: 0)
        tableHeight?.isActive = true

        moreButton.addTarget(self, action: #selector(moreTapped), for: .touchUpInside)
        let moreWrap = UIView()
        moreWrap.addSubview(moreButton)
        moreButton.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            moreButton.topAnchor.constraint(equalTo: moreWrap.topAnchor),
            moreButton.bottomAnchor.constraint(equalTo: moreWrap.bottomAnchor),
            moreButton.leadingAnchor.constraint(equalTo: moreWrap.leadingAnchor, constant: Constants.Spacing.medium),
            moreButton.trailingAnchor.constraint(equalTo: moreWrap.trailingAnchor, constant: -Constants.Spacing.medium)
        ])
        moreWrap.isHidden = true

        let statusWrap = UIView()
        statusWrap.addSubview(emptyLabel)
        statusWrap.addSubview(spinner)
        emptyLabel.translatesAutoresizingMaskIntoConstraints = false
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.hidesWhenStopped = true
        NSLayoutConstraint.activate([
            statusWrap.heightAnchor.constraint(equalToConstant: 48),
            emptyLabel.centerXAnchor.constraint(equalTo: statusWrap.centerXAnchor),
            emptyLabel.centerYAnchor.constraint(equalTo: statusWrap.centerYAnchor),
            emptyLabel.leadingAnchor.constraint(greaterThanOrEqualTo: statusWrap.leadingAnchor, constant: Constants.Spacing.large),
            spinner.centerXAnchor.constraint(equalTo: statusWrap.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: statusWrap.centerYAnchor)
        ])

        // The chips scroll; the cards / list switch stays put at the end
        let chipsLine = UIStackView(arrangedSubviews: [chipsScroll, layoutButton])
        chipsLine.spacing = 8
        chipsLine.alignment = .center
        layoutButton.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            layoutButton.widthAnchor.constraint(equalToConstant: 34),
            layoutButton.heightAnchor.constraint(equalToConstant: 32)
        ])
        chipsLine.isLayoutMarginsRelativeArrangement = true
        chipsLine.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 0, bottom: 0, trailing: Constants.Spacing.medium)
        paintLayoutButton()

        [summaryWrap, chipsLine, tableView, moreWrap, statusWrap].forEach { stack.addArrangedSubview($0) }
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.topAnchor),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor)
        ])
        moreButton.superview?.tag = 1
    }

    private var moreWrap: UIView? { stack.arrangedSubviews.first { $0.tag == 1 } }

    // MARK: - Host contract

    func setActive(_ active: Bool) {
        isActiveTab = active
        view.isHidden = !active
        guard active else { return }
        if lastLoadedAt == nil || Date().timeIntervalSince(lastLoadedAt!) > 60 {
            reload()
        } else {
            reportHeight()
        }
    }

    private func reportHeight() {
        view.layoutIfNeeded()
        let width = view.bounds.width > 0 ? view.bounds.width : UIScreen.main.bounds.width
        let size = stack.systemLayoutSizeFitting(CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                                                 withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
        onContentHeightChanged?(max(size.height, 120))
    }

    private func tableDidResize(_ height: CGFloat) {
        // The table never scrolls by itself (the profile does): keep it at the top
        if tableView.contentOffset != .zero { tableView.contentOffset = .zero }
        guard abs((tableHeight?.constant ?? 0) - height) >= 1 else { return }
        tableHeight?.constant = height
        reportHeight()
    }

    // MARK: - Loading

    private func reload() {
        lastLoadedAt = Date()
        loadSummary()
        loadPage(reset: true)
    }

    private func loadSummary() {
        ProfileActivityService.shared.fetchSummary { [weak self] result in
            guard let self else { return }
            if case .success(let summary) = result {
                self.summary = summary
                self.summaryView.configure(with: summary)
                self.reportHeight()
            }
        }
    }

    private func loadPage(reset: Bool) {
        guard !isLoading else { return }
        isLoading = true
        if reset {
            nextCursor = nil
            spinner.startAnimating()
            emptyLabel.isHidden = true
        }
        moreButton.isEnabled = false
        let requestedFilter = filter
        // Cards are big and each draws a picture or a map: a dozen at a time
        // keeps the first screen quick (Wes, 2026-12-18: "it took a while to load")
        let wantsCards = showsCards
        ProfileActivityService.shared.fetchPage(filter: requestedFilter, cursor: reset ? nil : nextCursor,
                                                limit: wantsCards ? 12 : 30, cards: wantsCards) { [weak self] result in
            guard let self, requestedFilter == self.filter else { return }
            self.isLoading = false
            self.spinner.stopAnimating()
            self.moreButton.isEnabled = true
            switch result {
            case .success(let page):
                self.items = reset ? page.items : self.items + page.items
                if reset { self.cardsById = [:] }
                for card in page.cards { self.cardsById[card.id] = card }
                self.nextCursor = page.nextCursor
                self.hasMore = page.hasMore && page.nextCursor != nil
                self.render()
            case .failure(let error):
                Logger.debug("❌ Activity tab: \(error)")
                if self.items.isEmpty {
                    self.emptyLabel.text = "Couldn't load your activity. Pull to refresh to try again."
                    self.emptyLabel.isHidden = false
                }
                self.reportHeight()
            }
        }
    }

    private func render() {
        sections = ProfileActivityTimeline.sections(from: items)
        if pinnedButtonY != nil {
            // A cards refetch after the switch: same steadiness
            settleLayoutKeepingButton { tableView.reloadData() }
        }
        tableView.reloadData()
        moreWrap?.isHidden = !hasMore
        if items.isEmpty {
            emptyLabel.text = filter.emptyMessage
            emptyLabel.isHidden = false
        } else {
            emptyLabel.isHidden = true
        }
        reportHeight()
    }

    // MARK: - Filters

    private func select(_ next: ProfileActivityTimeline.Filter) {
        guard next != filter || items.isEmpty else { return }
        filter = next
        paintChips()
        items = []
        sections = []
        expandedDigests = []
        tableView.reloadData()
        loadPage(reset: true)
    }

    private func paintChips() {
        for (f, button) in chipButtons {
            let on = f == filter
            button.backgroundColor = on ? Constants.Colors.primary : Constants.Colors.secondaryBackground
            button.setTitleColor(on ? .white : Constants.Colors.label, for: .normal)
            button.accessibilityTraits = on ? [.button, .selected] : .button
        }
    }

    @objc private func chipTapped(_ sender: UIButton) {
        guard ProfileActivityTimeline.Filter.allCases.indices.contains(sender.tag) else { return }
        select(ProfileActivityTimeline.Filter.allCases[sender.tag])
    }

    @objc private func moreTapped() { loadPage(reset: false) }

    /// Cards ↔ compact list (Wes, 2026-12-18). The page reloads only when
    /// the cards were never fetched for it.
    @objc private func layoutTapped() {
        // Wes, 2026-12-18: "I don't like how the whole page jumps when you tap
        // the compact tab." The button stays exactly where the finger is; the
        // list under it changes, the page around it doesn't move.
        pinnedButtonY = layoutButton.convert(CGPoint.zero, to: nil).y
        ProfileActivityLayoutPreference.prefersCards.toggle()
        UISelectionFeedbackGenerator().selectionChanged()
        AnalyticsService.shared.logEvent("profile_activity_layout", parameters: ["cards": showsCards ? "1" : "0"])
        paintLayoutButton()
        if showsCards && cardsById.isEmpty && !items.isEmpty {
            loadPage(reset: true)   // render() settles the layout and keeps the button put
        } else {
            settleLayoutKeepingButton { tableView.reloadData() }
        }
    }

    /// Runs `change`, measures the table at once (no async resize later),
    /// resizes the slot without animating, then scrolls the profile by
    /// however far the switch button moved, so it stays under the finger.
    private func settleLayoutKeepingButton(_ change: () -> Void) {
        // One instant swap, nothing animated: a cross-fade here drew the new
        // cards out of place for a third of a second, over the month card
        // and the chips (seen frame by frame in the simulator, 2026-12-18)
        UIView.performWithoutAnimation { settleNow(change) }
        // Pictures and maps arriving can still nudge a card's height: for a
        // moment after the switch the host resizes without animating
        switchSettlesAt = Date().addingTimeInterval(1.5)
    }

    private func settleNow(_ change: () -> Void) {
        defer { pinnedButtonY = nil }
        change()
        // Every row realized and measured before anything moves: the table
        // grows to its content, which realizes more rows, until it stops changing
        for _ in 0..<8 {
            tableView.layoutIfNeeded()
            tableView.contentOffset = .zero
            let height = tableView.contentSize.height
            if abs((tableHeight?.constant ?? 0) - height) < 1 { break }
            tableHeight?.constant = height
            view.layoutIfNeeded()
        }
        reportHeight()
        parent?.view.layoutIfNeeded()
        guard let before = pinnedButtonY, let outer = outerScrollView() else { return }
        let moved = layoutButton.convert(CGPoint.zero, to: nil).y - before
        guard abs(moved) >= 0.5 else { return }
        let top = -outer.adjustedContentInset.top
        let bottom = max(top, outer.contentSize.height - outer.bounds.height + outer.adjustedContentInset.bottom)
        outer.setContentOffset(CGPoint(x: outer.contentOffset.x, y: min(bottom, max(top, outer.contentOffset.y + moved))), animated: false)
    }

    /// The profile's scroll view this tab sits in
    private func outerScrollView() -> UIScrollView? {
        var view = self.view.superview
        while let current = view {
            if let scroll = current as? UIScrollView, scroll !== tableView, scroll !== chipsScroll { return scroll }
            view = current.superview
        }
        return nil
    }

    private func paintLayoutButton() {
        layoutButton.isHidden = !cardsAvailable
        let cards = showsCards
        layoutButton.setImage(UIImage(systemName: cards ? "list.bullet" : "rectangle.grid.1x2",
                                      withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)), for: .normal)
        layoutButton.accessibilityLabel = cards ? "Show as a compact list" : "Show as cards"
        layoutButton.accessibilityHint = cards ? "Fits more activity on the screen" : "Shows each activity as a big card"
    }

    @objc private func livelinessChanged() {
        paintLayoutButton()
        guard isViewLoaded else { return }
        lastLoadedAt = nil
        if isActiveTab { reload() }
    }

    /// The Home feed's card for a row, when there is one to draw
    fileprivate func card(for item: OwnActivityItem) -> (Activity, ActivityRowStyle.Hero)? {
        guard showsCards, let activity = cardsById[item.id],
              case .hero(let hero) = ActivityRowStyle.style(single: activity, enabled: true) else { return nil }
        return (activity, hero)
    }

    // MARK: - Share

    private func shareRecap() {
        guard let summary else { return }
        let fullName = AuthService.shared.currentUser?.displayName ?? ""
        let name = fullName.split(separator: " ").first.map(String.init) ?? "My"
        let text = ProfileActivityTimeline.recapText(summary, name: name)
        let image = summaryView.renderImage()
        let share = UIActivityViewController(activityItems: [image, text], applicationActivities: nil)
        if let popover = share.popoverPresentationController {
            popover.sourceView = summaryView
            popover.sourceRect = summaryView.bounds
        }
        present(share, animated: true)
    }

    // MARK: - Taps

    private func open(_ item: OwnActivityItem) {
        // A photo you added: the venue's page, opened on that photo
        if item.type == "photo_uploaded", let venueId = item.globalPlaceId ?? item.placeId ?? item.targetId {
            openPlacePhoto(globalPlaceId: venueId, photoUrl: item.thumbnailUrl)
            return
        }
        switch ProfileActivityTimeline.Kind(category: item.category) {
        case .checkIn, .place:
            if let placeId = item.placeId ?? (item.targetType == "place" ? item.targetId : nil) { openPlace(id: placeId) }
        case .moment:
            if let videoId = item.targetId { openMoment(id: videoId) }
        case .sent:
            NotificationCenter.default.post(name: .navigateToHomeWidget, object: item.type == "fridgemail_sent" ? "fridgemail" : "postcard")
        case .social:
            if let placeId = item.placeId ?? (item.targetType == "place" ? item.targetId : nil) { openPlace(id: placeId) }
            else if item.targetType == "video", let videoId = item.targetId { openMoment(id: videoId) }
        case .other:
            break
        }
    }

    private func openPlacePhoto(globalPlaceId: String, photoUrl: String?) {
        let loading = AlertPresenter.showLoading(message: "Loading place...", from: self)
        GlobalPlaceService.shared.getGlobalPlace(id: globalPlaceId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let response):
                        let detail = PlaceDetailViewController(place: response.bestDetailPlace())
                        detail.photoToOpenOnAppear = photoUrl ?? ""
                        detail.preloadedGlobalPlace = response
                        self.navigationController?.pushViewController(detail, animated: true)
                    case .failure:
                        self.showError("That place isn't available any more.")
                    }
                }
            }
        }
    }

    private func openPlace(id: String) {
        let loading = AlertPresenter.showLoading(message: "Loading place...", from: self)
        APIService.shared.request(endpoint: "places/\(id)", method: .get) { [weak self] (result: Result<PlaceResponse, APIError>) in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let response):
                        let detail = PlaceDetailViewController(place: response.place, circle: nil)
                        self.navigationController?.pushViewController(detail, animated: true)
                    case .failure:
                        self.showError("That place isn't available any more.")
                    }
                }
            }
        }
    }

    private func openMoment(id: String) {
        let loading = AlertPresenter.showLoading(message: "Loading moment...", from: self)
        APIService.shared.request(endpoint: "videos/\(id)", method: .get) { [weak self] (result: Result<PlaceVideoResponse, APIError>) in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let response):
                        let reels = VideoReelsViewController(reels: [response.data], startIndex: 0)
                        reels.modalPresentationStyle = .fullScreen
                        self.present(reels, animated: true)
                    case .failure:
                        self.showError("That moment isn't available any more.")
                    }
                }
            }
        }
    }
}

// MARK: - Table

extension ProfileActivityTabViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        rows(in: section).count
    }

    /// A digest the user expanded shows its rows in place.
    private func rows(in section: Int) -> [ProfileActivityTimeline.Row] {
        sections[section].rows.flatMap { row -> [ProfileActivityTimeline.Row] in
            if case .socialDigest(let day, let items) = row, expandedDigests.contains(day) {
                return [row] + items.map { .single($0) }
            }
            return [row]
        }
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        label.textColor = Constants.Colors.secondaryLabel
        label.text = sections[section].title.uppercased()
        let wrap = UIView()
        wrap.addSubview(label)
        label.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: Constants.Spacing.medium),
            label.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -Constants.Spacing.medium),
            label.topAnchor.constraint(equalTo: wrap.topAnchor, constant: 10),
            label.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -2)
        ])
        return wrap
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { 30 }

    private func heightKey(_ indexPath: IndexPath) -> String? {
        // The table reports rows that just went away (a filter tap empties the
        // list first): an index path may no longer exist. Crashed 2026-12-18.
        guard sections.indices.contains(indexPath.section) else { return nil }
        let row = rows(in: indexPath.section)
        guard row.indices.contains(indexPath.row) else { return nil }
        switch row[indexPath.row] {
        case .single(let item): return (card(for: item) != nil ? "c:" : "r:") + item.id
        case .socialDigest(let day, _): return "d:" + day + (expandedDigests.contains(day) ? "+" : "")
        }
    }

    func tableView(_ tableView: UITableView, estimatedHeightForRowAt indexPath: IndexPath) -> CGFloat {
        guard let key = heightKey(indexPath) else { return 72 }
        if let known = measuredHeights[key] { return known }
        return key.hasPrefix("c:") ? 400 : 72
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        if let key = heightKey(indexPath) { measuredHeights[key] = cell.bounds.height }
    }

    func tableView(_ tableView: UITableView, didEndDisplaying cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        if let key = heightKey(indexPath), cell.bounds.height > 0 { measuredHeights[key] = cell.bounds.height }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        // A single row with a card in the Home feed gets that card (2026-12-18)
        if case .single(let item) = rows(in: indexPath.section)[indexPath.row], let (activity, hero) = card(for: item) {
            let cell = tableView.dequeueReusableCell(withIdentifier: ActivityHeroCell.identifier, for: indexPath) as! ActivityHeroCell
            cell.delegate = self
            cell.configure(activity: activity, hero: hero)
            return cell
        }
        let cell = tableView.dequeueReusableCell(withIdentifier: ProfileActivityRowCell.reuseIdentifier, for: indexPath) as! ProfileActivityRowCell
        switch rows(in: indexPath.section)[indexPath.row] {
        case .single(let item): cell.configure(item: item)
        case .socialDigest(_, let items): cell.configure(digest: items)
        }
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        // A tap on a card's picture already went through the cell's own handler
        if (tableView.cellForRow(at: indexPath) as? ActivityHeroCell)?.mediaWasJustTouched == true { return }
        switch rows(in: indexPath.section)[indexPath.row] {
        case .single(let item):
            open(item)
        case .socialDigest(let day, _):
            if expandedDigests.contains(day) { expandedDigests.remove(day) } else { expandedDigests.insert(day) }
            tableView.reloadSections(IndexSet(integer: indexPath.section), with: .fade)
        }
    }
}

// MARK: - The Home feed's cards (2026-12-18)

extension ProfileActivityTabViewController: ActivityFeedCellDelegate {
    private func item(for activity: Activity) -> OwnActivityItem? { items.first { $0.id == activity.id } }

    func didTapUserProfile(user: User) {}   // it's you; you're already here

    func didTapPlaceImage(activity: Activity) {
        if let item = item(for: activity) { open(item) }
    }

    func didTapActivityContent(activity: Activity) {
        if let item = item(for: activity) { open(item) }
    }

    func didTapActivityGroup(activities: [Activity]) {}

    func didTapReactions(activity: Activity) {
        let engagement = ActivityEngagementViewController(activity: activity)
        present(UINavigationController(rootViewController: engagement), animated: true)
    }

    func didTapComments(activity: Activity) {
        present(UINavigationController(rootViewController: ActivityCommentsViewController(activity: activity)), animated: true)
    }

    /// On your own activity the heart shows who reacted (reacting to yourself isn't a thing)
    func didTapReactionButton(activity: Activity, emoji: String) { didTapReactions(activity: activity) }
    func didLongPressReactionButton(activity: Activity, sourceView: UIView) { didTapReactions(activity: activity) }
    func didTapGroupReactionButton(activities: [Activity], emoji: String) {}
    func didLongPressGroupReactionButton(activities: [Activity], sourceView: UIView) {}
}
