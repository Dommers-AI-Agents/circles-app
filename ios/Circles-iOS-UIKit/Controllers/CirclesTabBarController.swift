import UIKit
import FavWidgets

class CirclesTabBarController: UITabBarController, UITabBarControllerDelegate {
    
    private var badgeObservers: [NSObjectProtocol] = []
    private let offlineBanner = OfflineBannerView()
    private var messagesBadgeTimer: Timer?
    private var networkBadgeTimer: Timer?
    private var macKeyCommands: [UIKeyCommand] = []
    
    // Check if running on Mac
    private var isRunningOnMac: Bool {
        #if targetEnvironment(macCatalyst)
        return true
        #else
        return ProcessInfo.processInfo.isiOSAppOnMac
        #endif
    }
    
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)

        // Signing in with Google/Apple/Facebook skips the registration form,
        // so those accounts never get asked for a zipcode — and location is the
        // strongest suggestion signal available to someone who hasn't saved any
        // places yet. This derives it silently where it can and only asks when
        // it can't. No-ops entirely once a zipcode is known.
        ZipcodeCaptureService.shared.captureIfNeeded(from: self)
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        // Use appropriate setup based on platform
        if isRunningOnMac {
            setupTabsForMac()
            setupTabBarAppearanceForMac()
            setupKeyboardShortcuts()
        } else {
            setupTabs()
            setupTabBarAppearance()
        }
        
        refreshMeTabAvatar()
        setupBadgeObservers()
        setupNotificationObservers()
        setupOfflineBanner()
        setupHomeButtonLongPress()
        
        // Set self as delegate
        self.delegate = self
        
        // Update badges on load
        updateMessagesBadge()
        updateNetworkBadge()
        updateMeBadge()
        
        // Set initial messages tab state (default is Circles tab which is index 0)
        MessagingManager.shared.setMessagesTabActive(selectedIndex == 2)
        
        // Configure API logging level
        #if DEBUG
        // For debug builds, you can set verbose logging if needed
        // APIService.shared.setLogLevel(APIService.APILogLevel.verbose)
        APIService.shared.setLogLevel(APIService.APILogLevel.errors) // Only errors by default
        #else
        // For release builds, only log errors
        APIService.shared.setLogLevel(APIService.APILogLevel.errors)
        #endif
    }
    
    deinit {
        NetworkMonitor.shared.removeObserver(id: "CirclesTabBarController")
        badgeObservers.forEach { NotificationCenter.default.removeObserver($0) }
        messagesBadgeTimer?.invalidate()
        networkBadgeTimer?.invalidate()
    }
    
    private func setupTabBarAppearance() {
        // Customize tab bar appearance
        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        appearance.backgroundColor = Constants.Colors.secondaryBackground
        
        // Configure item appearance
        appearance.stackedLayoutAppearance.normal.iconColor = Constants.Colors.secondaryLabel
        appearance.stackedLayoutAppearance.normal.titleTextAttributes = [.foregroundColor: Constants.Colors.secondaryLabel]
        
        appearance.stackedLayoutAppearance.selected.iconColor = Constants.Colors.primary
        appearance.stackedLayoutAppearance.selected.titleTextAttributes = [.foregroundColor: Constants.Colors.primary]
        
        tabBar.standardAppearance = appearance
        if #available(iOS 15.0, *) {
            tabBar.scrollEdgeAppearance = appearance
        }
        
        // Set tint color for selected items
        tabBar.tintColor = Constants.Colors.primary
    }
    
    private func setupTabs() {
        // Create view controllers for each tab
        let circlesVC = UINavigationController(rootViewController: CirclesHomeViewController())
        circlesVC.tabBarItem = UITabBarItem(title: "Home", image: UIImage(systemName: "circle.grid.2x2"), tag: 0)
        
        let networkVC = UINavigationController(rootViewController: MyNetworkViewController())
        networkVC.tabBarItem = UITabBarItem(title: "My Network", image: UIImage(systemName: "person.2"), tag: 1)
        
        let messagesVC = UINavigationController(rootViewController: ConversationsListViewController())
        messagesVC.tabBarItem = UITabBarItem(title: "Messages", image: UIImage(systemName: "message"), tag: 2)
        
        // Discover tab commented out for now
        // let discoverVC = UINavigationController(rootViewController: DiscoverViewController())
        // discoverVC.tabBarItem = UITabBarItem(title: "Discover", image: UIImage(systemName: "magnifyingglass"), tag: 3)
        
        let profileVC = UINavigationController(rootViewController: ProfileViewController())
        profileVC.tabBarItem = UITabBarItem(title: "Me", image: UIImage(systemName: "person"), tag: 3)
        
        // Set view controllers to tab bar in the new order (without Discover)
        self.viewControllers = [circlesVC, networkVC, messagesVC, profileVC]
    }
    
    private func setupTabsForMac() {
        // Create view controllers for each tab with Mac-optimized icons
        let circlesVC = UINavigationController(rootViewController: CirclesHomeViewController())
        let circlesImage = UIImage(systemName: "circle.grid.2x2.fill") ?? UIImage(systemName: "circle.grid.2x2")!
        circlesVC.tabBarItem = UITabBarItem(title: nil, image: circlesImage, tag: 0)
        
        let networkVC = UINavigationController(rootViewController: MyNetworkViewController())
        let networkImage = UIImage(systemName: "person.2.fill") ?? UIImage(systemName: "person.2")!
        networkVC.tabBarItem = UITabBarItem(title: nil, image: networkImage, tag: 1)
        
        let messagesVC = UINavigationController(rootViewController: ConversationsListViewController())
        let messagesImage = UIImage(systemName: "message.fill") ?? UIImage(systemName: "message")!
        messagesVC.tabBarItem = UITabBarItem(title: nil, image: messagesImage, tag: 2)
        
        // Discover tab commented out for now
        // let discoverVC = UINavigationController(rootViewController: DiscoverViewController())
        // let discoverImage = UIImage(systemName: "magnifyingglass.circle.fill") ?? UIImage(systemName: "magnifyingglass")!
        // discoverVC.tabBarItem = UITabBarItem(title: nil, image: discoverImage, tag: 3)
        
        let profileVC = UINavigationController(rootViewController: ProfileViewController())
        let profileImage = UIImage(systemName: "person.circle.fill") ?? UIImage(systemName: "person")!
        profileVC.tabBarItem = UITabBarItem(title: nil, image: profileImage, tag: 3)
        
        // Set view controllers (without Discover)
        self.viewControllers = [circlesVC, networkVC, messagesVC, profileVC]
        
        // Configure icon sizes for Mac
        if #available(iOS 13.0, *) {
            let iconSize = UIImage.SymbolConfiguration(pointSize: 18, weight: .medium)
            viewControllers?.forEach { vc in
                vc.tabBarItem.image = vc.tabBarItem.image?.withConfiguration(iconSize)
            }
        }
    }
    
    private func setupTabBarAppearanceForMac() {
        // Customize tab bar appearance for Mac with compact design
        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        appearance.backgroundColor = Constants.Colors.secondaryBackground
        
        // Make the tab bar more compact
        appearance.compactInlineLayoutAppearance = appearance.inlineLayoutAppearance
        appearance.stackedLayoutAppearance.normal.iconColor = Constants.Colors.secondaryLabel
        appearance.stackedLayoutAppearance.selected.iconColor = Constants.Colors.primary
        
        // Remove title positioning to save space
        appearance.stackedLayoutAppearance.normal.titlePositionAdjustment = UIOffset(horizontal: 0, vertical: 100)
        appearance.stackedLayoutAppearance.selected.titlePositionAdjustment = UIOffset(horizontal: 0, vertical: 100)
        
        tabBar.standardAppearance = appearance
        if #available(iOS 15.0, *) {
            tabBar.scrollEdgeAppearance = appearance
        }
        
        // Set tint color for selected items
        tabBar.tintColor = Constants.Colors.primary
        
        // Additional Mac-specific adjustments
        tabBar.itemPositioning = .centered
        tabBar.itemSpacing = 20 // Tighter spacing between items
    }
    
    // MARK: - Badge Management
    
    private func setupBadgeObservers() {
        // Listen for unread message count changes
        let messagesObserver = NotificationCenter.default.addObserver(
            forName: .unreadMessagesCountChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.updateMessagesBadge()
        }
        badgeObservers.append(messagesObserver)
        
        // Listen for pending connection requests
        let networkObserver = NotificationCenter.default.addObserver(
            forName: .pendingConnectionsCountChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.updateNetworkBadge()
        }
        badgeObservers.append(networkObserver)

        // Listen for ownership-claim reviews (approve/deny clears the Me badge)
        let claimsObserver = NotificationCenter.default.addObserver(
            forName: .storeClaimsChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.updateMeBadge()
        }
        badgeObservers.append(claimsObserver)

        // New claims usually land via push while backgrounded — re-check the
        // pending count whenever the app comes back to the foreground
        let foregroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.updateMeBadge()
        }
        badgeObservers.append(foregroundObserver)
    }
    
    /// "You're offline — showing saved data" under the status bar for as long
    /// as the phone has no path to the network. `NetworkMonitor` replays the
    /// current state on subscribe, so the first paint is right too.
    private func setupOfflineBanner() {
        offlineBanner.install(in: view, below: view.safeAreaLayoutGuide)
        NetworkMonitor.shared.addObserver(id: "CirclesTabBarController") { [weak self] isConnected in
            self?.offlineBanner.setOffline(!isConnected, animated: self?.view.window != nil)
        }
    }

    /// The Me tab wears your profile picture instead of the `person` glyph
    /// (Wes, 2026-11-24). The item is mutated in place so its badge survives;
    /// the selected state gets a ring because a photo can't take the tint.
    @objc private func refreshMeTabAvatar() {
        guard let item = viewControllers?.last?.tabBarItem else { return }
        let diameter: CGFloat = isRunningOnMac ? 22 : 26
        guard let avatar = MeAvatar.image(diameter: diameter) else {
            // Signed out: back to the glyph
            let glyph = isRunningOnMac
                ? UIImage(systemName: "person.circle.fill",
                          withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .medium))
                : UIImage(systemName: "person")
            item.image = glyph
            item.selectedImage = nil
            return
        }
        item.image = avatar
        item.selectedImage = MeAvatar.image(
            diameter: diameter,
            ring: Constants.Colors.primary.resolvedColor(with: traitCollection)
        )
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        // The ring colour is baked into the image, so redraw it for light/dark
        if previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle {
            refreshMeTabAvatar()
        }
    }

    private func setupNotificationObservers() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(refreshMeTabAvatar), name: .meAvatarDidChange, object: nil
        )

        // Handle navigation from push notifications
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToMessages),
            name: .navigateToMessages,
            object: nil
        )
        
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToNetwork),
            name: .navigateToNetwork,
            object: nil
        )
        
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToCircle(_:)),
            name: .navigateToCircle,
            object: nil
        )
        
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToDailySummary(_:)),
            name: .navigateToDailySummary,
            object: nil
        )

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToAllPlacesMap(_:)),
            name: .navigateToAllPlacesMap,
            object: nil
        )

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToCreateWallet),
            name: .navigateToCreateWallet,
            object: nil
        )

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToHomeWidget(_:)),
            name: .navigateToHomeWidget,
            object: nil
        )
        // Order ahead pushes: the customer's order, the store's Orders screen
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToStoreOrder(_:)), name: .navigateToStoreOrder, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToVenueOrders(_:)), name: .navigateToVenueOrders, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToVenueFeedback(_:)), name: .navigateToVenueFeedback, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToVenueReceipts(_:)), name: .navigateToVenueReceipts, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToVenueWaitlist(_:)), name: .navigateToVenueWaitlist, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToPlaceApprovals(_:)), name: .navigateToPlaceApprovals, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(navigateToAdminDashboard(_:)), name: .navigateToAdminDashboard, object: nil)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(refreshHomeWidget(_:)),
            name: .refreshHomeWidget,
            object: nil
        )

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToPiggyBank),
            name: .navigateToPiggyBank,
            object: nil
        )

        // These four were POSTED by the push-tap router since forever but
        // observed by nobody — place/comment/suggestion/activity pushes
        // silently went nowhere.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToPlaceNotification(_:)),
            name: .navigateToPlace,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToConversationNotification(_:)),
            name: .navigateToConversation,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToSuggestionsNotification),
            name: .navigateToSuggestions,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToActivityFeed),
            name: .navigateToActivity,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(navigateToCheckInNotification(_:)),
            name: .navigateToCheckIn,
            object: nil
        )
    }

    /// "You're near <saved place>" banner tap or a "Check in at <place>" quick
    /// action → the check-in sheet with that place pre-filled. The place comes
    /// from the disk cache (it was planned from there), with a network fetch
    /// as the fallback. No place id (the static "Check In" quick action) →
    /// the sheet with its place picker.
    @objc private func navigateToCheckInNotification(_ note: Notification) {
        guard let userId = AuthService.shared.getUserId() else { return }

        func present(_ place: Place?) {
            var top: UIViewController = self
            while let presented = top.presentedViewController { top = presented }
            guard !(top is CheckInViewController),
                  !((top as? UINavigationController)?.viewControllers.first is CheckInViewController) else { return }
            CheckInViewController.present(from: top, prefilledPlace: place)
        }

        guard let placeId = note.object as? String, !placeId.isEmpty else {
            present(nil)
            return
        }

        PlacesDiskCache.shared.load(userId: userId) { cached in
            if let place = cached?.first(where: { $0.id == placeId }) {
                present(place)
                return
            }
            PlaceService.shared.fetchPlaceById(id: placeId) { result in
                DispatchQueue.main.async {
                    if case .success(let place) = result { present(place) }
                }
            }
        }
    }
    
    private func updateMessagesBadge() {
        // Cancel any existing timer
        messagesBadgeTimer?.invalidate()
        
        // Debounce the update by 0.5 seconds
        messagesBadgeTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in
            // Get unread messages count from MessagingManager
            let count = MessagingManager.shared.unreadCount
            DispatchQueue.main.async {
                self?.viewControllers?[2].tabBarItem.badgeValue = count > 0 ? "\(count)" : nil
                self?.updateApplicationBadge()
            }
        }
    }
    
    private func updateNetworkBadge() {
        // Cancel any existing timer
        networkBadgeTimer?.invalidate()
        
        // Debounce the update by 0.5 seconds
        networkBadgeTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in
            // Get pending connections count
            NetworkManager.shared.getPendingConnectionsCount { [weak self] count in
                DispatchQueue.main.async {
                    self?.viewControllers?[1].tabBarItem.badgeValue = count > 0 ? "\(count)" : nil
                    self?.updateApplicationBadge()
                }
            }
        }
    }
    
    /// Pending store-ownership claims mirror the storefront dot on the profile
    /// page: badge the Me tab so the reviewer knows to head there. Super-user
    /// only — regular users and store owners never see it.
    private func updateMeBadge() {
        // Super-user only, never on the first screen: after the launch rush
        LaunchPacing.afterLaunch(2) { [weak self] in self?.fetchMeBadge() }
    }

    private func fetchMeBadge() {
        RewardsService.shared.getRewardsProfile { [weak self] result in
            guard case .success(let profile) = result, profile.isSuperUser else {
                DispatchQueue.main.async { self?.viewControllers?[3].tabBarItem.badgeValue = nil }
                return
            }
            RewardsService.shared.listClaims(status: "pending") { [weak self] claimsResult in
                DispatchQueue.main.async {
                    guard case .success(let claims) = claimsResult else { return }
                    self?.viewControllers?[3].tabBarItem.badgeValue =
                        claims.isEmpty ? nil : "\(claims.count)"
                }
            }
        }
    }

    private func updateApplicationBadge() {
        // Calculate total badge count
        var totalCount = 0
        
        if let messagesCount = viewControllers?[2].tabBarItem.badgeValue,
           let count = Int(messagesCount) {
            totalCount += count
        }
        
        if let networkCount = viewControllers?[1].tabBarItem.badgeValue,
           let count = Int(networkCount) {
            totalCount += count
        }
        
        // Update app icon badge
        NotificationService.shared.updateApplicationBadge(count: totalCount)
    }
    
    // MARK: - Navigation
    
    @objc private func navigateToMessages() {
        selectedIndex = 2 // Messages tab
    }
    
    @objc private func navigateToNetwork() {
        selectedIndex = 1 // Network tab
    }
    
    @objc private func navigateToCircle(_ notification: Notification) {
        guard let circleId = notification.object as? String else { return }
        
        // Navigate to circles tab first
        selectedIndex = 0
        
        // Then navigate to specific circle
        if let navController = viewControllers?[0] as? UINavigationController,
           let circlesVC = navController.topViewController as? CirclesHomeViewController {
            circlesVC.navigateToCircle(withId: circleId)
        }
    }
    
    @objc private func navigateToDailySummary(_ notification: Notification) {
        // Navigate to Home tab (index 0)
        selectedIndex = 0

        // Tell the CirclesHomeViewController to fetch and show the daily summary.
        // Pop any pushed detail first — if a place or profile is on the stack,
        // topViewController isn't the home controller and the tap would
        // silently do nothing beyond the tab switch.
        if let navController = viewControllers?[0] as? UINavigationController {
            navController.popToRootViewController(animated: false)
            if let circlesVC = navController.viewControllers.first as? CirclesHomeViewController {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    circlesVC.fetchAndShowDailySummary()
                }
            }
        }
    }

    /// Engagement tip: open the expanded map showing all of the user's own
    /// places, zoomed to fit them. Home tab, popped to root (same reasoning as
    /// the daily-summary tap: a pushed detail would swallow the presentation).
    @objc private func navigateToAllPlacesMap(_ note: Notification) {
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController else { return }
        navController.popToRootViewController(animated: false)
        guard let circlesVC = navController.viewControllers.first as? CirclesHomeViewController else { return }
        // Weekly map-digest links carry the emailed category ("focus=cafe")
        let focusRaw = note.userInfo?["focus"] as? String
        let focus = focusRaw.flatMap { PlaceCategory(rawValue: $0) }.map { UnifiedCategory.standard($0) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            circlesVC.presentFullScreenMapShowingAllMyPlaces(focusCategory: focus)
        }
    }

    /// Push tap into a widget (e.g. a NextBar vote): Home tab → Widgets segment → that widget's page.
    /// A widget's push arrived with the app open: refetch it if the Widgets
    /// tab exists (never build it just to refresh it).
    @objc private func refreshHomeWidget(_ note: Notification) {
        guard let widgetId = note.object as? String,
              let navController = viewControllers?[0] as? UINavigationController,
              let circlesVC = navController.viewControllers.first as? CirclesHomeViewController,
              circlesVC.isViewLoaded else { return }
        circlesVC.widgetsTab.refreshWidget(id: widgetId)
    }

    // MARK: - Home button long press → widgets

    /// Press and hold Home: jump to the Widgets tab or a pinned widget from
    /// anywhere (Wes, 2026-10-08). Pins come from each widget page's pin button.
    private func setupHomeButtonLongPress() {
        let press = UILongPressGestureRecognizer(target: self, action: #selector(homeButtonLongPressed(_:)))
        press.minimumPressDuration = 0.45
        tabBar.addGestureRecognizer(press)
    }

    /// Whether `point` (in the tab bar) is on the Home tab's button.
    private func isOnHomeButton(_ point: CGPoint) -> Bool {
        // The tab buttons are controls laid out left to right; Home is first.
        // (Their view classes are private, so find them by kind and position.)
        func controls(in view: UIView) -> [UIView] {
            view.subviews.flatMap { sub -> [UIView] in
                (sub is UIControl && sub.bounds.width > 20) ? [sub] : controls(in: sub)
            }
        }
        let buttons = controls(in: tabBar).sorted { $0.convert($0.bounds, to: tabBar).minX < $1.convert($1.bounds, to: tabBar).minX }
        if let home = buttons.first, buttons.count >= (tabBar.items?.count ?? 4) {
            return home.convert(home.bounds, to: tabBar).insetBy(dx: -8, dy: -8).contains(point)
        }
        let count = CGFloat(max(tabBar.items?.count ?? 4, 1))
        return point.x < tabBar.bounds.width / count
    }

    @objc private func homeButtonLongPressed(_ press: UILongPressGestureRecognizer) {
        guard press.state == .began, isOnHomeButton(press.location(in: tabBar)) else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        let known = WidgetIconPinner.knownIds
        let pins = HomeButtonPins.valid(HomeButtonPinStore.load(), knownIds: known)
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = [
            ("All widgets", .default, { [weak self] in self?.openHomeWidget(nil) })
        ]
        let titles = Dictionary(WidgetIconPinner.descriptors.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
        for pin in pins {
            actions.append((HomeButtonPins.title(of: pin, currentTitles: titles), .default, { [weak self] in self?.openHomeWidget(pin.id) }))
        }
        let presenter = presentedViewController ?? self
        AlertPresenter.showActionSheet(
            title: "Widgets",
            message: pins.isEmpty ? "Tip: tap the pin on any widget's page to add it here." : nil,
            actions: actions, from: presenter, sourceView: tabBar,
            sourceRect: CGRect(x: 0, y: 0, width: tabBar.bounds.width / CGFloat(max(tabBar.items?.count ?? 4, 1)), height: tabBar.bounds.height)
        )
    }

    private func openHomeWidget(_ id: String?) {
        presentedViewController?.dismiss(animated: false)
        NotificationCenter.default.post(name: .navigateToHomeWidget, object: id)
    }

    /// A shared quote or a quote push: the reel straight over the current
    /// screen, without switching tabs or opening the Quotes page under it.
    /// Returns false when it couldn't (the caller falls back to the page).
    @discardableResult
    func presentQuoteReel(quoteId: String) -> Bool {
        guard let navController = viewControllers?.first as? UINavigationController,
              let home = navController.viewControllers.first as? CirclesHomeViewController,
              let reel = home.widgetsTab.quoteReelController(quoteId: quoteId) else { return false }
        var top: UIViewController = self
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        top.present(reel, animated: true)
        return true
    }

    /// The topmost screen, to present over
    private var topPresenter: UIViewController {
        var top: UIViewController = self
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }

    @objc private func navigateToStoreOrder(_ note: Notification) {
        guard let orderId = note.object as? String else { return }
        // Already looking at it: just refresh
        if let nav = topPresenter as? UINavigationController, nav.viewControllers.contains(where: { $0 is OrderStatusViewController }) {
            NotificationCenter.default.post(name: VenueOrdersViewController.ordersChanged, object: nil)
            return
        }
        let nav = UINavigationController(rootViewController: OrderStatusViewController(orderId: orderId))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToVenueOrders(_ note: Notification) {
        guard let venueId = note.object as? String else { return }
        if let nav = topPresenter as? UINavigationController, nav.viewControllers.contains(where: { $0 is VenueOrdersViewController }) {
            NotificationCenter.default.post(name: VenueOrdersViewController.ordersChanged, object: nil)
            return
        }
        if let nav = selectedViewController as? UINavigationController, nav.topViewController is VenueOrdersViewController, presentedViewController == nil {
            NotificationCenter.default.post(name: VenueOrdersViewController.ordersChanged, object: nil)
            return
        }
        let nav = UINavigationController(rootViewController: VenueOrdersViewController(venueId: venueId))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToVenueFeedback(_ note: Notification) {
        guard let venueId = note.object as? String else { return }
        let nav = UINavigationController(rootViewController: VenueFeedbackViewController(venueId: venueId))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToVenueReceipts(_ note: Notification) {
        guard let venueId = note.object as? String else { return }
        let nav = UINavigationController(rootViewController: VenueReceiptsViewController(venueId: venueId))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToVenueWaitlist(_ note: Notification) {
        guard let venueId = note.object as? String else { return }
        let nav = UINavigationController(rootViewController: VenueWaitlistViewController(venueId: venueId, settings: nil))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToPlaceApprovals(_ note: Notification) {
        let placeId = (note.object as? String).flatMap { $0 == "all" ? nil : $0 }
        let nav = UINavigationController(rootViewController: PlaceApprovalsViewController(focusId: placeId))
        nav.modalPresentationStyle = .pageSheet
        topPresenter.present(nav, animated: true)
    }

    @objc private func navigateToAdminDashboard(_ note: Notification) {
        AdminDashboardOpener.open(from: topPresenter)
    }

    @objc private func navigateToHomeWidget(_ note: Notification) {
        if note.object as? String == "quotes", let quoteId = note.userInfo?["quoteId"] as? String,
           presentQuoteReel(quoteId: quoteId) {
            return
        }
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController,
              let circlesVC = navController.viewControllers.first as? CirclesHomeViewController else { return }
        navController.popToRootViewController(animated: false)
        let widgetId = note.object as? String
        let orderId = note.userInfo?["orderId"] as? String
        let quoteId = note.userInfo?["quoteId"] as? String
        let workoutPostId = note.userInfo?["workoutPostId"] as? String
        let drinkId = note.userInfo?["drinkId"] as? String
        let motivationLineId = note.userInfo?["motivationLineId"] as? String
        let motivationSend = (note.userInfo?["motivationSend"] as? Bool) ?? false
        let eventToken = note.userInfo?["eventToken"] as? String
        let eventId = note.userInfo?["eventId"] as? String
        let runId = note.userInfo?["runId"] as? String
        let runToken = note.userInfo?["runToken"] as? String
        let careAskId = note.userInfo?["careAskId"] as? String
        let fridgeMailCardId = note.userInfo?["fridgeMailCardId"] as? String
        let clubToken = note.userInfo?["clubToken"] as? String
        let clubId = note.userInfo?["clubId"] as? String
        let clubPostId = note.userInfo?["clubPostId"] as? String
        let dogPostId = note.userInfo?["dogPostId"] as? String
        let dailyDogId = note.userInfo?["dailyDogId"] as? String
        let brewsRatingId = note.userInfo?["brewsRatingId"] as? String
        let careHealthPlanId = note.userInfo?["careHealthPlanId"] as? String
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            circlesVC.showWidgetsTab(openingWidget: widgetId, postcardOrderId: orderId, quoteId: quoteId, workoutPostId: workoutPostId,
                                     drinkId: drinkId, motivationLineId: motivationLineId, motivationSend: motivationSend,
                                     eventToken: eventToken, eventId: eventId, runId: runId, runToken: runToken,
                                     careAskId: careAskId, fridgeMailCardId: fridgeMailCardId,
                                     clubToken: clubToken, clubId: clubId, clubPostId: clubPostId,
                                     dogPostId: dogPostId, dailyDogId: dailyDogId, brewsRatingId: brewsRatingId,
                                     careHealthPlanId: careHealthPlanId)
        }
    }

    @objc private func navigateToPlaceNotification(_ note: Notification) {
        guard let placeId = note.object as? String, !placeId.isEmpty else { return }
        let showComments = (note.userInfo?["showComments"] as? Bool) ?? false
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController,
              let circlesVC = navController.viewControllers.first as? CirclesHomeViewController else { return }
        navController.popToRootViewController(animated: false)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            circlesVC.navigateToPlace(withId: placeId, showComments: showComments)
        }
    }

    @objc private func navigateToConversationNotification(_ note: Notification) {
        selectedIndex = 2 // Messages
        guard let conversationId = note.object as? String, !conversationId.isEmpty else { return }
        // The conversations list opens it once its data is ready
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            NotificationCenter.default.post(
                name: .openConversationById,
                object: conversationId
            )
        }
    }

    @objc private func navigateToSuggestionsNotification() {
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController else { return }
        navController.popToRootViewController(animated: false)
        navController.pushViewController(SuggestionsViewController(openingForYou: true), animated: true)
    }

    @objc private func navigateToActivityFeed() {
        // The activity feed lives on the home page
        selectedIndex = 0
        (viewControllers?[0] as? UINavigationController)?.popToRootViewController(animated: false)
    }

    /// "Your FavCoins settled" push: open the Piggy Bank (no coach-mark).
    @objc private func navigateToPiggyBank() {
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController else { return }
        navController.popToRootViewController(animated: false)
        let hub = RewardsHubViewController()
        hub.initialTab = .piggyBank
        navController.pushViewController(hub, animated: true)
    }

    /// Engagement tip: open the Rewards hub on the Piggy Bank tab and point a
    /// coach-mark at the wallet create/link button.
    @objc private func navigateToCreateWallet() {
        selectedIndex = 0
        guard let navController = viewControllers?[0] as? UINavigationController else { return }
        navController.popToRootViewController(animated: false)
        let hub = RewardsHubViewController()
        hub.initialTab = .piggyBank
        hub.showWalletCoachMarkOnAppear = true
        navController.pushViewController(hub, animated: true)
    }

    // MARK: - UITabBarControllerDelegate
    
    func tabBarController(_ tabBarController: UITabBarController, shouldSelect viewController: UIViewController) -> Bool {
        // Check if user tapped the same tab they're already on
        if let currentIndex = viewControllers?.firstIndex(of: selectedViewController ?? UIViewController()),
           let tappedIndex = viewControllers?.firstIndex(of: viewController),
           currentIndex == tappedIndex {
            
            // User tapped the same tab - trigger refresh for that tab
            if let navController = viewController as? UINavigationController {
                switch currentIndex {
                case 0: // Home tab
                    // Whatever is pushed on top, the search under it goes.
                    (navController.viewControllers.first as? CirclesHomeViewController)?.resetSearch()
                    if let circlesVC = navController.topViewController as? CirclesHomeViewController {
                        circlesVC.resetContentTabToActivity()
                        circlesVC.scrollToTop()
                        circlesVC.resetMapToDefault()
                        circlesVC.refreshData()
                    }
                case 1: // My Network tab
                    if let networkVC = navController.topViewController as? MyNetworkViewController {
                        networkVC.loadData()
                    }
                case 2: // Messages tab
                    if let messagesVC = navController.topViewController as? ConversationsListViewController {
                        messagesVC.refreshConversations()
                    }
                case 3: // Profile tab — re-tap returns to the default state
                    // Pop any pushed detail so we're on the profile root
                    navController.popToRootViewController(animated: false)
                    if let profileVC = navController.viewControllers.first as? ProfileViewController {
                        profileVC.resetToDefaultState()
                        profileVC.loadData()
                    }
                default:
                    break
                }
            }
        }
        
        return true // Allow the selection to proceed
    }
    
    func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        // Update MessagingManager based on selected tab
        let isMessagesTab = tabBarController.selectedIndex == 2
        MessagingManager.shared.setMessagesTabActive(isMessagesTab)
        
        // Coming to Home from another tab never lands on an old search.
        if tabBarController.selectedIndex == 0,
           let navController = viewController as? UINavigationController,
           let circlesVC = navController.viewControllers.first as? CirclesHomeViewController {
            circlesVC.resetSearch()
        }

        // Clear pending requests when switching to Profile tab
        if tabBarController.selectedIndex == 3 { // Profile tab (was 4, now 3 without Discover)
            APIService.shared.clearPendingRequests()
            // Switching to Me also returns the profile to its default state
            // (Circles tab, top). Re-tap on the same tab is handled in
            // shouldSelect; this covers switching in from another tab.
            if let navController = viewController as? UINavigationController,
               let profileVC = navController.viewControllers.first as? ProfileViewController,
               navController.viewControllers.count == 1 {
                profileVC.resetToDefaultState()
            }
        }
    }
    
    // MARK: - Keyboard Shortcuts for Mac
    
    private func setupKeyboardShortcuts() {
        #if targetEnvironment(macCatalyst)
        // Add keyboard shortcuts for tab navigation
        macKeyCommands = [
            UIKeyCommand(title: "Home", action: #selector(selectTab1), input: "1", modifierFlags: .command),
            UIKeyCommand(title: "My Network", action: #selector(selectTab2), input: "2", modifierFlags: .command),
            UIKeyCommand(title: "Messages", action: #selector(selectTab3), input: "3", modifierFlags: .command),
            // UIKeyCommand(title: "Discover", action: #selector(selectTab4), input: "4", modifierFlags: .command),
            UIKeyCommand(title: "Me", action: #selector(selectTab4), input: "4", modifierFlags: .command)
        ]
        #endif
    }
    
    override var keyCommands: [UIKeyCommand]? {
        return isRunningOnMac ? macKeyCommands : nil
    }
    
    @objc private func selectTab1() {
        selectedIndex = 0
    }
    
    @objc private func selectTab2() {
        selectedIndex = 1
    }
    
    @objc private func selectTab3() {
        selectedIndex = 2
    }
    
    @objc private func selectTab4() {
        selectedIndex = 3 // Profile tab (Me)
    }
    
    // Commented out - Discover tab no longer in use
    // @objc private func selectTab5() {
    //     selectedIndex = 4
    // }
}
