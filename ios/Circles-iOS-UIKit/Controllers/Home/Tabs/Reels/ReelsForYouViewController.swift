import UIKit

/// Reels for You (Wes, 2026-12-15): a paging stream inside the Activity tab.
/// YouTube Shorts and friends' Moments, near you first (the server ranks:
/// GET /api/reels/feed). Swiping settles on one, which plays; leaving pauses
/// it. What was watched goes back in batches (ReelEventOutbox) and the next
/// page carries the last few outcomes, so two quick swipes change the topic.
final class ReelsForYouViewController: BaseViewController, UIAdaptivePresentationControllerDelegate {

    /// The person's interests changed (the bar's subtitle follows)
    var onInterestsChanged: ((ReelInterests) -> Void)?

    private(set) var interests: ReelInterests?
    private var items: [ReelItem] = []
    private var cursor: String?
    private var hasMore = true
    private var isLoadingPage = false
    private var hasLoadedOnce = false
    private(set) var isActive = false
    private var currentIndex = 0
    private var muted = false
    private var session: ReelWatchSession?
    private var sessionTokens: [String] = []
    private var liked: Set<String> = []
    /// Hearts taken back this session (a page the server sent before still says liked)
    private var unliked: Set<String> = []
    /// Players kept loaded and cued ahead (ReelPlayerPool); idle ones wait
    /// behind the reels in `parking`
    private let parking = UIView()
    private lazy var pool = ReelPlayerPool(parking: parking)
    /// Clips in a row that wouldn't play (ReelSkipPolicy)
    private var consecutiveFailures = 0
    /// The reel a pending skip is for (a skip waits a moment for YouTube to recover)
    private var pendingSkipKey: String?

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let collectionView: ReelPagesCollectionView = {
        // One reel = exactly the collection view, whatever its frame (the
        // Activity card or full screen): fractional sizes follow the bounds,
        // so a resize never leaves old-sized cells behind
        let size = NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .fractionalHeight(1))
        let group = NSCollectionLayoutGroup.vertical(layoutSize: size, subitems: [NSCollectionLayoutItem(layoutSize: size)])
        let layout = UICollectionViewCompositionalLayout(section: NSCollectionLayoutSection(group: group))
        let view = ReelPagesCollectionView(frame: .zero, collectionViewLayout: layout)
        view.backgroundColor = .black
        view.isPagingEnabled = true
        view.showsVerticalScrollIndicator = false
        view.contentInsetAdjustmentBehavior = .never
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    private let statusLabel: UILabel = {
        let label = UILabel()
        label.textColor = UIColor.white.withAlphaComponent(0.85)
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    private let spinner = UIActivityIndicatorView(style: .large)
    private lazy var retryButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Try again", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        button.addAction(UIAction { [weak self] _ in self?.reload() }, for: .touchUpInside)
        button.isHidden = true
        return button
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.layer.cornerRadius = 16
        view.layer.cornerCurve = .continuous
        view.clipsToBounds = true
        parking.isUserInteractionEnabled = false
        parking.frame = view.bounds
        parking.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(parking)
        view.addSubview(collectionView)
        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner)
        view.addSubview(statusLabel)
        view.addSubview(retryButton)
        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            statusLabel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            statusLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            statusLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
            retryButton.topAnchor.constraint(equalTo: statusLabel.bottomAnchor, constant: 14),
            retryButton.centerXAnchor.constraint(equalTo: view.centerXAnchor)
        ])
        collectionView.register(YouTubeReelCell.self, forCellWithReuseIdentifier: YouTubeReelCell.reuseId)
        collectionView.register(MomentReelCell.self, forCellWithReuseIdentifier: MomentReelCell.reuseId)
        collectionView.register(SharedReelCell.self, forCellWithReuseIdentifier: SharedReelCell.reuseId)
        collectionView.dataSource = self
        collectionView.currentPage = { [weak self] in
            guard let self, !self.items.isEmpty else { return nil }
            return max(0, min(self.items.count - 1, self.currentIndex))
        }
        collectionView.delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(appWillResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        relayoutPages()
    }

    /// One reel = one page, whatever the frame. The collection view itself
    /// snaps to the current reel after every layout (ReelPagesCollectionView);
    /// this just asks for that pass.
    func relayoutPages() {
        collectionView.setNeedsLayout()
        collectionView.layoutIfNeeded()
    }

    /// Full screen has square corners; inside Activity it's a rounded card.
    func setFullScreen(_ fullScreen: Bool) {
        loadViewIfNeeded()
        view.layer.cornerRadius = fullScreen ? 0 : 16
        view.setNeedsLayout()
    }

    #if DEBUG
    /// Tests: a fixed page of reels with no network
    func showItemsForTesting(_ testItems: [ReelItem]) {
        loadViewIfNeeded()
        hasLoadedOnce = true
        items = testItems
        collectionView.reloadData()
    }
    var pageFramesForTesting: [CGRect] {
        collectionView.layoutIfNeeded()
        return collectionView.visibleCells.map { $0.frame }.sorted { $0.minY < $1.minY }
    }
    var scrollOffsetForTesting: CGFloat { collectionView.contentOffset.y }
    var collectionBoundsForTesting: CGRect { collectionView.bounds }
    var contentSizeForTesting: CGSize { collectionView.contentSize }
    func scrollToPageForTesting(_ index: Int) {
        currentIndex = index
        collectionView.setContentOffset(CGPoint(x: 0, y: CGFloat(index) * collectionView.bounds.height), animated: false)
    }
    #endif

    // MARK: - Interests

    /// Loads the person's interests (for the bar) without opening anything.
    func loadInterests(completion: ((ReelInterests?) -> Void)? = nil) {
        ReelsService.shared.fetchInterests { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if case .success(let interests) = result {
                    self.interests = interests
                    self.muted = !interests.sound
                    self.onInterestsChanged?(interests)
                }
                completion?(self.interests)
            }
        }
    }

    /// Which view Home opens on, saved to the account with the other reel
    /// settings (the bar's hold menu). Nothing else about the reels changes.
    func setHomeFirst(_ on: Bool) {
        ReelsForYouPreference.opensHomeOnReels = on
        let save = { [weak self] (current: ReelInterests) in
            var next = current
            next.homeFirst = on
            self?.interests = next
            ReelsService.shared.saveInterests(next) { _ in }
        }
        if let interests { save(interests) } else {
            loadInterests { interests in
                // The load wrote the account's older value over the choice just made
                ReelsForYouPreference.opensHomeOnReels = on
                if let interests { save(interests) }
            }
        }
    }

    /// Modify: the interests sheet. Saving reloads the stream from the top.
    func presentInterestsSheet() {
        let open = { [weak self] (interests: ReelInterests) in
            guard let self else { return }
            let sheet = ReelInterestsSheetViewController(interests: interests)
            sheet.onSaved = { [weak self] saved in
                guard let self else { return }
                self.interests = saved
                self.muted = !saved.sound
                self.onInterestsChanged?(saved)
                self.reload()
            }
            sheet.onClosed = { [weak self] in self?.playCurrent() }
            let nav = UINavigationController(rootViewController: sheet)
            if let presentation = nav.sheetPresentationController {
                presentation.detents = [.large()]
                presentation.prefersGrabberVisible = interests.chosen
            }
            // The first time it needs a Done (or Cancel, which keeps the suggestion)
            nav.isModalInPresentation = !interests.chosen
            nav.presentationController?.delegate = self
            self.endSession()
            self.pauseAll()
            self.present(nav, animated: true)
        }
        if let interests { open(interests) } else {
            loadInterests { interests in if let interests { open(interests) } }
        }
    }

    // MARK: - On screen or not

    /// Shown (play the current reel, loading the first page if needed) or hidden.
    func setActive(_ active: Bool) {
        guard active != isActive else { return }
        isActive = active
        if active {
            if !hasLoadedOnce {
                firstOpen()
            } else {
                playCurrent()
            }
        } else {
            endSession()
            pauseAll()
            AudioSessionManager.shared.endPlayback()
            ReelEventOutbox.shared.flush(.leaving)
        }
    }

    /// First time: the interests (the sheet if they never chose, already
    /// filled from their saves), then the first page.
    private func firstOpen() {
        hasLoadedOnce = true
        showLoading()
        loadInterests { [weak self] interests in
            guard let self else { return }
            if let interests, !interests.chosen {
                self.presentInterestsSheet()
            }
            self.reload()
        }
    }

    func reload() {
        endSession()
        pauseAll()
        items = []
        cursor = nil
        hasMore = true
        currentIndex = 0
        consecutiveFailures = 0
        pendingSkipKey = nil
        collectionView.reloadData()
        collectionView.setContentOffset(.zero, animated: false)
        showLoading()
        loadMore()
    }

    private func pauseAll() {
        for cell in collectionView.visibleCells {
            (cell as? YouTubeReelCell)?.player?.pause()
            (cell as? MomentReelCell)?.pause()
            (cell as? SharedReelCell)?.stop()
        }
        pool.pauseAll()
    }

    @objc private func appWillResignActive() {
        guard isActive else { return }
        endSession()
        pauseAll()
    }

    @objc private func appDidBecomeActive() {
        guard isActive else { return }
        playCurrent()
    }

    // MARK: - Pages

    private func loadMore() {
        guard !isLoadingPage, hasMore else { return }
        isLoadingPage = true
        LocationService.shared.recentLocation { [weak self] location in
            let here = location?.coordinate ?? Constants.DefaultLocation.coordinate
            guard let self else { return }
            ReelsService.shared.fetchFeed(latitude: here.latitude, longitude: here.longitude, cursor: self.cursor,
                                          session: ReelWatchSession.sessionString(self.sessionTokens)) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.isLoadingPage = false
                    switch result {
                    case .success(let page):
                        self.cursor = page.cursor
                        self.hasMore = page.hasMore && !page.items.isEmpty
                        let fresh = page.items.filter { item in !self.items.contains(item) }
                        let wasEmpty = self.items.isEmpty
                        self.items.append(contentsOf: fresh)
                        if wasEmpty {
                            self.collectionView.reloadData()
                            self.collectionView.layoutIfNeeded()
                            self.showStatus(nil)
                            if self.items.isEmpty {
                                self.showStatus("No reels near you yet. Check back tomorrow, or add interests with Modify.")
                            } else {
                                // Loaded ahead of time (prewarm): just get the first clips ready
                                if self.isActive { self.startSession() }
                                self.prepareAhead()
                                self.playCurrent()
                            }
                        } else if !fresh.isEmpty {
                            let start = self.items.count - fresh.count
                            self.collectionView.insertItems(at: (start..<self.items.count).map { IndexPath(item: $0, section: 0) })
                            self.prepareAhead()
                        }
                    case .failure(let error):
                        if self.items.isEmpty {
                            self.showStatus(NetworkErrorClassifier.isConnectivityFailure(error) ? "You're offline. Reels need a connection." : "Reels didn't load.", retry: true)
                        }
                    }
                }
            }
        }
    }

    private func showLoading() {
        statusLabel.isHidden = true
        retryButton.isHidden = true
        spinner.startAnimating()
    }

    private func showStatus(_ text: String?, retry: Bool = false) {
        spinner.stopAnimating()
        statusLabel.text = text
        statusLabel.isHidden = text == nil
        retryButton.isHidden = !retry
    }

    // MARK: - Playing the current reel

    private func currentCell() -> UICollectionViewCell? {
        collectionView.cellForItem(at: IndexPath(item: currentIndex, section: 0))
    }

    /// Swiped the sheet away: carry on where they were
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        playCurrent()
    }

    private func playCurrent() {
        // Nothing plays behind the interests sheet or a share sheet
        guard isActive, presentedViewController == nil, items.indices.contains(currentIndex) else { return }
        if session == nil { startSession() }
        for cell in collectionView.visibleCells {
            guard let path = collectionView.indexPath(for: cell) else { continue }
            let isCurrent = path.item == currentIndex
            if let yt = cell as? YouTubeReelCell {
                if isCurrent {
                    AudioSessionManager.shared.beginPlayback()
                    attachPlayer(to: yt)
                    muted ? yt.player?.mute() : yt.player?.unmute()
                    yt.player?.play()
                    if case .failed = yt.player?.state, let item = yt.item { clipFailed(item) }
                } else {
                    yt.player?.pause()
                }
            } else if let moment = cell as? MomentReelCell {
                if isCurrent {
                    AudioSessionManager.shared.beginPlayback()
                    moment.play(muted: muted)
                } else {
                    moment.pause()
                }
            } else if let shared = cell as? SharedReelCell {
                if isCurrent {
                    AudioSessionManager.shared.beginPlayback()
                    shared.play()
                } else {
                    shared.stop()
                }
            }
        }
    }

    private func settle() {
        let height = collectionView.bounds.height
        guard height > 0, !items.isEmpty else { return }
        let index = max(0, min(items.count - 1, Int((collectionView.contentOffset.y / height).rounded())))
        guard index != currentIndex else { return }
        endSession()
        currentIndex = index
        pendingSkipKey = nil
        startSession()
        prepareAhead()
        playCurrent()
        if currentIndex >= items.count - 3 { loadMore() }
    }

    // MARK: - Ready ahead (Wes, 2026-12-15: "the videos run immediately")

    /// Loads the first page and cues the first clips while the person is
    /// still on Activity, so tapping Reels for You starts a clip at once.
    /// Nothing plays and nothing is recorded until the reels are opened.
    /// Someone who never chose interests gets the sheet on first open instead.
    func prewarm() {
        loadViewIfNeeded()
        pool.warmUp()
        loadInterests { [weak self] interests in
            guard let self, let interests, interests.chosen, !self.hasLoadedOnce, !self.isActive else { return }
            self.hasLoadedOnce = true
            self.reload()
        }
    }

    /// A shared clip (a link from a friend): put it first and play it, then
    /// the person's own stream after it. A clip that's gone says so once and
    /// leaves the stream as it was.
    func showSharedClip(videoId: String, fromUserId: String?) {
        loadViewIfNeeded()
        pool.warmUp()
        // The shared clip replaces the first-open flow (no interests sheet in its way)
        hasLoadedOnce = true
        if items.isEmpty { showLoading() }
        ReelsService.shared.fetchSharedClip(videoId: videoId, fromUserId: fromUserId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let shared):
                    self.putFirst(shared.item)
                    if let name = shared.sharedBy?.name { self.showNote("Shared by \(name)") }
                case .failure:
                    self.showNote("That clip isn't available anymore. Here's more like it.")
                    if self.items.isEmpty { self.reload() }
                }
            }
        }
    }

    /// From "Shared by your network": these reels first, starting at the one
    /// tapped, then the person's own stream.
    func showSharedReels(_ reels: [SharedReel], startAt index: Int) {
        loadViewIfNeeded()
        hasLoadedOnce = true
        let ordered = Array(reels[max(0, min(index, reels.count - 1))...]) + Array(reels[..<max(0, min(index, reels.count))])
        putFirst(ordered.map(ReelItem.shared))
    }

    private func putFirst(_ item: ReelItem) { putFirst([item]) }

    private func putFirst(_ first: [ReelItem]) {
        guard !first.isEmpty else { return }
        endSession()
        pauseAll()
        items.removeAll { first.contains($0) }
        items.insert(contentsOf: first, at: 0)
        currentIndex = 0
        consecutiveFailures = 0
        pendingSkipKey = nil
        showStatus(nil)
        collectionView.reloadData()
        collectionView.layoutIfNeeded()
        collectionView.setContentOffset(.zero, animated: false)
        if isActive { startSession() }
        prepareAhead()
        playCurrent()
        // The person's own stream after it
        if items.count < 4 { loadMore() }
    }

    // MARK: - Notes

    /// A quiet note over the reels that fades by itself: nothing to tap, the
    /// clip keeps playing (Wes, 2026-12-15: "Can we get rid of the success
    /// message?" — a "Shared by" alert that needed OK).
    private let noteLabel: UILabel = {
        let label = PaddedNoteLabel()
        label.font = .systemFont(ofSize: 14, weight: .semibold)
        label.textColor = .white
        label.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        label.layer.cornerRadius = 15
        label.layer.cornerCurve = .continuous
        label.clipsToBounds = true
        label.numberOfLines = 2
        label.textAlignment = .center
        label.alpha = 0
        label.isUserInteractionEnabled = false
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    private var noteHide: DispatchWorkItem?

    func showNote(_ text: String) {
        loadViewIfNeeded()
        if noteLabel.superview == nil {
            view.addSubview(noteLabel)
            NSLayoutConstraint.activate([
                noteLabel.topAnchor.constraint(equalTo: view.topAnchor, constant: 14),
                noteLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                noteLabel.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -48)
            ])
        }
        view.bringSubviewToFront(noteLabel)
        noteLabel.text = text
        noteLabel.accessibilityLabel = text
        UIAccessibility.post(notification: .announcement, argument: text)
        noteHide?.cancel()
        UIView.animate(withDuration: 0.2) { self.noteLabel.alpha = 1 }
        let hide = DispatchWorkItem { [weak self] in
            UIView.animate(withDuration: 0.35) { self?.noteLabel.alpha = 0 }
        }
        noteHide = hide
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: hide)
    }

    // MARK: - Hearts (Wes, 2026-12-15: "Is that a heart in FavCircles or YouTube?")

    /// A heart is a FavCircles heart: a YouTube clip's is kept (Liked reels),
    /// a friend's Moment gets the Moment's own like. YouTube never hears of it.
    private func keepHeart(_ isLiked: Bool, on item: ReelItem) {
        if isLiked { unliked.remove(item.key) } else { unliked.insert(item.key) }
        switch item.kind {
        case .youtube:
            guard let videoId = item.videoId else { return }
            ReelsService.shared.setLiked(videoId: videoId, liked: isLiked)
        case .shared:
            // No FavCircles heart on another app's video (the rail hides it)
            break
        case .moment:
            guard let moment = item.moment else { return }
            let done: (Result<Void, APIError>) -> Void = { _ in }
            isLiked ? VideoService.shared.likeReel(videoId: moment.id, completion: done)
                    : VideoService.shared.unlikeReel(videoId: moment.id, completion: done)
        }
    }

    /// Hearted a clip about a place: save the place to your map? (Unless it
    /// already is.) Saving is the normal Add Place screen, filled in, so the
    /// circle, notes and privacy are the person's choice as always.
    private func offerToSave(_ place: ReelItem.Place) {
        GlobalPlaceService.shared.getGlobalPlace(id: place.globalPlaceId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let response) = result else { return }
                let me = AuthService.shared.getUserId()
                if let me, response.representativeSave?.addedBy == me { return }
                AlertPresenter.showConfirmation(
                    title: "Save \(place.name)?",
                    message: "Put it on your map so you and your friends can find it.",
                    confirmTitle: "Save",
                    cancelTitle: "Not now",
                    from: self,
                    onConfirm: { [weak self] in self?.openSave(response.bestDetailPlace()) },
                    onCancel: { [weak self] in self?.playCurrent() }
                )
            }
        }
    }

    private func openSave(_ place: Place) {
        CircleService.shared.fetchUserCircles { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                let circles = (try? result.get()) ?? []
                let addPlace = AddPlaceViewController(circles: circles)
                let nav = UINavigationController(rootViewController: addPlace)
                nav.modalPresentationStyle = .fullScreen
                self.endSession()
                self.pauseAll()
                self.present(nav, animated: true) { addPlace.prefillWithPlace(place) }
                AnalyticsService.shared.logEvent("reels_place_save_opened", parameters: [:])
            }
        }
    }

    /// Liked reels: the clips this person hearted; a tap plays one first.
    func presentLikedReels() {
        let list = LikedReelsViewController()
        list.onOpen = { [weak self] item in self?.putFirst(item) }
        list.onClosed = { [weak self] in self?.playCurrent() }
        list.onUnliked = { [weak self] item in
            guard let self else { return }
            self.liked.remove(item.key)
            self.unliked.insert(item.key)
            for cell in self.collectionView.visibleCells {
                if let yt = cell as? YouTubeReelCell, yt.item?.key == item.key { yt.rail.setLiked(false) }
            }
        }
        let nav = UINavigationController(rootViewController: list)
        nav.presentationController?.delegate = self
        endSession()
        pauseAll()
        present(nav, animated: true)
        AnalyticsService.shared.logEvent("reels_liked_opened", parameters: [:])
    }

    /// Shared by your network (2026-12-19): this week's reels from the
    /// people you follow; tapping one plays the list from there.
    func presentNetworkShared() {
        let list = SharedReelsNetworkViewController()
        list.onOpen = { [weak self] reels, index in self?.showSharedReels(reels, startAt: index) }
        list.onClosed = { [weak self] in self?.playCurrent() }
        let nav = UINavigationController(rootViewController: list)
        nav.presentationController?.delegate = self
        endSession()
        pauseAll()
        present(nav, animated: true)
    }

    /// Players cued for the reels around the current one; Moments buffered.
    private func prepareAhead() {
        let entries = items.map { ReelPrefetchPlan.Entry(videoId: $0.kind == .youtube ? $0.videoId : nil,
                                                         momentVideoURL: $0.kind == .moment && $0.moment?.contentType != "photo" ? $0.moment?.videoUrl : nil) }
        let plan = ReelPrefetchPlan.make(entries: entries, current: currentIndex)
        pool.prepare(plan.youtubeIds)
        MomentPreloader.shared.prepare(plan.momentURLs)
    }

    /// The cell's clip in a pooled player (already cued when it was planned).
    private func attachPlayer(to cell: YouTubeReelCell) {
        guard let videoId = cell.item?.videoId else { return }
        if cell.player?.videoId == videoId { return }
        cell.attach(pool.player(for: videoId))
    }

    /// The current clip won't play: give YouTube a moment, then move on
    /// quietly; the notice only after several in a row (ReelSkipPolicy).
    private func clipFailed(_ item: ReelItem) {
        guard isCurrent(item), pendingSkipKey != item.key else { return }
        session?.unplayable = true
        pendingSkipKey = item.key
        DispatchQueue.main.asyncAfter(deadline: .now() + ReelSkipPolicy.graceSeconds) { [weak self] in
            guard let self, self.pendingSkipKey == item.key, self.isCurrent(item) else { return }
            let cell = self.currentCell() as? YouTubeReelCell
            if cell?.player?.state == .playing { self.pendingSkipKey = nil; return }
            self.consecutiveFailures += 1
            let hasNext = self.currentIndex + 1 < self.items.count
            switch ReelSkipPolicy.action(consecutiveFailures: self.consecutiveFailures, hasNext: hasNext) {
            case .skip:
                let height = self.collectionView.bounds.height
                guard height > 0, !self.collectionView.isTracking, !self.collectionView.isDecelerating else { return }
                self.collectionView.setContentOffset(CGPoint(x: 0, y: CGFloat(self.currentIndex + 1) * height), animated: true)
            case .showNotice:
                cell?.showUnavailable()
            }
        }
    }

    // MARK: - Watch sessions

    private func startSession() {
        guard items.indices.contains(currentIndex) else { return }
        let item = items[currentIndex]
        session = ReelWatchSession(key: item.key, interests: item.interests, channel: item.channelKey, startedAt: Date())
        session?.liked = liked.contains(item.key)
    }

    private func endSession(strong: Bool = false) {
        guard var finished = session else { return }
        finished.end(at: Date())
        session = nil
        if let token = finished.sessionToken { sessionTokens.append(token); sessionTokens = Array(sessionTokens.suffix(8)) }
        ReelEventOutbox.shared.add(finished.event, strong: strong || finished.liked || finished.notForMe || finished.reported || finished.hideChannel)
    }

    private func isCurrent(_ item: ReelItem?) -> Bool {
        guard let item, items.indices.contains(currentIndex) else { return false }
        return items[currentIndex].key == item.key
    }

    // MARK: - Buttons

    private func handle(_ action: ReelRailView.Action, for item: ReelItem, cell: UICollectionViewCell) {
        guard isCurrent(item) else { return }
        switch action {
        case .like:
            let nowLiked = !liked.contains(item.key)
            if nowLiked { liked.insert(item.key) } else { liked.remove(item.key) }
            session?.liked = nowLiked
            (cell as? YouTubeReelCell)?.rail.setLiked(nowLiked)
            (cell as? MomentReelCell)?.rail.setLiked(nowLiked)
            if nowLiked { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
            keepHeart(nowLiked, on: item)
            // A clip about a place: the heart offers to save the place
            if nowLiked, item.kind == .youtube, let place = item.place { offerToSave(place) }
        case .notForMe:
            session?.notForMe = true
            removeCurrent(message: "Got it. Fewer like this.")
        case .sound:
            muted.toggle()
            if let yt = cell as? YouTubeReelCell {
                muted ? yt.player?.mute() : yt.player?.unmute()
                yt.rail.setMuted(muted)
            }
            (cell as? MomentReelCell)?.setMuted(muted)
        case .share:
            share(item, from: cell)
        case .more:
            more(item, from: cell)
        }
    }

    private func removeCurrent(message: String) {
        guard items.indices.contains(currentIndex) else { return }
        endSession(strong: true)
        items.remove(at: currentIndex)
        collectionView.performBatchUpdates {
            collectionView.deleteItems(at: [IndexPath(item: currentIndex, section: 0)])
        } completion: { [weak self] _ in
            guard let self else { return }
            self.currentIndex = min(self.currentIndex, max(0, self.items.count - 1))
            self.startSession()
            self.playCurrent()
            if self.currentIndex >= self.items.count - 3 { self.loadMore() }
        }
        showNote(message)
    }

    private func share(_ item: ReelItem, from cell: UICollectionViewCell) {
        // A YouTube clip shares a FavCircles link that opens it in Reels for
        // You (or plays it on our page without the app), as one card
        let activityItem: Any
        switch item.kind {
        case .youtube:
            guard let videoId = item.videoId,
                  let url = ReelShareLink.url(videoId: videoId, fromUserId: AuthService.shared.currentUser?.id) else { return }
            activityItem = LinkPreviewItem(url: url, title: ReelShareLink.title(for: item.title),
                                           image: (cell as? YouTubeReelCell)?.thumbnailImage)
        case .moment:
            guard let url = item.moment.flatMap({ URL(string: "\(ShareLinks.base)/video/\($0.id)") }) else { return }
            activityItem = ShareAddress.branded(url)
        case .shared:
            // The original reel's own link (it's someone else's video)
            guard let url = item.shared.flatMap({ URL(string: $0.url) }) else { return }
            activityItem = url
        }
        let sheet = UIActivityViewController(activityItems: [activityItem], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = cell
        present(sheet, animated: true)
        AnalyticsService.shared.logEvent("reels_shared", parameters: ["kind": item.kind.rawValue])
    }

    private func more(_ item: ReelItem, from cell: UICollectionViewCell) {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []
        switch item.kind {
        case .youtube:
            if let videoId = item.videoId, let url = URL(string: "https://www.youtube.com/shorts/\(videoId)") {
                actions.append((title: "Watch on YouTube", style: .default, handler: { UIApplication.shared.open(url) }))
            }
            actions.append((title: "Hide clips from \(item.channel ?? "this channel")", style: .default, handler: { [weak self] in
                self?.session?.hideChannel = true
                self?.removeCurrent(message: "You won't see \(item.channel ?? "that channel") here again.")
            }))
            actions.append((title: "Report this clip", style: .destructive, handler: { [weak self] in
                guard let self, let videoId = item.videoId else { return }
                self.session?.reported = true
                self.presentContentModerationSheet(contentType: "reel", contentId: videoId, ownerId: "", ownerName: nil, sourceView: cell)
                self.removeCurrent(message: "Thanks. You won't see it again.")
            }))
        case .shared:
            guard let shared = item.shared else { return }
            actions.append((title: SharedReelEmbed.openTitle(platform: shared.platform), style: .default, handler: { [weak self] in
                self?.openOriginal(shared)
            }))
            if shared.mine == true {
                actions.append((title: "Remove my share", style: .destructive, handler: { [weak self] in
                    ReelsService.shared.removeShare(key: shared.key)
                    self?.removeCurrent(message: "Removed. Your network won't see it from you.")
                }))
            }
            actions.append((title: "Hide this reel", style: .default, handler: { [weak self] in
                ReelsService.shared.hideShared(key: shared.key)
                self?.session?.notForMe = true
                self?.removeCurrent(message: "Hidden. You won't see it again.")
            }))
            actions.append((title: "Report this reel", style: .destructive, handler: { [weak self] in
                ReelsService.shared.reportShared(key: shared.key, reason: nil)
                self?.session?.reported = true
                self?.removeCurrent(message: "Thanks. We'll take a look, and you won't see it again.")
            }))
        case .moment:
            guard let moment = item.moment else { return }
            actions.append((title: "Show fewer from \(moment.user?.displayName ?? "this friend") here", style: .default, handler: { [weak self] in
                self?.session?.hideChannel = true
                self?.removeCurrent(message: "Their Moments stay in the Moments tab.")
            }))
            actions.append((title: "Report or block", style: .destructive, handler: { [weak self] in
                self?.presentContentModerationSheet(contentType: "moment", contentId: moment.id, ownerId: moment.userId,
                                                    ownerName: moment.user?.displayName, sourceView: cell) { [weak self] in
                    self?.removeCurrent(message: "Hidden.")
                }
            }))
        }
        AlertPresenter.showActionSheet(title: nil, message: nil, actions: actions, from: self, sourceView: cell)
    }

    /// The reel in its own app (TikTok always; Instagram and YouTube from More)
    private func openOriginal(_ shared: SharedReel) {
        guard let url = URL(string: shared.url) else { return }
        endSession(strong: true)
        UIApplication.shared.open(url)
        AnalyticsService.shared.logEvent("reels_shared_opened_original", parameters: ["platform": shared.platform])
    }

    private func openPlace(for item: ReelItem) {
        // Leaving for the place page pauses everything (Activity's viewWillDisappear)
        let navigation = navigationController ?? parent?.navigationController
        if let place = item.place {
            let loading = AlertPresenter.showLoading(message: "Loading place...", from: self)
            GlobalPlaceService.shared.getGlobalPlace(id: place.globalPlaceId) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        switch result {
                        case .success(let response):
                            navigation?.pushViewController(PlaceDetailViewController(place: response.bestDetailPlace()), animated: true)
                        case .failure(let error):
                            self?.showError(error)
                        }
                    }
                }
            }
        } else if let moment = item.moment {
            PlaceService.shared.fetchPlaceById(id: moment.placeId) { [weak self] result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let place): navigation?.pushViewController(PlaceDetailViewController(place: place), animated: true)
                    case .failure(let error): self?.showError(error)
                    }
                }
            }
        }
        AnalyticsService.shared.logEvent("reels_place_opened", parameters: ["kind": item.kind.rawValue])
    }
}

extension ReelsForYouViewController: UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { items.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let item = items[indexPath.item]
        switch item.kind {
        case .youtube:
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: YouTubeReelCell.reuseId, for: indexPath) as! YouTubeReelCell
            cell.pool = pool
            cell.configure(item, muted: muted)
            attachPlayer(to: cell)
            if item.liked == true, !unliked.contains(item.key) { liked.insert(item.key) }
            cell.rail.setLiked(liked.contains(item.key))
            cell.rail.onAction = { [weak self, weak cell] action in
                guard let self, let cell else { return }
                self.handle(action, for: item, cell: cell)
            }
            cell.placeChip.onTap = { [weak self] in self?.openPlace(for: item) }
            cell.onStateChange = { [weak self] state in
                guard let self, self.isCurrent(item) else { return }
                let now = Date()
                switch state {
                case .ready: self.playCurrent()
                case .playing:
                    // A clip that plays after an error is playable after all
                    self.session?.unplayable = false
                    self.consecutiveFailures = 0
                    self.pendingSkipKey = nil
                    self.session?.didStartPlaying(at: now)
                case .paused, .buffering: self.session?.didPause(at: now)
                case .ended: self.session?.didReachEnd()
                case .failed: self.clipFailed(item)
                case .idle: break
                }
            }
            cell.onProgress = { [weak self] _, duration in
                guard let self, self.isCurrent(item) else { return }
                self.session?.setDuration(seconds: duration)
            }
            return cell
        case .shared:
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: SharedReelCell.reuseId, for: indexPath) as! SharedReelCell
            cell.configure(item)
            cell.rail.onAction = { [weak self, weak cell] action in
                guard let self, let cell else { return }
                self.handle(action, for: item, cell: cell)
            }
            cell.onOpenOriginal = { [weak self] in
                guard let self, let shared = item.shared else { return }
                self.openOriginal(shared)
            }
            cell.onPlaying = { [weak self] in
                guard let self, self.isCurrent(item) else { return }
                self.session?.didStartPlaying(at: Date())
            }
            return cell
        case .moment:
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: MomentReelCell.reuseId, for: indexPath) as! MomentReelCell
            cell.configure(item, muted: muted)
            if item.moment?.likedByCurrentUser == true, !unliked.contains(item.key) { liked.insert(item.key) }
            if liked.contains(item.key) { cell.rail.setLiked(true) }
            cell.rail.onAction = { [weak self, weak cell] action in
                guard let self, let cell else { return }
                self.handle(action, for: item, cell: cell)
            }
            cell.placeChip.onTap = { [weak self] in self?.openPlace(for: item) }
            cell.onPlaying = { [weak self] in
                guard let self, self.isCurrent(item) else { return }
                self.session?.didStartPlaying(at: Date())
            }
            cell.onEnded = { [weak self] in
                guard let self, self.isCurrent(item) else { return }
                self.session?.didReachEnd()
            }
            cell.onProgress = { [weak self] _, duration in
                guard let self, self.isCurrent(item) else { return }
                self.session?.setDuration(seconds: duration)
            }
            return cell
        }
    }

    func collectionView(_ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
        (cell as? SharedReelCell)?.stop()
    }

    func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
        if let yt = cell as? YouTubeReelCell { attachPlayer(to: yt) }
        // The first cell of a fresh page appears after reloadData: start it
        if indexPath.item == currentIndex { DispatchQueue.main.async { [weak self] in self?.playCurrent() } }
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { settle() }
    }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { settle() }
}

/// The reels' pager. When its size changes (card ↔ full screen) it lands
/// exactly on the current reel, so one reel shows at a time and it is the one
/// playing (Wes, 2026-12-15: "Only one video should show at a time and
/// play"). It keeps re-landing on later layout passes until it is there (the
/// layout may still be settling), and a finger on the screen ends that.
final class ReelPagesCollectionView: UICollectionView {
    /// The reel that should be in view (nil = nothing loaded)
    var currentPage: (() -> Int?)?
    private var laidOutSize: CGSize = .zero
    private var needsLanding = false

    override func layoutSubviews() {
        let size = bounds.size
        if size != laidOutSize, size.width > 0, size.height > 0 {
            laidOutSize = size
            needsLanding = true
            collectionViewLayout.invalidateLayout()
        }
        super.layoutSubviews()
        landIfNeeded()
    }

    private func landIfNeeded() {
        guard needsLanding else { return }
        if isTracking || isDragging || isDecelerating { needsLanding = false; return }
        guard bounds.height > 0, let page = currentPage?() else { return }
        let target = CGFloat(page) * bounds.height
        // The page must exist in the content first
        guard contentSize.height >= target + bounds.height - 0.5 else { return }
        if abs(contentOffset.y - target) > 0.5 {
            contentOffset = CGPoint(x: 0, y: target)
        }
        needsLanding = false
    }
}

/// The note's pill: room around the words
private final class PaddedNoteLabel: UILabel {
    private let insets = UIEdgeInsets(top: 7, left: 14, bottom: 7, right: 14)
    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: insets)) }
    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(width: size.width + insets.left + insets.right, height: size.height + insets.top + insets.bottom)
    }
    override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines numberOfLines: Int) -> CGRect {
        let inner = super.textRect(forBounds: bounds.inset(by: insets), limitedToNumberOfLines: numberOfLines)
        return inner.inset(by: UIEdgeInsets(top: -insets.top, left: -insets.left, bottom: -insets.bottom, right: -insets.right))
    }
}
