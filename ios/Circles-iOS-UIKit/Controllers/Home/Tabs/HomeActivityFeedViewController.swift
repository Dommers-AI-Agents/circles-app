import UIKit

/// The home screen's Activity tab: the network activity feed
/// (`ActivityService.getNetworkActivities`), paginated by scroll, with
/// same-actor bursts collapsed into expandable group rows, in-place
/// reaction/comment updates, swipe-to-delete for the user's own rows, and
/// the SSE-driven "just the newest" refresh.
///
/// Navigation out of the feed (place, circle, moment, check-in) goes
/// through the host: those destinations depend on the home's loaded
/// circles/places and are shared with deep links.
final class HomeActivityFeedViewController: BaseViewController, HomeContentTab {
    weak var host: HomeContentTabHost?
    var isActiveTab = false

    // Any mutation re-derives the grouped feed rows — several load paths
    // (preload, loader) set `activities` then reload the table directly, and
    // the table renders from `feedItems`.
    var activities: [Activity] = [] {
        didSet {
            regroupActivities()
            // Runs for EVERY load path so the viewport-fill isn't tied to one
            fillViewportIfNeeded()
        }
    }
    private var isLoadingActivities = false
    /// New rows exist server-side that this list hasn't merged yet (a live
    /// event or your own check-in arrived while another home tab was showing).
    private var hasUnmergedActivity = false
    private var refreshCoalescer = RefreshCoalescer()

    // Pagination: by cursor (2026-12-18). The server's `nextCursor` when we
    // have it; else (rows set from a preload) the oldest card's time, which
    // is where a cut page ends.
    private var nextCursor: String?
    private var hasMoreActivities = true
    /// The order the rows on screen came in ("smart" / "recent"): a change
    /// of the phone's toggle refetches
    private var loadedOrder = ActivityFeedPreference.orderParameter
    private var isLoadingMoreActivities = false

    /// A feed row: either one activity, or a group: a burst of activities by
    /// the same actor within an hour, or different people's activity at one
    /// place (Logic/ActivityPlaceGrouping; more than one actor in the group).
    enum FeedItem {
        case single(Activity)
        case group([Activity])
        // An expanded group's member row — rendered indented under its
        // summary header so the burst reads as one nested block
        case groupChild(Activity)
    }

    /// Derived render model for the table. Rebuilt from `activities` in
    /// `regroupActivities()` — never mutated directly.
    private(set) var feedItems: [FeedItem] = []
    /// Groups the user has expanded inline, keyed by the group's first activity id
    private var expandedGroupKeys: Set<String> = []
    /// The page each swipeable group card is on, keyed like `expandedGroupKeys`,
    /// so a reload (a heart, a refresh) doesn't turn it back to the first
    private var groupPageIndex: [String: Int] = [:]
    /// Small bursts as one card you swipe, big ones opening into full cards?
    private var pagesGroups: Bool { ActivityFeedPreference.pagesGroups }
    /// Different people at one place as one card? (needs `pagesGroups`)
    private var groupsByPlace: Bool { ActivityFeedPreference.groupsByPlace }

    /// How a burst is laid out; nil = the stack card with small rows under it
    private func layout(for group: [Activity]) -> ActivityGroupLayout? {
        ActivityGroupLayout.layout(count: group.count, enabled: pagesGroups)
    }

    /// The activity a swipeable group card is showing
    private func currentPage(of group: [Activity]) -> Activity? {
        guard let key = group.first?.id else { return nil }
        return group[ActivityGroupLayout.page(groupPageIndex[key], count: group.count)]
    }

    /// The activity a long-pressed reaction picker is for
    private var currentReactionActivity: Activity?
    /// The group row whose heart was long-pressed (the picker's choice goes
    /// to every activity in it)
    private var currentReactionGroup: [Activity]?

    /// Guards against the same moment-open firing twice. A single activity-row
    /// tap can trigger BOTH `tableView(_:didSelectRowAt:)` (→ `navigateToVideo`)
    /// and the cell's content-tap gesture (→ `navigateToVideoFromActivity`),
    /// which otherwise stacks two "Loading video..." alerts and fires two
    /// detail requests. Reset once the open resolves (present or error).
    private var isOpeningMoment = false
    /// The last activity opened, so one tap reaching both the row and the
    /// cell's gesture opens it once
    private var lastOpened: (id: String, at: Date)?

    // MARK: Lively feed (2026-11-16)

    /// Hero cards and motion on? (the server switch AND this phone's toggle)
    private var isLively: Bool { ActivityFeedPreference.isLively }
    /// Rows that already had their entrance, so scrolling back is quiet
    private var enteredIds: Set<String> = []
    /// Hero rows that already ran their moment (pin drop, settle, fan)
    private var choreographedIds: Set<String> = []
    /// Rows that just arrived live: a bigger entrance and a haptic
    private var arrivalIds: Set<String> = []
    /// Rows entering in the same layout pass are staggered
    private var entranceSlot = 0
    private var entranceSlotReset = false
    /// New rows waiting behind the "N new" pill while the viewer is scrolled down
    var pendingNewActivities: [Activity] = []
    private lazy var newActivityPill: UIButton = {
        let button = UIButton.smallActionButton(title: "New", style: .primary)
        button.setImage(UIImage(systemName: "arrow.up"), for: .normal)
        button.tintColor = .white
        button.semanticContentAttribute = .forceLeftToRight
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 16)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.layer.cornerRadius = 18
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.25
        button.layer.shadowOffset = CGSize(width: 0, height: 3)
        button.layer.shadowRadius = 6
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        button.addTarget(self, action: #selector(showPendingNewActivities), for: .touchUpInside)
        return button
    }()

    let tableView: UITableView = {
        let tableView = UITableView()
        tableView.backgroundColor = Constants.Colors.background
        tableView.separatorStyle = .none
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 120
        tableView.showsVerticalScrollIndicator = true
        tableView.translatesAutoresizingMaskIntoConstraints = false
        return tableView
    }()
    private let statusView = HomeTabStatusView()

    /// Table footer shown while the next page loads
    private let loadMoreIndicatorView: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.background
        view.translatesAutoresizingMaskIntoConstraints = false

        let indicator = UIActivityIndicatorView(style: .medium)
        indicator.color = Constants.Colors.primary
        indicator.translatesAutoresizingMaskIntoConstraints = false
        indicator.startAnimating()

        view.addSubview(indicator)
        NSLayoutConstraint.activate([
            indicator.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            indicator.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            view.heightAnchor.constraint(equalToConstant: 60)
        ])
        return view
    }()

    // The host's segment switch drives loading; nothing loads on its own.
    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    // MARK: Reels for You (Wes, 2026-12-15)

    /// The bar at the top: "Reels for You" in Activity, "Back to Activity"
    /// in the reels. Hidden (and its space gone) when switched off.
    private let reelsBar = ReelsBarView()
    private lazy var reelsViewController = ReelsForYouViewController()
    private var showingReels = false
    /// The reels are borrowed by the full-screen view: Activity's own
    /// appearance hooks leave them alone until they come back
    private weak var reelsFullScreen: ReelsFullScreenViewController?
    private var reelsAreFullScreen: Bool { reelsFullScreen != nil }
    private var reelsSetUp = false
    private var appliedHomeDefault = false
    private var wantsFullScreenForSharedReel = false
    /// Bar row height: 0 when the switch is off, so Activity is exactly as before
    private var reelsBarHeight: NSLayoutConstraint?
    private var reelsBarTop: NSLayoutConstraint?
    /// Room between the reels bar and the first card
    private var reelsBarGap: NSLayoutConstraint?
    /// The bar's subtitle ("Coffee · Fishing · Comedy · and 3 more")
    private var reelInterestTitles: [String] = []

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Constants.Colors.background
        view.addSubview(tableView)
        view.addSubview(statusView)
        reelsBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(reelsBar)
        reelsBarTop = reelsBar.topAnchor.constraint(equalTo: view.topAnchor, constant: 8)
        reelsBarHeight = reelsBar.heightAnchor.constraint(equalToConstant: 52)
        NSLayoutConstraint.activate([
            reelsBarTop!, reelsBarHeight!,
            reelsBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            reelsBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            reelsBarGapConstraint(),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            statusView.topAnchor.constraint(equalTo: view.topAnchor),
            statusView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            statusView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            statusView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(ActivityFeedCell.self, forCellReuseIdentifier: ActivityFeedCell.identifier)
        tableView.register(ActivityHeroCell.self, forCellReuseIdentifier: ActivityHeroCell.identifier)
        tableView.prefetchDataSource = self
        view.addSubview(newActivityPill)
        NSLayoutConstraint.activate([
            newActivityPill.topAnchor.constraint(equalTo: tableView.topAnchor, constant: 10),
            newActivityPill.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            newActivityPill.heightAnchor.constraint(equalToConstant: 36)
        ])
        // The phone's toggle flipped in Settings: the rows change shape at once
        NotificationCenter.default.addObserver(self, selector: #selector(livelinessChanged), name: ActivityFeedPreference.changed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(feedMutesChanged), name: FeedPreferencesService.changed, object: nil)
        setUpReels()

        // Listen for moment deletion to drop its activity rows
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleMomentDeleted(_:)),
            name: .momentDeleted,
            object: nil
        )

        // Your own check-in goes on the feed straight away (Wes, 2026-11-11:
        // Sal checked in twice at Pete & Elda's because the first never showed).
        // The server writes the feed row before it answers, so merging the
        // newest rows now finds it; the live SSE echo is only a backup.
        // Same for a moment you post (the server writes its row before answering)
        for name in [Notification.Name.checkInCreated, .momentUploaded] {
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleOwnActivityPosted),
                name: name,
                object: nil
            )
        }
    }

    @objc private func handleOwnActivityPosted() {
        noteNewActivity()
    }

    /// An unmute in Settings › Muted in Activity: the feed is off screen, so
    /// load it afresh for when it's back. (A mute from a card here already
    /// took its rows out, on screen.)
    @objc private func feedMutesChanged() {
        guard view.window == nil, !activities.isEmpty else { return }
        fetchActivities()
    }

    @objc private func livelinessChanged() {
        // "One card per place" changes what the server sends: ask again
        if loadedOrder != ActivityFeedPreference.orderParameter, !activities.isEmpty {
            loadedOrder = ActivityFeedPreference.orderParameter
            fetchActivities()
            return
        }
        regroupActivities() // the grouped-pages switch changes which rows exist
        enteredIds.removeAll()
        choreographedIds.removeAll()
        pauseAllClips()
        tableView.reloadData()
    }

    /// Something new is on the server's feed: merge it now if this tab is the
    /// selected one, otherwise when it next shows.
    func noteNewActivity() {
        if isActiveTab {
            refreshWithNewItems()
        } else {
            hasUnmergedActivity = true
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: - HomeContentTab

    func tabDidBecomeVisible() {
        reclaimOrphanedReels()
        // Their choice of what Home opens on, once per launch (Wes, 2026-12-17:
        // "the home page would then start with the reels and the user could
        // tap the small bar to swap to their network activity")
        applyHomeDefaultOnce()
        scheduleReelsPrewarm()
        // The server's switch may have changed since (config refreshes every 30 min)
        reelsSwitchChanged()
        tableView.isHidden = showingReels
        if !reelsAreFullScreen { reelsViewController.setActive(showingReels) }
        // Load activities if needed
        if activities.isEmpty {
            fetchActivities()
        } else if hasUnmergedActivity {
            refreshWithNewItems()
        }
    }

    /// Runs the first time Activity is really on screen. At launch the home
    /// screen marks this tab active without calling `tabDidBecomeVisible`, so
    /// `viewDidAppear` asks too.
    private func applyHomeDefaultOnce() {
        // Only when Activity is really on screen: a launch that lands somewhere
        // else (a push, a link, another tab) must not start a reel underneath
        guard !appliedHomeDefault, isActiveTab, isViewLoaded, reelsSetUp, view.window != nil else { return }
        appliedHomeDefault = true
        if ReelsForYouPreference.startsHomeOnReels, !showingReels { showReels(true) }
    }

    func tabWillHide() {
        pauseAllClips()
        if !reelsAreFullScreen { reelsViewController.setActive(false) }
    }

    // Back from a place opened from a reel (a push, not a tab switch)
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        reclaimOrphanedReels()
        applyHomeDefaultOnce()
        expandForSharedReelIfReady()
        if showingReels && isActiveTab && !reelsAreFullScreen { reelsViewController.setActive(true) }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if !reelsAreFullScreen { reelsViewController.setActive(false) }
    }

    /// The host's own pause (leaving Home, a full-screen cover)
    func pauseReels() {
        if !reelsAreFullScreen { reelsViewController.setActive(false) }
    }

    // MARK: - Reels for You

    private func setUpReels() {
        reelsSetUp = true
        embedReels(hidden: true)
        reelsBar.onOpen = { [weak self] in self?.showReels(true) }
        reelsBar.onBack = { [weak self] in self?.showReels(false) }
        reelsBar.onModify = { [weak self] in self?.reelsViewController.presentInterestsSheet() }
        reelsBar.onExpand = { [weak self] in self?.expandReels() }
        reelsBar.onLiked = { [weak self] in self?.reelsViewController.presentLikedReels() }
        reelsBar.onNetworkShared = { [weak self] in self?.reelsViewController.presentNetworkShared() }
        reelsBar.homeOpensOnReels = { ReelsForYouPreference.opensHomeOnReels }
        reelsBar.onSetHomeDefault = { [weak self] reels in
            self?.reelsViewController.setHomeFirst(reels)
            self?.applyReelsBar()   // the back arrow follows the Home view
            AnalyticsService.shared.logEvent("reels_home_default", parameters: ["reels": reels ? "1" : "0"])
        }
        reelsViewController.onInterestsChanged = { [weak self] interests in
            // The account's choice of what Home opens on; this phone keeps a copy for launch
            if let homeFirst = interests.homeFirst { ReelsForYouPreference.opensHomeOnReels = homeFirst }
            self?.reelInterestTitles = interests.pickedTitles
            self?.applyReelsBar()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(reelsSwitchChanged),
                                               name: ReelsForYouPreference.changed, object: nil)
        applyReelsBar()
        // The bar names your interests; fetch them quietly (no reels load yet)
        if ReelsForYouPreference.isOn { reelsViewController.loadInterests() }
        scheduleReelsPrewarm()
    }

    /// The reels as a rounded card under the bar (Activity's own slot)
    private func embedReels(hidden: Bool) {
        addChild(reelsViewController)
        reelsViewController.view.translatesAutoresizingMaskIntoConstraints = false
        reelsViewController.view.isHidden = hidden
        view.addSubview(reelsViewController.view)
        NSLayoutConstraint.activate([
            reelsViewController.view.topAnchor.constraint(equalTo: reelsBar.bottomAnchor, constant: 8),
            reelsViewController.view.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            reelsViewController.view.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),
            reelsViewController.view.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8)
        ])
        reelsViewController.didMove(toParent: self)
    }

    /// The full-screen cover went away without its X (something else
    /// dismissed it): take the reels back so Activity never shows a hole.
    private func reclaimOrphanedReels() {
        guard reelsSetUp, !reelsAreFullScreen, reelsViewController.parent !== self else { return }
        reelsViewController.setFullScreen(false)
        reelsViewController.willMove(toParent: nil)
        reelsViewController.view.removeFromSuperview()
        reelsViewController.removeFromParent()
        embedReels(hidden: !showingReels)
    }

    /// Full screen (Wes, 2026-12-15): the same reels, same clip, move into a
    /// full-screen cover; X hands them back here, still on the clip they
    /// reached.
    /// Runs once Activity is on screen (a link can arrive before it is).
    private func expandForSharedReelIfReady() {
        guard wantsFullScreenForSharedReel, isActiveTab, view.window != nil else { return }
        guard presentedViewController == nil, (parent ?? self).presentedViewController == nil else { return }
        wantsFullScreenForSharedReel = false
        expandReels()
    }

    private func expandReels() {
        guard showingReels, !reelsAreFullScreen, presentedViewController == nil else { return }
        reelsViewController.setActive(false)
        reelsViewController.willMove(toParent: nil)
        reelsViewController.view.removeFromSuperview()
        reelsViewController.removeFromParent()
        let fullScreen = ReelsFullScreenViewController(reels: reelsViewController)
        reelsFullScreen = fullScreen
        fullScreen.onClose = { [weak self, weak fullScreen] in
            guard let self else { return }
            fullScreen?.releaseReels()
            self.reelsFullScreen = nil
            self.embedReels(hidden: !self.showingReels)
            self.reelsViewController.setActive(self.showingReels && self.isActiveTab)
        }
        let nav = UINavigationController(rootViewController: fullScreen)
        nav.modalPresentationStyle = .fullScreen
        nav.modalTransitionStyle = .crossDissolve
        let presenter = parent ?? self
        presenter.present(nav, animated: true)
        AnalyticsService.shared.logEvent("reels_fullscreen_opened", parameters: [:])
    }

    /// Home re-tap: back to the Activity cards from the reels.
    func closeReels() {
        guard isViewLoaded, showingReels, !reelsAreFullScreen else { return }
        showReels(false)
    }

    /// The weekly email's "Watch them all" (/app/reels/shared): the reels,
    /// with Shared by your network over them (DeepLinkCoordinator).
    func openNetworkSharedReels() {
        loadViewIfNeeded()
        guard reelsSetUp else {
            // Reels for You is off on this phone: the list still opens, and a
            // reel opens in its own app
            let list = SharedReelsNetworkViewController()
            list.onOpen = { reels, index in
                guard reels.indices.contains(index), let url = URL(string: reels[index].url) else { return }
                UIApplication.shared.open(url)
            }
            present(UINavigationController(rootViewController: list), animated: true)
            return
        }
        if !showingReels { showReels(true) }
        DispatchQueue.main.async { [weak self] in self?.reelsViewController.presentNetworkShared() }
    }

    /// A shared reel link: the reels open on that clip (DeepLinkCoordinator).
    func openSharedReel(videoId: String, fromUserId: String?) {
        loadViewIfNeeded()
        guard reelsSetUp else { return }
        reelsViewController.showSharedClip(videoId: videoId, fromUserId: fromUserId)
        if !showingReels { showReels(true) }
        // A reel someone sent opens full screen, not in the slot under the bar
        // (Wes, 2026-12-17: "open the reel in the full window view")
        wantsFullScreenForSharedReel = true
        DispatchQueue.main.async { [weak self] in self?.expandForSharedReelIfReady() }
    }

    /// The reels get their first clips ready a moment after Activity shows
    /// (after the feed's own load), so tapping Reels for You plays at once
    /// (Wes, 2026-12-15: "keep a buffer … even before the user ever taps").
    private func scheduleReelsPrewarm() {
        guard reelsSetUp, ReelsForYouPreference.isOn, !showingReels else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
            guard let self, self.isActiveTab, ReelsForYouPreference.isOn, !self.showingReels else { return }
            self.reelsViewController.prewarm()
        }
    }

    @objc private func reelsSwitchChanged() {
        if !ReelsForYouPreference.isOn && showingReels { showReels(false) }
        applyReelsBar()
    }

    private func reelsBarGapConstraint() -> NSLayoutConstraint {
        let gap = tableView.topAnchor.constraint(equalTo: reelsBar.bottomAnchor, constant: 0)
        reelsBarGap = gap
        return gap
    }

    private func applyReelsBar() {
        let state = ReelBarState.make(isOn: ReelsForYouPreference.isOn, showingReels: showingReels,
                                      interestTitles: reelInterestTitles, switcher: ReelsForYouPreference.usesSwitcher,
                                      homeOpensOnReels: ReelsForYouPreference.opensHomeOnReels)
        reelsBar.apply(state)
        let on = state != .off
        reelsBarHeight?.constant = ReelsBarView.height(for: state)
        // A little more room under the Activity / Moments / Locals / Widgets bar (Wes, 2026-12-15)
        reelsBarTop?.constant = on ? 16 : 8
        reelsBarGap?.constant = on ? 10 : 0
    }

    private func showReels(_ show: Bool) {
        guard show != showingReels else { return }
        showingReels = show
        applyReelsBar()
        if show {
            pauseAllClips()
            // The whole video in view: the page scrolls up to the tab area (Wes, 2026-12-15)
            host?.pinContentTabToTop()
        }
        tableView.isHidden = show
        newActivityPill.alpha = show ? 0 : 1
        reelsViewController.view.isHidden = !show
        reelsViewController.setActive(show && isActiveTab)
        AnalyticsService.shared.logEvent(show ? "reels_opened" : "reels_closed", parameters: [:])
    }

    func refreshTab() {
        // Pull to refresh: every row gets its entrance and its moment again
        enteredIds.removeAll()
        choreographedIds.removeAll()
        fetchActivities()
    }

    /// Tab-bar Home re-tap: the table scrolls independently of the outer
    /// scroll view, so reset it too when it's on screen.
    func scrollToTop() {
        guard isActiveTab, !tableView.isHidden, tableView.window != nil else { return }
        tableView.setContentOffset(CGPoint(x: 0, y: -tableView.contentInset.top), animated: true)
    }

    /// `activities` were set from outside (preload / initial load) — show them.
    func showLoadedActivities() {
        // Rows from a preload: page on from their oldest card
        nextCursor = nil
        hasMoreActivities = true
        loadedOrder = ActivityFeedPreference.orderParameter
        tableView.reloadData()
        statusView.isLoading = false
        statusView.message = nil
    }

    /// Drops every row by `userId` (the user just blocked them); the host
    /// refetches for the server's answer.
    func removeActivities(by userId: String) {
        activities.removeAll { $0.actorId == userId }
        tableView.reloadData()
    }

    // MARK: - Loading

    func fetchActivities(loadMore: Bool = false, completion: ((Bool) -> Void)? = nil) {
        guard !isLoadingActivities && !isLoadingMoreActivities else {
            Logger.debug("🔄 Already loading activities, skipping...")
            completion?(false)
            return
        }

        // Don't load more if we've reached the end
        if loadMore && !hasMoreActivities {
            Logger.debug("📊 No more activities to load")
            completion?(false)
            return
        }

        Logger.debug("📊 Starting to fetch activities... (loadMore: \(loadMore))")

        // Notification prompt on first feed view. Its banner is added to the
        // presenter's view, so present from the home (parent), not this
        // 600pt tab slot.
        if !loadMore && activities.isEmpty {
            NotificationPromptManager.shared.checkAndPromptIfNeeded(in: parent ?? self, context: .activityFeed)
        }

        if loadMore {
            isLoadingMoreActivities = true
            tableView.tableFooterView = loadMoreIndicatorView
        } else {
            isLoadingActivities = true
            statusView.isLoading = true

            // Hide the table view while loading initial activities
            if activities.isEmpty {
                tableView.isHidden = true
            }
            nextCursor = nil // Fresh load starts at the top
            hasMoreActivities = true
            hasUnmergedActivity = false
        }

        let cursor = loadMore ? (nextCursor ?? oldestCardCursor()) : nil
        let order = ActivityFeedPreference.orderParameter

        ActivityService.shared.getNetworkActivities(limit: 20, cursor: cursor) { [weak self] result in
            guard let self = self else { return }
            DispatchQueue.main.async {
                if loadMore {
                    self.isLoadingMoreActivities = false
                } else {
                    self.isLoadingActivities = false
                    self.statusView.isLoading = false
                }

                switch result {
                case .success(let response):
                    Logger.debug("✅ Successfully fetched \(response.activities.count) activities")

                    if loadMore {
                        // Append to existing activities, skipping any already
                        // shown (a live row can also arrive by a page), and any
                        // card a newer visit on screen already stands for
                        let existingIds = Set(self.activities.map { $0.id })
                        let foldedOnScreen = Set(self.activities.flatMap { $0.metadata?.visitChain?.activityIds ?? [] })
                        let newActivities = response.activities.filter { !existingIds.contains($0.id) && !foldedOnScreen.contains($0.id) }
                        self.activities.append(contentsOf: newActivities)
                    } else {
                        self.activities = response.activities
                        self.loadedOrder = order
                    }

                    // Update pagination state
                    self.nextCursor = response.nextCursor
                    self.hasMoreActivities = response.hasMore && (response.nextCursor != nil || response.activities.count > 0)
                    Logger.debug("📊 Total activities: \(self.activities.count), hasMore: \(response.hasMore)")

                    self.updateActivityFeed()

                case .failure(let error):
                    Logger.debug("❌ Error fetching activities: \(error)")
                    if !loadMore {
                        self.activities = []
                        self.updateActivityFeed()
                    }
                }

                self.host?.endRefreshing()
                completion?(true)
            }
        }
    }

    /// Smart refresh for SSE events: fetch only the newest activities and
    /// merge, so scroll position survives. Also prunes rows deleted
    /// server-side.
    func refreshWithNewItems() {
        hasUnmergedActivity = false
        // If we don't have any activities yet, do a full load
        if activities.isEmpty {
            fetchActivities()
            return
        }

        // A burst of live events folds into one fetch plus one follow-up
        guard refreshCoalescer.request() else { return }
        fetchNewestActivities()
    }

    /// Where the next page starts when the server's cursor isn't known (rows
    /// set from a preload): a page is cut at its oldest card
    private func oldestCardCursor() -> String? {
        guard let oldest = activities.map(\.timestamp).min() else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: oldest)
    }

    private func fetchNewestActivities() {
        ActivityService.shared.getNetworkActivities(limit: 5) { [weak self] result in
            guard let self = self else { return }
            DispatchQueue.main.async {
                defer {
                    // Events arrived while this ran: one more fetch covers them all
                    if self.refreshCoalescer.finish() { self.fetchNewestActivities() }
                }
                switch result {
                case .success(let response):
                    let newActivities = response.activities
                    // What changed, and whether the viewer is at the top
                    // (Logic/ActivityRefreshPlan): new rows slide in at the top,
                    // or wait behind a pill when they're scrolled down
                    let held = self.activities + self.pendingNewActivities
                    // A fresh card for a place stands for that person's older
                    // visits there: their card on screen leaves (2026-12-18)
                    let folded = Set(newActivities.flatMap { card in (card.metadata?.visitChain?.activityIds ?? []).filter { $0 != card.id } })
                    let plan = ActivityRefreshPlan.plan(
                        current: held.map { ($0.id, $0.timestamp) },
                        fresh: newActivities.map { ($0.id, $0.timestamp) },
                        atTop: self.isAtTop,
                        coversSince: response.coversSince,
                        folded: folded)
                    guard case .changed(let addedIds, let removedIds, let atTop) = plan else { return }
                    let addedActivities = newActivities.filter { addedIds.contains($0.id) }
                    if !removedIds.isEmpty {
                        self.activities.removeAll { removedIds.contains($0.id) }
                        self.pendingNewActivities.removeAll { removedIds.contains($0.id) }
                    }
                    Logger.info("SSE feed refresh: +\(addedActivities.count) new, -\(removedIds.count) stale, atTop \(atTop)")
                    if addedActivities.isEmpty || atTop || !self.isLively {
                        self.insertAtTop(addedActivities + self.pendingNewActivities, live: true)
                        self.pendingNewActivities = []
                        self.setNewActivityPillVisible(false)
                    } else {
                        // Scrolled down: hold them, say so
                        self.pendingNewActivities.insert(contentsOf: addedActivities, at: 0)
                        self.newActivityPill.setTitle(ActivityRefreshPlan.pillTitle(count: self.pendingNewActivities.count), for: .normal)
                        self.setNewActivityPillVisible(true)
                        if !removedIds.isEmpty { self.updateActivityFeed() }
                    }

                case .failure(let error):
                    Logger.error("Failed to fetch new activities via SSE: \(error)")
                }
            }
        }
    }

    private var isAtTop: Bool { tableView.contentOffset.y <= tableView.contentInset.top + 40 }

    /// New rows at the top. Live arrivals slide in (and the first one has its
    /// moment with a haptic); when grouping folds them into existing rows the
    /// table reloads instead.
    private func insertAtTop(_ added: [Activity], live: Bool) {
        guard !added.isEmpty else { updateActivityFeed(); return }
        // Rows the table is showing right now. `activities`' didSet regroups
        // feedItems on EVERY change, so feedItems can be ahead of the screen:
        // a refresh that dropped stale rows did, and animating inserts from
        // that count crashed (UITableView invalid batch updates, 2026-12-03).
        // Only animate when the table shows exactly `before`; else reload.
        let shownRows = tableView.numberOfRows(inSection: 0)
        let before = feedItems
        activities.insert(contentsOf: added, at: 0)
        resolveMissingActivityActors()
        regroupActivities()
        let after = feedItems
        let inserted = after.count - before.count
        let samePrefixTail = inserted > 0 && inserted <= after.count
            && zip(after.dropFirst(inserted), before).allSatisfy { Self.rowKey($0) == Self.rowKey($1) }
        guard shownRows == before.count, isLively, live, samePrefixTail, isActiveTab, !tableView.isHidden, tableView.window != nil else {
            updateActivityFeed()
            return
        }
        added.forEach { arrivalIds.insert($0.id) }
        for row in after.prefix(inserted) { arrivalIds.insert(Self.rowKey(row)) }
        statusView.message = nil
        tableView.performBatchUpdates {
            tableView.insertRows(at: (0..<inserted).map { IndexPath(row: $0, section: 0) }, with: .top)
        } completion: { [weak self] _ in
            self?.host?.layoutContentIfNeeded()
            self?.focusClip()
        }
        if ActivityFeedPreference.animates { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    }

    @objc private func showPendingNewActivities() {
        let pending = pendingNewActivities
        pendingNewActivities = []
        setNewActivityPillVisible(false)
        tableView.setContentOffset(CGPoint(x: 0, y: -tableView.contentInset.top), animated: false)
        insertAtTop(pending, live: true)
    }

    private func setNewActivityPillVisible(_ visible: Bool) {
        guard newActivityPill.isHidden == visible else { return }
        if visible {
            newActivityPill.alpha = 0
            newActivityPill.isHidden = false
            view.bringSubviewToFront(newActivityPill)
            UIView.animate(withDuration: 0.25) { self.newActivityPill.alpha = 1 }
        } else {
            UIView.animate(withDuration: 0.2, animations: { self.newActivityPill.alpha = 0 }) { _ in
                self.newActivityPill.isHidden = true
            }
        }
    }

    /// One key per row, for the entrance and choreography bookkeeping
    static func rowKey(_ item: FeedItem) -> String {
        switch item {
        case .single(let a): return a.id
        case .group(let g): return "group-" + (g.first?.id ?? "")
        case .groupChild(let a): return "child-" + a.id
        }
    }

    /// Which look a row gets (Logic/ActivityRowStyle)
    private func style(for item: FeedItem) -> ActivityRowStyle {
        switch item {
        case .single(let a): return ActivityRowStyle.style(single: a, enabled: isLively)
        case .groupChild(let a):
            // Under a big burst the activities open as full cards, not small rows
            return ActivityRowStyle.style(single: a, enabled: isLively, inGroup: !pagesGroups)
        case .group(let g):
            switch layout(for: g) {
            case .pages:
                // The card of whichever activity the group is turned to
                return currentPage(of: g).map { ActivityRowStyle.style(single: $0, enabled: isLively) } ?? .compact
            case .expandable where expandedGroupKeys.contains(g[0].id):
                // Open: a thin summary row above its full-size cards
                return .compact
            default:
                return ActivityRowStyle.style(group: g, enabled: isLively)
            }
        }
    }

    // MARK: Clips: one loops at a time, the one nearest the middle

    private func focusClip() {
        guard isActiveTab, !tableView.isHidden else { return pauseAllClips() }
        let visible = (tableView.indexPathsForVisibleRows ?? []).compactMap { path -> (row: Int, midY: CGFloat, cell: ActivityHeroCell)? in
            guard let cell = tableView.cellForRow(at: path) as? ActivityHeroCell, cell.hasClip else { return nil }
            return (path.row, tableView.rectForRow(at: path).midY, cell)
        }
        let focused = ActivityClipFocus.focusedRow(rows: visible.map { ($0.row, $0.midY) }, visibleMidY: tableView.bounds.midY)
        for entry in visible {
            if entry.row == focused { entry.cell.playClip() } else { entry.cell.pauseClip() }
        }
    }

    private func pauseAllClips() {
        for cell in tableView.visibleCells { (cell as? ActivityHeroCell)?.pauseClip() }
    }

    func updateActivityFeed() {
        resolveMissingActivityActors()
        regroupActivities()
        isLoadingActivities = false
        statusView.isLoading = false

        // Only show the table if this is the visible tab
        if isActiveTab {
            tableView.isHidden = false
        }

        // Update empty state
        statusView.message = activities.isEmpty
            ? "When people you follow save places, check in or post, it shows up here."
            : nil
        if activities.isEmpty {
            statusView.setAction("Find people to follow") { [weak self] in
                AnalyticsService.shared.logEvent("empty_activity_find_people", parameters: [:])
                self?.tabBarController?.selectedIndex = 1
            }
        }

        // Update table footer for loading more
        if isLoadingMoreActivities && hasMoreActivities {
            tableView.tableFooterView = loadMoreIndicatorView
        } else if !hasMoreActivities && !activities.isEmpty {
            // The end of the feed is never the end (2026-11-02)
            tableView.tableFooterView = ListEndFooterView(
                text: "You're all caught up. Follow more people to see more here.",
                step: .findPeople, surface: "activity_end") { [weak self] in
                    self?.tabBarController?.selectedIndex = 1
                }
        } else {
            tableView.tableFooterView = nil
        }

        tableView.reloadData()
        host?.layoutContentIfNeeded()
        fillViewportIfNeeded()
        DispatchQueue.main.async { [weak self] in self?.focusClip() }
    }

    /// Patches actorless feed rows from users the app already knows: the
    /// signed-in user first (your own activity must NEVER render anonymous),
    /// then actors carried by other rows in the same feed. Rows that still
    /// can't be resolved keep actor nil and render name-less rather than
    /// showing a wrong identity.
    private func resolveMissingActivityActors() {
        guard activities.contains(where: { $0.actor == nil }) else { return }

        var knownActors: [String: User] = [:]
        for activity in activities {
            if let actor = activity.actor {
                knownActors[activity.actorId] = actor
            }
        }

        let me = AuthService.shared.currentUser

        activities = activities.map { activity in
            guard activity.actor == nil else { return activity }
            if let me = me, IDNormalizer.isSameUser(activity.actorId, me.id) {
                return activity.withActor(me)
            }
            if let known = knownActors[activity.actorId] {
                return activity.withActor(known)
            }
            return activity
        }
    }

    /// Grouping can collapse an entire fetched page into a single row (e.g. one
    /// actor bulk-adding many places), leaving too few rows to scroll — so the
    /// scroll-triggered load-more never fires and the rest of the history never
    /// loads. Auto-load the next page until there's enough to fill the viewport
    /// (capped so a huge single-actor import can't loop).
    private func fillViewportIfNeeded() {
        guard isActiveTab,
              feedItems.count < 8,
              hasMoreActivities,
              !isLoadingActivities,
              !isLoadingMoreActivities,
              activities.count < 300 else { return }
        // Launch paths populate `activities` without a cursor: the next page
        // is anchored to the oldest card loaded (oldestCardCursor)
        fetchActivities(loadMore: true)
    }

    @objc private func handleMomentDeleted(_ notification: Notification) {
        guard let videoId = notification.userInfo?["videoId"] as? String else { return }
        Logger.debug("📢 Received MomentDeleted notification for video: \(videoId)")

        let before = activities.count
        activities.removeAll { $0.targetType == "place_video" && $0.targetId == videoId }
        guard activities.count < before else { return }
        Logger.debug("✅ Removed \(before - activities.count) activity(ies) for the deleted moment")

        // Rows are derived from the grouped feed, so re-render rather than
        // deleting by index; the hidden table stays in sync with the shrunk
        // data source so it can't crash when shown again
        tableView.reloadData()
        statusView.message = activities.isEmpty ? "No recent activity from your network" : nil
    }

    // MARK: - Grouping

    /// Only check-ins stay ungrouped. Place-adds DO group: a burst of
    /// same-actor adds (e.g. someone importing many places at once) would
    /// otherwise flood the feed — the exact case grouping exists to collapse.
    static func isStandaloneActivity(_ activity: Activity) -> Bool {
        activity.type == .checkIn
    }

    /// Collapses consecutive same-actor activities (rolling 60-minute window)
    /// into groups of ≥2. Standalone rows interleaved in a burst don't break
    /// the surrounding group: the group is inserted back at the position of
    /// its newest member.
    ///
    /// `pagesSmallGroups`: a burst small enough to swipe through never opens
    /// rows under itself, whatever `expandedKeys` remembers.
    ///
    /// `placeGroups` (Logic/ActivityPlaceGrouping, keyed by the id of the
    /// group's first row in the feed): different people at one place. They
    /// are taken out first: the group's row goes where its first member is
    /// (like a check-in, it doesn't break a burst around it), its other
    /// members are skipped, and the same-actor bursts are made from what
    /// remains. Every activity is in exactly one row. Empty = today's feed.
    static func group(_ activities: [Activity], expandedKeys: Set<String>, pagesSmallGroups: Bool = false,
                      placeGroups: [String: [Activity]] = [:]) -> [FeedItem] {
        var items: [FeedItem] = []
        var pendingGroup: [Activity] = []
        var pendingStartIndex: Int?
        let inPlaceGroup = Set(placeGroups.values.flatMap { $0.map(\.id) })

        /// A group's row, and its members under it when it is open
        func rows(for group: [Activity]) -> [FeedItem] {
            var groupRows: [FeedItem] = [.group(group)]
            let paged = ActivityGroupLayout.layout(count: group.count, enabled: pagesSmallGroups) == .pages
            if expandedKeys.contains(group[0].id), !paged {
                groupRows.append(contentsOf: group.map { .groupChild($0) })
            }
            return groupRows
        }

        func flushGroup() {
            guard !pendingGroup.isEmpty else { return }
            let insertAt = min(pendingStartIndex ?? items.count, items.count)
            if pendingGroup.count >= 2 {
                items.insert(contentsOf: rows(for: pendingGroup), at: insertAt)
            } else {
                items.insert(.single(pendingGroup[0]), at: insertAt)
            }
            pendingGroup = []
            pendingStartIndex = nil
        }

        for activity in activities {
            if let shared = placeGroups[activity.id], shared.count >= 2 {
                items.append(contentsOf: rows(for: shared))
                continue
            }
            if inPlaceGroup.contains(activity.id) { continue }
            if isStandaloneActivity(activity) {
                items.append(.single(activity))
                continue
            }
            if let last = pendingGroup.last {
                // Feed is newest-first: `activity` is older than `last`
                let sameActor = activity.actorId == pendingGroup[0].actorId
                let withinWindow = last.timestamp.timeIntervalSince(activity.timestamp) <= 3600
                if sameActor && withinWindow {
                    pendingGroup.append(activity)
                    continue
                }
                flushGroup()
            }
            pendingStartIndex = items.count
            pendingGroup.append(activity)
        }
        flushGroup()
        return items
    }

    /// Upload row id → who liked that photo (their like rows folded away)
    private(set) var photoLikers: [String: [String]] = [:]

    private func regroupActivities() {
        // One card per photo: likes of an upload on the feed fold into its card
        let me = AuthService.shared.currentUser?.id
        let folding = PhotoLikeFolding.fold(activities.map { a in
            let kind: PhotoLikeFolding.Row.Kind = a.type == .photoUploaded ? .upload : (a.type == .globalPlaceLiked ? .like : .other)
            return PhotoLikeFolding.Row(id: a.id, kind: kind, photo: a.metadata?.placePhoto, actorName: a.actorId == me ? "you" : (a.actor?.displayName ?? "Someone"))
        })
        photoLikers = folding.likers
        let shown = folding.hiddenIds.isEmpty ? activities : activities.filter { !folding.hiddenIds.contains($0.id) }
        // Different people at one place share a card (Logic/ActivityPlaceGrouping)
        let placeGroups = groupsByPlace ? ActivityPlaceGrouping.placeGroups(in: shown) : [:]
        feedItems = Self.group(shown, expandedKeys: expandedGroupKeys, pagesSmallGroups: pagesGroups, placeGroups: placeGroups)
    }

    private func feedItem(at row: Int) -> FeedItem? {
        row < feedItems.count ? feedItems[row] : nil
    }

    /// The single activity backing a row, or nil for group summary rows
    private func singleActivity(at row: Int) -> Activity? {
        switch feedItem(at: row) {
        case .single(let activity), .groupChild(let activity):
            return activity
        default:
            return nil
        }
    }

    private func toggleActivityGroup(withKey key: String) {
        let expanding = !expandedGroupKeys.contains(key)
        if expanding {
            expandedGroupKeys.insert(key)
        } else {
            expandedGroupKeys.remove(key)
        }

        // Animate the member rows in/out under their header so it's obvious
        // what the tap revealed (vs. the untouched rows below the group)
        let shownRows = tableView.numberOfRows(inSection: 0) // see insertAtTop
        let itemsBefore = feedItems
        regroupActivities()
        func headerIndex(in items: [FeedItem]) -> Int? {
            items.firstIndex {
                if case .group(let g) = $0 { return g.first?.id == key }
                return false
            }
        }
        guard shownRows == itemsBefore.count,
              let header = headerIndex(in: feedItems),
              headerIndex(in: itemsBefore) == header,
              case .group(let group) = feedItems[header] else {
            tableView.reloadData()
            return
        }
        let headerPath = IndexPath(row: header, section: 0)
        let childPaths = (1...group.count).map { IndexPath(row: header + $0, section: 0) }
        // With full-size cards under it the header changes shape (stack card
        // ⇄ thin summary row), so it reloads in the same pass as its rows
        let headerChangesShape = pagesGroups
        tableView.performBatchUpdates {
            if expanding {
                tableView.insertRows(at: childPaths, with: .fade)
            } else {
                tableView.deleteRows(at: childPaths, with: .fade)
            }
            if headerChangesShape { tableView.reloadRows(at: [headerPath], with: .fade) }
        } completion: { [weak self] _ in
            guard let self, expanding else { return }
            self.revealExpandedGroup(header: headerPath, children: childPaths)
        }
        // Refresh the header's "Show all / Show less" state
        if !headerChangesShape { tableView.reloadRows(at: [headerPath], with: .none) }
        if !expanding, !(tableView.indexPathsForVisibleRows ?? []).contains(headerPath) {
            // Collapsing from far down the list: bring the group's header back
            tableView.scrollToRow(at: headerPath, at: .top, animated: true)
        }
    }

    /// After a group opens, scroll so its activities are on screen, then
    /// briefly tint them so the tap visibly did something (Wes, 2026-11-05).
    ///
    /// The header used to go to the top — but a group with a photo is a card
    /// about as tall as the feed, so its activities opened below the fold and
    /// the tap looked like it did nothing (Wes, 2026-11-24). Now the first
    /// activity sits just under the header's caption (who did what, and
    /// "Show less"), which stays in view above it.
    private func revealExpandedGroup(header: IndexPath, children: [IndexPath]) {
        guard header.row < tableView.numberOfRows(inSection: 0),
              let first = children.first, first.row < tableView.numberOfRows(inSection: 0) else { return }
        tableView.layoutIfNeeded()
        let offsetY = Self.revealOffset(
            headerRect: tableView.rectForRow(at: header),
            firstChildMinY: tableView.rectForRow(at: first).minY,
            contentHeight: tableView.contentSize.height,
            visibleHeight: tableView.bounds.height,
            insets: tableView.adjustedContentInset
        )
        tableView.setContentOffset(CGPoint(x: tableView.contentOffset.x, y: offsetY), animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            guard let self else { return }
            children.forEach { (self.tableView.cellForRow(at: $0) as? ActivityFeedCell)?.flashReveal() }
        }
    }

    /// How much of an opened group's header stays above its first activity:
    /// the caption under the photo, not the photo.
    static let revealHeaderPeek: CGFloat = 132

    /// Where to scroll so an opened group's activities show under a peek of
    /// its header, never past either end of the list.
    static func revealOffset(headerRect: CGRect, firstChildMinY: CGFloat, contentHeight: CGFloat,
                             visibleHeight: CGFloat, insets: UIEdgeInsets) -> CGFloat {
        let peek = min(headerRect.height, revealHeaderPeek)
        let wanted = firstChildMinY - peek - insets.top
        let top = -insets.top
        let bottom = max(top, contentHeight + insets.bottom - visibleHeight)
        return min(max(wanted, top), bottom)
    }

    // MARK: - In-place row updates

    /// Drops a feed row whose backing activity no longer exists server-side
    private func removeStaleActivity(id: String) {
        guard activities.contains(where: { $0.id == id }) else { return }
        activities.removeAll { $0.id == id }
        tableView.reloadData()
    }

    /// Applies a reaction toggle to the in-memory feed and reloads the table
    /// without touching scroll position; the next natural feed load brings
    /// the server-computed counts.
    private func applyLocalReaction(activityId: String, emoji: String?, reload: Bool = true) {
        guard let index = activities.firstIndex(where: { $0.id == activityId }) else { return }
        let current = activities[index]

        var count = current.reactionCount ?? 0
        if emoji == nil {
            count = max(0, count - 1)
        } else if current.userReaction == nil {
            count += 1
        } // switching from one emoji to another keeps the count

        // Keep the reaction chips consistent with the toggle
        var summary = current.reactionSummary ?? []
        if let old = current.userReaction, let i = summary.firstIndex(where: { $0.emoji == old }) {
            if summary[i].count <= 1 {
                summary.remove(at: i)
            } else {
                summary[i] = ReactionSummary(emoji: old, count: summary[i].count - 1, users: nil)
            }
        }
        if let emoji = emoji {
            if let i = summary.firstIndex(where: { $0.emoji == emoji }) {
                summary[i] = ReactionSummary(emoji: emoji, count: summary[i].count + 1, users: nil)
            } else {
                summary.append(ReactionSummary(emoji: emoji, count: 1, users: nil))
            }
        }

        activities[index] = current.withReaction(
            userReaction: emoji,
            reactionCount: count,
            reactionSummary: summary.isEmpty ? nil : summary
        )
        if reload { tableView.reloadData() }
    }

    // MARK: - Moment navigation

    /// Fetch the moment, then drop into the inline Moments tab on it. Shared
    /// by the row tap, the cell's content tap and deep links, so one in-flight
    /// guard covers all three.
    func navigateToVideo(withId videoId: String, showsLoading: Bool) {
        // A blank id would hit `GET /videos/` → server 500; a duplicate tap
        // would double-open.
        guard !videoId.isEmpty, !isOpeningMoment else { return }
        isOpeningMoment = true

        let loadingAlert = showsLoading ? AlertPresenter.showLoading(message: "Loading moment...", from: self) : nil

        APIService.shared.request(
            endpoint: "videos/\(videoId)",
            method: .get
        ) { [weak self] (result: Result<PlaceVideoResponse, APIError>) in
            DispatchQueue.main.async {
                let finish = {
                    guard let self = self else { return }
                    self.isOpeningMoment = false
                    switch result {
                    case .success(let response):
                        self.host?.openMomentInMomentsTab(response.data)
                    case .failure(let error):
                        // Prefer the server's friendly, actionable message (e.g.
                        // "You're not connected to X. Send them a connection
                        // request to view this moment.") over a generic string.
                        self.showError(error.serverMessage ?? "Unable to load this moment. Please try again.")
                    }
                }
                if let loadingAlert = loadingAlert {
                    loadingAlert.dismiss(animated: true, completion: finish)
                } else {
                    finish()
                }
            }
        }
    }

    private func navigateToPlaceFromActivity(_ activity: Activity) {
        // For video uploads and check-ins the place is in metadata; otherwise it's the target
        let placeId: String
        if activity.type == .videoUploaded || activity.type == .checkIn {
            placeId = activity.metadata?.placeId ?? ""
        } else {
            placeId = activity.targetId
        }
        guard !placeId.isEmpty else { return }

        PlaceService.shared.fetchPlaceById(id: placeId) { [weak self] (result: Result<Place, Error>) in
            DispatchQueue.main.async {
                switch result {
                case .success(let place):
                    let detailVC = PlaceDetailViewController(place: place)
                    self?.navigationController?.pushViewController(detailVC, animated: true)
                case .failure(let error):
                    Logger.error("❌ Failed to fetch place \(placeId): \(error.localizedDescription)")
                    // Not in any circle we can read (likely): for check-ins and
                    // moments, show a limited place view built from the metadata
                    if activity.type == .checkIn || activity.type == .videoUploaded {
                        let tempPlaceVC = TempPlaceDetailViewController()
                        tempPlaceVC.configure(
                            placeId: placeId,
                            name: activity.targetName,
                            address: activity.metadata?.placeAddress ?? "",
                            latitude: activity.metadata?.latitude,
                            longitude: activity.metadata?.longitude,
                            photo: activity.metadata?.placePhoto,
                            globalPlaceId: activity.metadata?.globalPlaceId
                        )
                        self?.navigationController?.pushViewController(tempPlaceVC, animated: true)
                    } else {
                        self?.showError("Unable to load place details")
                    }
                }
            }
        }
    }

    // MARK: - Delete

    private func confirmDeleteActivity(at indexPath: IndexPath, completion: @escaping (Bool) -> Void) {
        guard let activity = singleActivity(at: indexPath.row) else {
            completion(false)
            return
        }
        confirmDelete(activity, completion: completion)
    }

    func confirmDelete(_ activity: Activity, completion: @escaping (Bool) -> Void) {
        AlertPresenter.showConfirmation(
            title: "Delete Activity",
            message: "Are you sure you want to delete this activity? This action cannot be undone.",
            confirmTitle: "Delete",
            isDestructive: true,
            from: self,
            onConfirm: { [weak self] in self?.deleteActivity(activity, completion: completion) },
            onCancel: { completion(false) }
        )
    }

    private func deleteActivity(_ activity: Activity, completion: @escaping (Bool) -> Void) {
        APIService.shared.request(
            endpoint: "activities/\(activity.id)",
            method: .delete
        ) { [weak self] (result: Result<SimpleAPIResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else {
                    completion(false)
                    return
                }
                switch result {
                case .success:
                    // Remove by id and re-derive the grouped rows (row indexes
                    // don't map 1:1 to activities)
                    self.activities.removeAll { $0.id == activity.id }
                    self.updateActivityFeed()
                    AlertPresenter.showBriefMessage("Activity deleted successfully", from: self)
                    completion(true)
                case .failure(let error):
                    Logger.debug("Failed to delete activity: \(error)")
                    self.showError("Failed to delete activity. Please try again.")
                    completion(false)
                }
            }
        }
    }
}

// MARK: - Table

extension HomeActivityFeedViewController: UITableViewDelegate, UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        feedItems.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        guard let item = feedItem(at: indexPath.row) else {
            return tableView.dequeueReusableCell(withIdentifier: ActivityFeedCell.identifier, for: indexPath)
        }
        // Rows with a picture get the lively card (2026-11-16); the rest, the compact row
        if case .hero(let hero) = style(for: item) {
            let cell = tableView.dequeueReusableCell(withIdentifier: ActivityHeroCell.identifier, for: indexPath) as! ActivityHeroCell
            cell.delegate = self
            // The card's "•••" (on a paged card, for the page on show)
            cell.menuProvider = { [weak self] activity in self?.cardMenu(for: activity) }
            switch item {
            case .single(let activity), .groupChild(let activity):
                cell.configure(activity: activity, hero: hero)
                cell.setLikedBy(PhotoLikeFolding.line(photoLikers[activity.id] ?? []))
            case .group(let groupActivities):
                let key = groupActivities[0].id
                if layout(for: groupActivities) == .pages {
                    cell.pageLikedBy = { [weak self] page in PhotoLikeFolding.line(self?.photoLikers[page.id] ?? []) }
                    cell.configure(pages: groupActivities, index: groupPageIndex[key] ?? 0)
                    // No "You and a friend here" pill (Wes, 2026-12-16: "doesn't make
                    // sense"): the pictures page through, and each page names its own person
                    cell.setSharedPlace(nil)
                    cell.onPageChange = { [weak self] page in self?.groupPageTurned(key: key, to: page) }
                } else {
                    cell.configure(group: groupActivities, hero: hero,
                                   isExpanded: expandedGroupKeys.contains(key))
                }
            }
            return cell
        }
        let cell = tableView.dequeueReusableCell(withIdentifier: ActivityFeedCell.identifier, for: indexPath) as! ActivityFeedCell

        cell.delegate = self
        switch item {
        case .single(let activity):
            cell.configure(with: activity)
            cell.setGroupChildStyle(false)
        case .groupChild(let activity):
            cell.configure(with: activity)
            cell.setGroupChildStyle(true)
        case .group(let groupActivities):
            cell.configure(withGroup: groupActivities,
                           isExpanded: expandedGroupKeys.contains(groupActivities[0].id))
            cell.setGroupChildStyle(false)
        }
        return cell
    }

    func tableView(_ tableView: UITableView, estimatedHeightForRowAt indexPath: IndexPath) -> CGFloat {
        guard let item = feedItem(at: indexPath.row) else { return 120 }
        return ActivityRowStyle.estimatedHeight(style(for: item))
    }

    /// The row's first time on screen: its entrance (staggered with the
    /// others arriving in the same pass), then a hero card's moment
    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        guard let item = feedItem(at: indexPath.row) else { return }
        let key = Self.rowKey(item)
        let hero = cell as? ActivityHeroCell
        guard isLively, !enteredIds.contains(key) else { return }
        enteredIds.insert(key)
        let arriving = arrivalIds.remove(key) != nil
        if ActivityFeedPreference.animates {
            if arriving {
                ActivityChoreography.arrival(cell.contentView)
            } else {
                ActivityChoreography.entrance(cell.contentView, delay: Double(entranceSlot) * 0.04)
                entranceSlot += 1
                if !entranceSlotReset {
                    entranceSlotReset = true
                    DispatchQueue.main.async { [weak self] in self?.entranceSlot = 0; self?.entranceSlotReset = false }
                }
            }
        }
        if let hero, !choreographedIds.contains(key) {
            choreographedIds.insert(key)
            let delay = arriving ? 0.3 : 0.12 + Double(entranceSlot) * 0.04
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak hero, weak self] in
                guard let hero, hero.currentActivity?.id == self?.singleOrFirst(at: indexPath.row)?.id else { return }
                hero.runMoment()
            }
        }
    }

    func tableView(_ tableView: UITableView, didEndDisplaying cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        (cell as? ActivityHeroCell)?.pauseClip()
    }

    private func singleOrFirst(at row: Int) -> Activity? {
        switch feedItem(at: row) {
        case .single(let a), .groupChild(let a): return a
        case .group(let g): return g.first
        case .none: return nil
        }
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        // A tap on a card's picture is the picture's (see mediaWasJustTouched)
        if (tableView.cellForRow(at: indexPath) as? ActivityHeroCell)?.mediaWasJustTouched == true { return }
        guard let item = feedItem(at: indexPath.row) else { return }

        // Group summary rows expand/collapse in place
        let activity: Activity
        switch item {
        case .single(let a), .groupChild(let a):
            activity = a
        case .group(let groupActivities):
            // A swipeable card opens the activity it is turned to
            if layout(for: groupActivities) == .pages, let page = currentPage(of: groupActivities) {
                activity = page
                break
            }
            toggleActivityGroup(withKey: groupActivities[0].id)
            return
        }

        openActivity(activity)
    }

    /// Where an activity row goes — one table for the row, the content area
    /// and the thumbnail. The content gesture covers nearly the whole row and
    /// used to know only a few types, so photos, workouts, circles and store
    /// posts did nothing when tapped (Wes, 2026-10-02).
    func openActivity(_ activity: Activity) {
        // One tap can reach both the row and the cell's gesture: open once
        if let last = lastOpened, last.id == activity.id, Date().timeIntervalSince(last.at) < 0.8 { return }
        lastOpened = (activity.id, Date())

        switch activity.type {
        case .photoUploaded:
            // targetId is the venue (globalPlaces) id, not a save record —
            // opening it as a save did nothing (Wes, 2026-10-02). Land on
            // that photo; swipe for the rest, close for the place.
            host?.navigateToPlacePhoto(globalPlaceId: activity.metadata?.globalPlaceId ?? activity.targetId,
                                       photoUrl: activity.metadata?.placePhoto)
        case .placeAdded, .placeLiked, .placeDiscovered:
            host?.navigateToPlace(withId: activity.targetId, showComments: false)
        case .placeCommented:
            // A comment activity lands IN the comments, not at the page top
            host?.navigateToPlace(withId: activity.targetId, showComments: true)
        case .commentLiked:
            // targetId is the COMMENT id for these; the place lives in metadata
            if let placeId = activity.metadata?.placeId {
                host?.navigateToPlace(withId: placeId, showComments: true)
            } else if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToGlobalPlace(withId: globalPlaceId, showComments: true)
            }
        case .circleCreated, .circleLiked, .circleCommented:
            host?.navigateToCircle(withId: activity.targetId)
        case .checkIn:
            host?.navigateToCheckInPlace(activity: activity)
        case .videoUploaded, .videoLiked:
            // targetId is the video id for video activities
            navigateToVideo(withId: activity.targetId, showsLoading: true)
        case .commentAdded:
            // Target varies (place, circle, moment) - only navigate when it's a known kind
            if activity.targetType == "circle" {
                host?.navigateToCircle(withId: activity.targetId)
            } else if activity.targetType == "place" {
                host?.navigateToPlace(withId: activity.targetId, showComments: false)
            }
        case .venueAnnouncement, .venueOffer:
            // targetId is the venue's canonical globalPlaces id — open the
            // place page the same way the Specials tab does
            host?.navigateToGlobalPlace(withId: activity.targetId, showComments: false)
        case .globalPlaceLiked:
            // A photo like: targetId is the PHOTO id — the venue is
            // metadata.globalPlaceId (backfilled onto older activities)
            // A liked photo opens the place on THAT photo (Wes, 2026-12-15:
            // "I liked the photo … tap the photo it's not bringing me to the photo")
            if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToPlacePhoto(globalPlaceId: globalPlaceId, photoUrl: activity.metadata?.placePhoto)
            }
        case .runShared:
            // The run (route map, splits) in FavRun
            NotificationCenter.default.post(name: .navigateToHomeWidget, object: "run",
                                            userInfo: ["runId": activity.metadata?.runId ?? activity.targetId])
        case .workoutShared:
            // Over the feed, at once; copy/start from there
            host?.presentWorkoutPost(postId: activity.metadata?.workoutPostId ?? activity.targetId,
                                     title: activity.targetName, detail: activity.metadata?.workoutDetail)
        case .postcardSent:
            NotificationCenter.default.post(name: .navigateToHomeWidget, object: "postcard")
        case .postcardMailed:
            // The order itself: its status and tracking
            NotificationCenter.default.post(name: .navigateToHomeWidget, object: "postcard",
                                            userInfo: ["orderId": activity.targetId])
        case .fridgemailSent:
            NotificationCenter.default.post(name: .navigateToHomeWidget, object: "fridgemail")
        case .suggestionSent, .suggestionAccepted,
             .profileUpdated, .userActivity, .reactionAdded, .unknown:
            // Nothing more specific to open: the person whose row it is, so
            // no row is ever a dead tap (a type this build doesn't know yet
            // included)
            if let actor = activity.actor { didTapUserProfile(user: actor) }
        }
    }

    /// A swipeable group card turned to another activity: remember the page
    /// and let the row take the new card's height, without a reload
    private func groupPageTurned(key: String, to page: Int) {
        groupPageIndex[key] = page
        tableView.performBatchUpdates(nil)
        focusClip()
    }

    /// Your own activity on a swipeable group card: touch and hold to delete
    /// it. (Its row can't be swiped away: the swipe turns the page.)
    func tableView(_ tableView: UITableView, contextMenuConfigurationForRowAt indexPath: IndexPath, point: CGPoint) -> UIContextMenuConfiguration? {
        // A compact row (no card, so no "•••"): touch and hold for the same menu
        if let item = feedItem(at: indexPath.row), case .compact = style(for: item),
           let activity = singleActivity(at: indexPath.row), let menu = cardMenu(for: activity) {
            return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in menu }
        }
        guard case .group(let group) = feedItem(at: indexPath.row), layout(for: group) == .pages,
              let activity = currentPage(of: group),
              activity.actorId == (AuthService.shared.getUserId() ?? "") else { return nil }
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            UIMenu(children: [
                UIAction(title: "Delete This Activity", image: UIImage(systemName: "trash"), attributes: .destructive) { _ in
                    self?.confirmDelete(activity) { _ in }
                }
            ])
        }
    }

    // Swipe-to-delete the user's own individual rows (group summaries aren't deletable)
    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard let activity = singleActivity(at: indexPath.row) else { return nil }
        let currentUserId = AuthService.shared.getUserId() ?? ""
        guard activity.actorId == currentUserId else { return nil }

        let deleteAction = UIContextualAction(style: .destructive, title: "Delete") { [weak self] _, _, completion in
            self?.confirmDeleteActivity(at: indexPath, completion: completion)
        }
        deleteAction.backgroundColor = .systemRed
        deleteAction.image = UIImage(systemName: "trash")

        let configuration = UISwipeActionsConfiguration(actions: [deleteAction])
        configuration.performsFirstActionWithFullSwipe = false // Require confirmation
        return configuration
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { focusClip() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if !decelerate { focusClip() } }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { focusClip() }

    // Pagination: load the next page near the bottom
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let offsetY = scrollView.contentOffset.y
        let contentHeight = scrollView.contentSize.height
        let scrollViewHeight = scrollView.frame.height

        // Within 100 points of the bottom
        if offsetY > contentHeight - scrollViewHeight - 100 {
            if !activities.isEmpty && hasMoreActivities && !isLoadingMoreActivities {
                Logger.debug("📊 Reached bottom of activity table, loading more...")
                fetchActivities(loadMore: true)
            }
        }
    }
}

// MARK: - Prefetch: hero pictures before their rows arrive

extension HomeActivityFeedViewController: UITableViewDataSourcePrefetching {
    func tableView(_ tableView: UITableView, prefetchRowsAt indexPaths: [IndexPath]) {
        guard isLively else { return }
        var urls: [String] = []
        for path in indexPaths {
            guard let item = feedItem(at: path.row), case .hero(let hero) = style(for: item) else { continue }
            switch hero {
            case .checkIn(let photo, _): if let photo { urls.append(photo) }
            case .placeAdded(let photo, _): urls.append(photo)
            case .photos(let list): urls.append(contentsOf: list.prefix(3))
            case .moment(let thumb, _, _): urls.append(thumb)
            case .postcard(let image): urls.append(image)
            case .run(let snapshot, _): urls.append(snapshot)
            case .workout(let photo, _): urls.append(photo)
            case .tagged(let photo, _): urls.append(photo)
            case .placeMap, .poster: break
            }
        }
        if !urls.isEmpty { ImageService.shared.preloadImages(from: urls) }
    }
}

// MARK: - ActivityFeedCellDelegate

extension HomeActivityFeedViewController: ActivityFeedCellDelegate {
    func didTapUserProfile(user: User) {
        let profileVC = ProfileViewController()
        profileVC.configureWith(user: user)
        navigationController?.pushViewController(profileVC, animated: true)
    }

    func didTapActivityContent(activity: Activity) {
        guard lastOpened.map({ $0.id != activity.id || Date().timeIntervalSince($0.at) >= 0.8 }) ?? true else { return }
        switch activity.type {
        case .videoUploaded, .videoLiked:
            // targetId is the video id in both cases
            navigateToVideo(withId: activity.targetId, showsLoading: false)
        case .placeAdded, .placeLiked, .checkIn:
            navigateToPlaceFromActivity(activity)
        case .placeCommented:
            // A comment activity lands IN the comments
            host?.navigateToPlace(withId: activity.targetId, showComments: true)
        case .commentLiked:
            // targetId is the COMMENT id; the place lives in metadata. The
            // cell's content-area gesture covers nearly the whole row, so this
            // must navigate — only margin taps reach the row-level handler.
            if let placeId = activity.metadata?.placeId {
                host?.navigateToPlace(withId: placeId, showComments: true)
            } else if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToGlobalPlace(withId: globalPlaceId, showComments: true)
            }
        case .globalPlaceLiked:
            // A photo like: targetId is the PHOTO id, not a place — the venue
            // is metadata.globalPlaceId (backfilled onto older activities)
            // A liked photo opens the place on THAT photo (Wes, 2026-12-15:
            // "I liked the photo … tap the photo it's not bringing me to the photo")
            if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToPlacePhoto(globalPlaceId: globalPlaceId, photoUrl: activity.metadata?.placePhoto)
            }
        default:
            // Everything else goes where the row goes
            openActivity(activity)
            return
        }
        lastOpened = (activity.id, Date())
    }

    func didTapActivityGroup(activities: [Activity]) {
        // Expand/collapse the summary row so every activity in the burst is
        // visible as its own tappable row beneath it
        guard let first = activities.first else { return }
        toggleActivityGroup(withKey: first.id)
    }

    func didTapPlaceImage(activity: Activity) {
        switch activity.type {
        case .photoUploaded, .workoutShared, .runShared, .circleCreated, .circleLiked, .circleCommented,
             .venueAnnouncement, .venueOffer, .postcardSent, .postcardMailed, .fridgemailSent:
            // The thumbnail of these is not a saved place: route like the row
            openActivity(activity)
        case .videoUploaded where activity.metadata?.contentType == "photo":
            // A photo moment's picture opens full screen to zoom (Wes, 2026-12-10);
            // the words under it open the moment
            if let url = activity.metadata?.videoThumbnail ?? activity.metadata?.placePhoto, !url.isEmpty {
                ImageViewerService.shared.presentImageFromURL(url, from: self)
            } else {
                navigateToVideo(withId: activity.targetId, showsLoading: false)
            }
        case .videoUploaded, .videoLiked:
            // The thumbnail on a moment activity is the moment itself — open the
            // player, not a place lookup (which 404s: these have no place detail).
            navigateToVideo(withId: activity.targetId, showsLoading: false)
        case .commentLiked:
            // targetId is the comment id, not a place — lookup would 404
            if let placeId = activity.metadata?.placeId {
                host?.navigateToPlace(withId: placeId, showComments: true)
            } else if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToGlobalPlace(withId: globalPlaceId, showComments: true)
            }
        case .globalPlaceLiked:
            // targetId is the photo id, not a place — lookup would 404
            // A liked photo opens the place on THAT photo (Wes, 2026-12-15:
            // "I liked the photo … tap the photo it's not bringing me to the photo")
            if let globalPlaceId = activity.metadata?.globalPlaceId {
                host?.navigateToPlacePhoto(globalPlaceId: globalPlaceId, photoUrl: activity.metadata?.placePhoto)
            }
        default:
            navigateToPlaceFromActivity(activity)
        }
    }

    func didTapReactions(activity: Activity) {
        // Unified engagement view (LinkedIn-style)
        let engagementVC = ActivityEngagementViewController(activity: activity)
        let navController = UINavigationController(rootViewController: engagementVC)
        present(navController, animated: true)
    }

    func didTapComments(activity: Activity) {
        let commentsVC = ActivityCommentsViewController(activity: activity)
        commentsVC.onCommentsUpdated = { [weak self] commentCount in
            // Update the row in place — a full refresh would jump the user
            // back to the top of the feed when they close the comments sheet
            guard let self = self,
                  let index = self.activities.firstIndex(where: { $0.id == activity.id }) else { return }
            self.activities[index] = self.activities[index].withCommentCount(commentCount)
            self.tableView.reloadData()
        }
        let navController = UINavigationController(rootViewController: commentsVC)
        present(navController, animated: true)
    }

    /// Reaction response: the piggyBank stub rides along (same shape as
    /// create-place) so the coin-drop can play for the nickel earn
    private struct ReactionResponse: Decodable {
        let success: Bool
        let piggyBank: PiggyBankCredit?
    }

    func didTapReactionButton(activity: Activity, emoji: String) {
        // Toggle: same emoji again removes it, anything else adds/switches
        let isRemoving = activity.userReaction == emoji
        let endpoint = isRemoving ?
            "activities/\(activity.id)/reactions/remove" :
            "activities/\(activity.id)/reactions"

        APIService.shared.request(
            endpoint: endpoint,
            method: .post,
            body: ["emoji": emoji]
        ) { [weak self] (result: Result<ReactionResponse, APIError>) in
            DispatchQueue.main.async {
                switch result {
                case .success(let response):
                    // Update the row in place. A full fetchActivities() here
                    // would reset pagination to page one and jump the user
                    // back to the top of the feed mid-scroll.
                    self?.applyLocalReaction(activityId: activity.id, emoji: isRemoving ? nil : emoji)
                    // First reaction on someone else's activity earns a
                    // nickel — play the deposit (no-op when nothing credited)
                    if !isRemoving {
                        PiggyBankDepositView.play(credit: response.piggyBank)
                    }
                case .failure(let error):
                    // 404 means the activity was deleted after our feed loaded
                    // it (actor removed the place or swiped the row away) —
                    // the row is stale, so drop it instead of surfacing an error
                    if case .httpError(404, _) = error {
                        self?.removeStaleActivity(id: activity.id)
                    } else {
                        self?.showError(FriendlyError.message(for: error))
                    }
                }
            }
        }
    }

    private struct GroupReactionResponse: Decodable {
        struct Result: Decodable {
            let activityId: String
            let emoji: String?
        }
        let success: Bool
        let results: [Result]
        let piggyBank: PiggyBankCredit?
    }

    /// The heart on a group row (Wes, 2026-10-31): one reaction for every
    /// activity in the burst, one notification to its owner. Tapping the
    /// emoji the group already shows takes it off all of them.
    func didTapGroupReactionButton(activities group: [Activity], emoji: String) {
        // One heart for a whole burst is for one person's burst (one owner,
        // one notification). Different people at one place are hearted one
        // at a time, on their own cards.
        guard !ActivityPlaceGrouping.isShared(group) else { return }
        // The rows' latest state (a member may have been reacted to since)
        let current = group.map { member in activities.first { $0.id == member.id } ?? member }
        let removing = ActivityGroupReaction.removes(memberReactions: current.map(\.userReaction), tapped: emoji)
        var body: [String: Any] = ["activityIds": current.map(\.id), "emoji": emoji]
        if removing { body["remove"] = true }

        APIService.shared.request(
            endpoint: "activities/reactions/group",
            method: .post,
            body: body
        ) { [weak self] (result: Result<GroupReactionResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let response):
                    let landed = Set(response.results.map(\.activityId))
                    for member in current where landed.contains(member.id) {
                        // Members that already had this emoji stay as they are
                        if !removing && member.userReaction == emoji { continue }
                        if removing && member.userReaction == nil { continue }
                        self.applyLocalReaction(activityId: member.id, emoji: removing ? nil : emoji, reload: false)
                    }
                    // Members gone server-side drop out of the feed
                    for member in current where !landed.contains(member.id) {
                        self.activities.removeAll { $0.id == member.id }
                    }
                    self.tableView.reloadData()
                    if !removing { PiggyBankDepositView.play(credit: response.piggyBank) }
                case .failure(let error):
                    if case .httpError(404, _) = error {
                        let ids = Set(current.map(\.id))
                        self.activities.removeAll { ids.contains($0.id) }
                        self.tableView.reloadData()
                    } else {
                        self.showError(FriendlyError.message(for: error))
                    }
                }
            }
        }
    }

    func didLongPressGroupReactionButton(activities group: [Activity], sourceView: UIView) {
        guard !ActivityPlaceGrouping.isShared(group) else { return }
        let reactionPicker = ReactionPickerView()
        reactionPicker.delegate = self
        reactionPicker.translatesAutoresizingMaskIntoConstraints = false
        host?.attachFullScreenOverlay(reactionPicker)
        currentReactionActivity = nil
        currentReactionGroup = group
        reactionPicker.show(from: sourceView)
    }

    func didLongPressReactionButton(activity: Activity, sourceView: UIView) {
        let reactionPicker = ReactionPickerView()
        reactionPicker.delegate = self
        reactionPicker.translatesAutoresizingMaskIntoConstraints = false

        // The picker dims and captures the whole screen, so it lives on the
        // home's view rather than this tab's 600pt slot
        host?.attachFullScreenOverlay(reactionPicker)

        currentReactionActivity = activity
        currentReactionGroup = nil
        reactionPicker.show(from: sourceView)
    }
}

// MARK: - ReactionPickerDelegate

extension HomeActivityFeedViewController: ReactionPickerDelegate {
    func reactionPicker(_ picker: ReactionPickerView, didSelectReaction reaction: ReactionStyle) {
        if let group = currentReactionGroup {
            didTapGroupReactionButton(activities: group, emoji: reaction.rawValue)
        } else if let activity = currentReactionActivity {
            didTapReactionButton(activity: activity, emoji: reaction.rawValue)
        }
        currentReactionActivity = nil
        currentReactionGroup = nil
    }

    func reactionPickerDidDismiss(_ picker: ReactionPickerView) {
        currentReactionActivity = nil
        currentReactionGroup = nil
    }
}
