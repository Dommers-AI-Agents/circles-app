import UIKit
import SafariServices
import UserNotifications

class SettingsViewController: BaseTableViewController {
    
    // MARK: - Properties
    private var notificationPermissionStatus: String = "Checking..."
    
    private enum Section: Int, CaseIterable {
        case admin          // super users only: the web dashboard
        case subscription
        case data
        case account
        case privacy
        case notifications
        case about
        case tutorial
        case danger
        
        var title: String {
            switch self {
            case .admin: return "Admin"
            case .subscription: return "Subscriptions"
            case .data: return "Data"
            case .account: return "Account"
            case .privacy: return "Privacy"
            case .notifications: return "Notifications"
            case .about: return "About"
            case .tutorial: return "Tutorial"
            case .danger: return "Danger Zone"
            }
        }
    }

    private enum AdminRow: Int, CaseIterable {
        case dashboard
        case joinCode       // the generic Join FavCircles code: its QR, NFC stickers, App Clip card
        case sellSheet      // the printable store-owner sell sheet, hosted on the website
        case friendCoins    // the printed compass coins: make one, write its NFC chip (2026-12-05)
    }

    /// Lives on favcircles.com so a new sheet never needs an app build.
    private static let sellSheetURL = URL(string: "https://favcircles.com/FavCircles-Founding-Store-Sell-Sheet.pdf")!

    private enum SubscriptionRow: Int, CaseIterable {
        case status
        case manage
        
        var title: String {
            switch self {
            case .status: return "Premium Status"
            case .manage: return "Manage Subscriptions"
            }
        }
    }
    
    /// The saved birthday (MM-DD), for the Birthday treats row
    private var birthday: String?

    private enum DataRow: Int, CaseIterable {
        case myOrders
        /// Stores you earn with can send a birthday reward (2026-11-09)
        case birthday
        case importPlaces
        case exportData
        case homeShortcuts
        /// The lively Activity feed, on this phone (2026-11-16)
        case livelyFeed
        /// The new chat look, on this phone (2026-11-23)
        case chatLook
        /// Grouped activities as one swipeable card, on this phone (2026-11-24)
        case groupPages
        /// Different people's activity at one place as one card, on this phone (2026-12-16)
        case groupByPlace
        /// A person's visits to one place as one card; nudged order (2026-12-18)
        case smartOrder
        /// People and places you asked to see less of in Activity (2026-12-18)
        case mutedInActivity
        /// The Reels for You bar at the top of Activity, on this phone (2026-12-15)
        case reelsForYou
        /// One bar that swaps Activity and Reels, on this phone (2026-12-17)
        case reelsSwitcher
        /// Order, the line, rewards and Check in as tiles under a place's photo (2026-12-04)
        case placeActionBar
        /// A store owner's welcome + owner tour after a store setup code (2026-12-12)
        case ownerTour
        /// "Your store" on Home for a store's team (2026-12-14)
        case homeStoreCard
        /// One gold coin into a slot when FavCoins are earned (2026-12-08)
        case coinDeposit
        /// Lists on a color wash, as cards (2026-12-08)
        case richScreens
        /// "Share a Moment" button, Photo / Video, tags up front (2026-12-14)
        case momentShare
        /// A walk through a new connection's profile when a request is accepted (2026-12-14)
        case connectionWalk
        /// A saved store's code opens a card with next steps (2026-12-18)
        case welcomeBackCard

        var title: String {
            switch self {
            case .myOrders: return "My Orders"
            case .birthday: return StoreAutomationsCopy.birthdayRowTitle
            case .importPlaces: return "Import Places"
            case .exportData: return "Export My Data"
            case .homeShortcuts: return "Home Screen Shortcuts"
            case .livelyFeed: return ActivityFeedPreference.rowTitle
            case .chatLook: return ChatLookPreference.rowTitle
            case .groupPages: return ActivityFeedPreference.groupPagesRowTitle
            case .groupByPlace: return ActivityFeedPreference.groupByPlaceRowTitle
            case .smartOrder: return ActivityFeedPreference.smartOrderRowTitle
            case .mutedInActivity: return "Muted in Activity"
            case .reelsForYou: return ReelsForYouPreference.rowTitle
            case .reelsSwitcher: return ReelsForYouPreference.switcherRowTitle
            case .placeActionBar: return PlaceActionBarPreference.rowTitle
            case .ownerTour: return StoreOwnerTourPreference.rowTitle
            case .homeStoreCard: return HomeStoreCardPreference.rowTitle
            case .coinDeposit: return CoinDepositPreference.rowTitle
            case .richScreens: return RichScreensPreference.rowTitle
            case .momentShare: return MomentSharePreference.rowTitle
            case .connectionWalk: return ConnectionWalkPreference.rowTitle
            case .welcomeBackCard: return WelcomeBackCardPreference.rowTitle
            }
        }
    }
    
    private enum AccountRow: Int, CaseIterable {
        case email
        case changePassword
        case passkey
        case manageAccounts
        case logout

        var title: String {
            switch self {
            case .email: return "Email"
            case .changePassword: return "Change Password"
            case .passkey: return "Set Up Passkey"
            case .manageAccounts: return "Manage Accounts"
            case .logout: return "Log Out"
            }
        }
    }
    
    private enum PrivacyRow: Int, CaseIterable {
        // Public (default) or private profile (Wes, 2026-11-02): a switch
        case privateProfile
        // People asking to follow a private profile
        case followRequests
        // Replaced "Profile Visibility", an action sheet whose three choices
        // did nothing. This one opens the account-level activity grid.
        case activityVisibility
        // Replaced the old "Circle Sharing" stub, which only offered a
        // Public/Private default and never did anything.
        case innerCircle
        
        var title: String {
            switch self {
            case .privateProfile: return "Private Profile"
            case .followRequests: return "Follow Requests"
            case .activityVisibility: return ActivityPrivacy.Copy.screenTitle
            case .innerCircle: return "Inner Circles"
            }
        }
    }
    
    private enum NotificationRow: Int, CaseIterable {
        case pushNotifications
        case troubleshoot
        
        var title: String {
            switch self {
            case .pushNotifications: return "Push Notifications"
            case .troubleshoot: return "Troubleshoot Notifications"
            }
        }
    }
    
    private enum AboutRow: Int, CaseIterable {
        case version
        case termsOfService
        case privacyPolicy
        
        var title: String {
            switch self {
            case .version: return "Version"
            case .termsOfService: return "Terms of Service"
            case .privacyPolicy: return "Privacy Policy"
            }
        }
    }
    
    private enum TutorialRow: Int, CaseIterable {
        case helpCenter
        case watchTutorial
        case resetTutorial
        
        var title: String {
            switch self {
            case .helpCenter: return "Help Center"
            case .watchTutorial: return "Watch Tutorial Video"
            case .resetTutorial: return "Reset Tutorial"
            }
        }
    }
    
    private enum DangerRow: Int, CaseIterable {
        case deleteAccount
        
        var title: String {
            switch self {
            case .deleteAccount: return "Delete Account"
            }
        }
    }
    
    // MARK: - Lifecycle
    // MARK: - BaseViewController Configuration
    override var loadsDataOnViewDidLoad: Bool { false }
    
    /// Super users see an Admin section; everyone else never knows it exists.
    private var isAdmin = false

    /// The wash, your face and name on top, rows on cards with color tiles
    /// (Wes, 2026-12-08: "all screen views are pretty and rich")
    private let chrome = RichListChrome(compactTitle: "Settings")

    /// Rich: grouped cards over the wash. Off: the plain list, as before.
    init() {
        super.init(style: RichScreensPreference.isOn ? .insetGrouped : .plain)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    /// Your face, your name, and "Premium · 142 places · 8 circles"
    private func configureHero() {
        guard chrome.isRich else { return }
        let plan = SubscriptionManager.shared.subscriptionStatus.displayName
        if let user = AuthService.shared.currentUser {
            chrome.hero.configure(
                title: user.displayName.isEmpty ? "Settings" : user.displayName,
                subtitle: SettingsScreenCopy.accountLine(plan: plan, places: user.placesCount, circles: user.circlesCount),
                faces: [user.profilePicture]
            )
        } else {
            chrome.hero.configure(title: "Settings", subtitle: plan, symbol: "gearshape.fill", tint: RichStyle.Tint.gray)
        }
        chrome.heroDidChange()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        checkNotificationPermissions()
        RewardsService.shared.getRewardsProfile { [weak self] result in
            guard case .success(let profile) = result, profile.isSuperUser else { return }
            DispatchQueue.main.async {
                guard let self else { return }
                self.isAdmin = true
                self.tableView.reloadData()
            }
        }
    }

    private func openAdminDashboard() {
        AdminDashboardOpener.open(from: self)
    }

    /// The generic Join FavCircles code's Store Admin page (QR, NFC stickers, App Clip card)
    private func openJoinCode() {
        RewardsService.shared.listVenues { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let venues):
                    guard let join = venues.first(where: { $0.genericJoin == true }) else {
                        return self.showError("The Join FavCircles code wasn't found.")
                    }
                    self.navigationController?.pushViewController(VenueAdminDetailViewController(venue: join), animated: true)
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }
    
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if birthday == nil {
            RewardsService.shared.fetchBirthday { [weak self] result in
                DispatchQueue.main.async {
                    guard let self, case .success(let saved) = result, saved != self.birthday else { return }
                    self.birthday = saved
                    self.tableView.reloadData()
                }
            }
        }
        // Re-check permissions when returning from settings
        checkNotificationPermissions()
        // Plan and counts can change on the screens this one pushes
        configureHero()
        // Detail text on the privacy rows ("Custom", the Inner Circle count)
        // can change on the screens this one pushes.
        if isViewLoaded {
            tableView.reloadSections(IndexSet(integer: Section.privacy.rawValue), with: .none)
        }
        // The Follow Requests count
        FollowRequestService.shared.fetchRequests { [weak self] _ in
            guard let self = self, self.isViewLoaded else { return }
            self.tableView.reloadSections(IndexSet(integer: Section.privacy.rawValue), with: .none)
        }
    }

    @objc private func livelyFeedToggled(_ toggle: UISwitch) {
        ActivityFeedPreference.livelyOnThisPhone = toggle.isOn
    }

    @objc private func groupPagesToggled(_ toggle: UISwitch) {
        ActivityFeedPreference.groupPagesOnThisPhone = toggle.isOn
    }

    @objc private func groupByPlaceToggled(_ toggle: UISwitch) {
        ActivityFeedPreference.groupByPlaceOnThisPhone = toggle.isOn
    }

    @objc private func smartOrderToggled(_ toggle: UISwitch) {
        ActivityFeedPreference.smartOrderOnThisPhone = toggle.isOn
    }

    @objc private func reelsSwitcherToggled(_ toggle: UISwitch) {
        ReelsForYouPreference.switcherOnThisPhone = toggle.isOn
        AnalyticsService.shared.logEvent("reels_switcher_switch", parameters: ["on": toggle.isOn ? "1" : "0"])
    }

    @objc private func reelsForYouToggled(_ toggle: UISwitch) {
        ReelsForYouPreference.onThisPhone = toggle.isOn
        AnalyticsService.shared.logEvent("reels_switch", parameters: ["on": toggle.isOn ? "1" : "0"])
    }

    @objc private func placeActionBarToggled(_ toggle: UISwitch) {
        PlaceActionBarPreference.onThisPhone = toggle.isOn
    }

    @objc private func ownerTourToggled(_ toggle: UISwitch) {
        StoreOwnerTourPreference.onThisPhone = toggle.isOn
    }

    @objc private func homeStoreCardToggled(_ toggle: UISwitch) {
        HomeStoreCardPreference.onThisPhone = toggle.isOn
    }

    @objc private func coinDepositToggled(_ toggle: UISwitch) {
        CoinDepositPreference.onThisPhone = toggle.isOn
    }

    @objc private func connectionWalkToggled(_ toggle: UISwitch) {
        ConnectionWalkPreference.onThisPhone = toggle.isOn
    }

    @objc private func welcomeBackCardToggled(_ toggle: UISwitch) {
        WelcomeBackCardPreference.onThisPhone = toggle.isOn
    }

    @objc private func momentShareToggled(_ toggle: UISwitch) {
        MomentSharePreference.onThisPhone = toggle.isOn
    }

    @objc private func richScreensToggled(_ toggle: UISwitch) {
        RichScreensPreference.onThisPhone = toggle.isOn
    }

    @objc private func chatLookToggled(_ toggle: UISwitch) {
        ChatLookPreference.polishedOnThisPhone = toggle.isOn
    }

    /// Private Profile switch. Going public lets in everyone who was waiting,
    /// so that direction asks first when anyone is.
    @objc private func privateProfileToggled(_ toggle: UISwitch) {
        let makePrivate = toggle.isOn
        let apply = { [weak self] in
            toggle.isEnabled = false
            FollowRequestService.shared.setProfilePrivate(makePrivate) { result in
                toggle.isEnabled = true
                guard let self = self else { return }
                switch result {
                case .success(let accepted):
                    if accepted > 0 {
                        self.showSuccess(accepted == 1 ? "1 person who asked now follows you." : "\(accepted) people who asked now follow you.")
                    }
                case .failure(let error):
                    toggle.setOn(!makePrivate, animated: true)
                    AlertPresenter.showError(error, from: self)
                }
                self.tableView.reloadSections(IndexSet(integer: Section.privacy.rawValue), with: .none)
            }
        }
        let waiting = FollowRequestService.shared.pendingCount
        if !makePrivate && waiting > 0 {
            AlertPresenter.showConfirmation(
                title: "Make your profile public?",
                message: waiting == 1
                    ? "The 1 person waiting will start following you."
                    : "The \(waiting) people waiting will start following you.",
                confirmTitle: "Make Public",
                from: self,
                onConfirm: apply,
                onCancel: { toggle.setOn(true, animated: true) }
            )
        } else {
            apply()
        }
    }
    
    // MARK: - UI Setup
    private func setupUI() {
        title = "Settings"
        navigationItem.largeTitleDisplayMode = .never
        
        // Configure table view
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "Cell")
        chrome.install(in: self, tableView: tableView)
        configureHero()
    }
    
    private func checkNotificationPermissions() {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            DispatchQueue.main.async {
                switch settings.authorizationStatus {
                case .authorized:
                    self?.notificationPermissionStatus = "Enabled"
                case .denied:
                    self?.notificationPermissionStatus = "Disabled"
                case .notDetermined:
                    self?.notificationPermissionStatus = "Not Set"
                case .provisional:
                    self?.notificationPermissionStatus = "Provisional"
                case .ephemeral:
                    self?.notificationPermissionStatus = "Ephemeral"
                @unknown default:
                    self?.notificationPermissionStatus = "Unknown"
                }
                
                // Reload notification section
                if let notificationSection = Section.allCases.firstIndex(of: .notifications) {
                    self?.tableView.reloadSections(IndexSet(integer: notificationSection), with: .none)
                }
            }
        }
    }
    
    // MARK: - Actions
    private func showChangePassword() {
        let changePasswordVC = ChangePasswordViewController()
        navigationController?.pushViewController(changePasswordVC, animated: true)
    }
    
    private func showAccountMerge() {
        let accountMergeVC = AccountMergeViewController()
        let navController = UINavigationController(rootViewController: accountMergeVC)
        present(navController, animated: true)
    }

    /// Enroll a passkey on the current account so the user can sign in with
    /// Face ID / passcode next time (no QR / other-device flow).
    private func setUpPasskey() {
        let accountName = AuthService.shared.currentUser?.email
            ?? AuthService.shared.currentUser?.displayName
            ?? "FavCircles"
        PasskeyAuthService.shared.addPasskeyForCurrentUser(accountName: accountName, presentationAnchor: view.window) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch result {
                case .success:
                    AlertPresenter.showSuccess("Passkey set up. Next time you can sign in with Face ID.", from: self)
                case .failure(let error):
                    // Silent on cancel; the system sheet already communicated it
                    if case PasskeyAuthService.PasskeyError.canceled = error { return }
                    AlertPresenter.showError(error, from: self)
                }
            }
        }
    }
    
    private func showEmailDetails() {
        guard let email = AuthService.shared.currentUser?.email else {
            showError("Email not available")
            return
        }
        
        let alert = UIAlertController(
            title: "Account Email",
            message: email,
            preferredStyle: .alert
        )
        
        alert.addAction(UIAlertAction(title: "Copy Email", style: .default) { _ in
            UIPasteboard.general.string = email
            self.showSuccess("Email copied to clipboard")
        })
        
        alert.addAction(UIAlertAction(title: "OK", style: .cancel))
        
        present(alert, animated: true)
    }
    
    private func openNotificationSettings() {
        // Check current permission status
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            DispatchQueue.main.async {
                switch settings.authorizationStatus {
                case .notDetermined:
                    // Never asked - show our custom prompt
                    self?.showNotificationEnablePrompt()
                case .denied:
                    // Previously denied - guide to settings
                    self?.showNotificationDeniedAlert()
                case .authorized, .provisional, .ephemeral:
                    // Already enabled - show detailed preferences
                    let preferencesVC = NotificationPreferencesViewController()
                    self?.navigationController?.pushViewController(preferencesVC, animated: true)
                @unknown default:
                    // Unknown state - try settings
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
            }
        }
    }
    
    private func showNotificationEnablePrompt() {
        AlertPresenter.showConfirmation(
            title: "Enable Notifications?",
            message: "Stay updated when you receive messages, connection requests, or when interesting places are added to your network.",
            confirmTitle: "Enable",
            cancelTitle: "Not Now",
            from: self,
            onConfirm: { [weak self] in
                NotificationService.shared.requestNotificationPermissions { granted in
                    DispatchQueue.main.async {
                        if granted {
                            self?.showSuccess("Notifications enabled! You'll stay connected with your network.")
                        } else {
                            self?.showError("Notifications were not enabled. You can enable them later in Settings.")
                        }
                        self?.checkNotificationPermissions()
                    }
                }
            }
        )
    }
    
    private func showNotificationDeniedAlert() {
        AlertPresenter.showConfirmation(
            title: "Notifications Disabled",
            message: "To enable notifications, you'll need to go to your device's Settings app and turn on notifications for Circles.",
            confirmTitle: "Open Settings",
            cancelTitle: "Cancel",
            from: self,
            onConfirm: {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            }
        )
    }
    
    private func showNotificationTroubleshooting() {
        let alert = UIAlertController(
            title: "Notification Troubleshooting",
            message: "If you're not receiving notifications, try these steps:",
            preferredStyle: .actionSheet
        )
        
        alert.addAction(UIAlertAction(title: "Check iOS Settings", style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
        })
        
        alert.addAction(UIAlertAction(title: "Re-register for Notifications", style: .default) { [weak self] _ in
            NotificationService.shared.updatePushToken()
            self?.showSuccess("Re-registering for push notifications...")
            
            // Check status after a delay
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                self?.checkNotificationPermissions()
            }
        })
        
        alert.addAction(UIAlertAction(title: "Test Notification", style: .default) { [weak self] _ in
            NotificationService.shared.scheduleTestNotification()
            self?.showSuccess("Test notification scheduled. You should see it in 5 seconds.")
        })
        
        alert.addAction(UIAlertAction(title: "View Help Guide", style: .default) { [weak self] _ in
            guard let self = self else { return }
            let helpMessage = """
            Common notification issues:
            
            1. Check Settings → Circles → Notifications is ON
            2. Check Do Not Disturb is OFF
            3. Check Focus modes aren't blocking Circles
            4. Ensure Background App Refresh is ON
            5. Check you have a stable internet connection
            
            If issues persist, try:
            - Log out and log back in
            - Delete and reinstall the app
            """
            
            AlertPresenter.showSuccess(
                title: "Notification Help",
                message: helpMessage,
                from: self
            )
        })
        
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        
        // For iPad
        if let popover = alert.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        
        present(alert, animated: true)
    }
    
    private func showTermsOfService() {
        let termsVC = TermsOfServiceViewController()
        navigationController?.pushViewController(termsVC, animated: true)
    }
    
    private func showPrivacyPolicy() {
        if let url = URL(string: "https://favcircles.com/privacy.html") {
            UIApplication.shared.open(url)
        }
    }
    
    private func showHelpCenter() {
        let helpVC = HelpViewController()
        let navController = UINavigationController(rootViewController: helpVC)
        navController.modalPresentationStyle = .fullScreen
        present(navController, animated: true)
    }
    
    private func showTutorialVideo() {
        let tutorialVC = TutorialViewController()
        let navController = UINavigationController(rootViewController: tutorialVC)
        navController.modalPresentationStyle = .fullScreen
        present(navController, animated: true)
    }
    
    private func showResetTutorialConfirmation() {
        AlertPresenter.showConfirmation(
            title: "Reset Tutorial",
            message: "Do you want to reset the onboarding tutorial? The tutorial will show again when you navigate through the app.",
            confirmTitle: "Reset",
            isDestructive: false,
            from: self,
            onConfirm: { [weak self] in
                OnboardingManager.shared.resetTutorial()
                self?.showSuccess("Tutorial has been reset. You'll see helpful tips as you navigate the app.")
            }
        )
    }
    
    private func showPlaceImport() {
        if !SubscriptionManager.shared.isSubscribed {
            SubscriptionManager.shared.showPaywall(from: self, reason: .importFeature)
        } else {
            let importVC = ImportSourceSelectionViewController()
            let navController = UINavigationController(rootViewController: importVC)
            navController.modalPresentationStyle = .fullScreen
            present(navController, animated: true)
        }
    }

    private func showDataExport() {
        // Check if user is subscribed
        if !SubscriptionManager.shared.isSubscribed {
            // Show paywall
            SubscriptionManager.shared.showPaywall(from: self, reason: .exportFeature)
            // Note: PaywallViewController will auto-dismiss on successful purchase
            // User can retry the export action after subscribing
        } else {
            // User is subscribed, show export directly
            presentDataExportViewController()
        }
    }
    
    private func presentDataExportViewController() {
        let exportVC = DataExportViewController()
        let navController = UINavigationController(rootViewController: exportVC)
        navController.modalPresentationStyle = .fullScreen
        present(navController, animated: true)
    }
    
    private func showLogoutConfirmation() {
        AlertPresenter.showConfirmation(
            title: "Log Out",
            message: "Are you sure you want to log out?",
            confirmTitle: "Log Out",
            isDestructive: true,
            from: self,
            onConfirm: {
                // The SceneDelegate's auth-state listener swaps the window to
                // the login screen once local auth clears — no navigation here.
                AuthService.shared.logout()
            }
        )
    }

    private func showDeleteAccountConfirmation() {
        AlertPresenter.showConfirmation(
            title: "Delete Account",
            message: "Are you sure you want to delete your account? This action cannot be undone.",
            confirmTitle: "Delete",
            isDestructive: true,
            from: self,
            onConfirm: { [weak self] in
                self?.deleteAccount()
            }
        )
    }
    
    private func deleteAccount() {
        let loadingAlert = AlertPresenter.showLoading(message: "Deleting Account...", from: self)
        
        UserService.shared.deleteAccount { [weak self] result in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    switch result {
                    case .success:
                        AuthService.shared.logout()
                    case .failure(let error):
                        self?.showError(FriendlyError.message(for: error))
                    }
                }
            }
        }
    }
    
    // Removed - using AlertPresenter.showError instead
}

// MARK: - UITableViewDataSource
extension SettingsViewController {
    override func numberOfSections(in tableView: UITableView) -> Int {
        return Section.allCases.count
    }
    
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        guard let sectionType = Section(rawValue: section) else { return 0 }
        
        switch sectionType {
        case .admin: return isAdmin ? AdminRow.allCases.count : 0
        case .subscription: return SubscriptionRow.allCases.count
        case .data: return DataRow.allCases.count
        case .account: return AccountRow.allCases.count
        case .privacy: return PrivacyRow.allCases.count
        case .notifications: return NotificationRow.allCases.count
        case .about: return AboutRow.allCases.count
        case .tutorial: return TutorialRow.allCases.count
        case .danger: return DangerRow.allCases.count
        }
    }
    
    // Removed titleForHeaderInSection to avoid conflicts with viewForHeaderInSection
    // The custom header view in viewForHeaderInSection provides the section titles
    
    override func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let sectionType = Section(rawValue: section) else { return nil }
        if sectionType == .admin && !isAdmin { return nil }

        if chrome.isRich {
            let style = richHeader(for: sectionType)
            return RichSectionHeader(title: sectionType.title, symbol: style.symbol, tint: style.tint)
        }

        let headerView = UIView()
        headerView.backgroundColor = Constants.Colors.background
        
        let label = UILabel()
        label.text = sectionType.title.uppercased()
        label.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = Constants.Colors.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        
        headerView.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: headerView.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: headerView.trailingAnchor, constant: -16),
            label.bottomAnchor.constraint(equalTo: headerView.bottomAnchor, constant: -6)
        ])
        
        return headerView
    }
    
    override func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        if Section(rawValue: section) == .admin && !isAdmin { return .leastNonzeroMagnitude }
        return chrome.isRich ? RichSectionHeader.height : 38
    }

    override func tableView(_ tableView: UITableView, heightForFooterInSection section: Int) -> CGFloat {
        // Grouped cards leave a footer gap; the hidden Admin section gets none
        guard chrome.isRich else { return UITableView.automaticDimension }
        if Section(rawValue: section) == .admin && !isAdmin { return .leastNonzeroMagnitude }
        return 8
    }
    
    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "Cell", for: indexPath)
        
        // Reset cell to default state to prevent reuse issues. The content
        // configuration must go too: rows that set one (Privacy, Data,
        // Notifications) left it on the recycled cell, and a configuration
        // outranks textLabel — so "Inner Circle · 3" appeared under
        // Subscription once the list had been scrolled (Wes, 2026-09-25).
        cell.contentConfiguration = nil
        cell.textLabel?.text = ""
        cell.textLabel?.textColor = Constants.Colors.label
        cell.textLabel?.numberOfLines = 1
        cell.detailTextLabel?.text = nil
        cell.detailTextLabel?.textColor = .secondaryLabel
        cell.detailTextLabel?.font = UIFont.systemFont(ofSize: 15)
        cell.accessoryType = .none
        cell.accessoryView = nil
        cell.imageView?.image = nil

        guard let section = Section(rawValue: indexPath.section) else { return cell }
        defer { applyRichRow(cell, at: indexPath) }
        
        switch section {
        case .subscription:
            if let row = SubscriptionRow(rawValue: indexPath.row) {
                switch row {
                case .status:
                    cell.textLabel?.text = row.title
                    let status = SubscriptionManager.shared.subscriptionStatus
                    cell.detailTextLabel?.text = status.displayName
                    cell.detailTextLabel?.textColor = status.badgeColor
                    cell.accessoryType = .disclosureIndicator
                    
                    // Make it more prominent for free users
                    if status == .none {
                        cell.textLabel?.text = "🎯 " + row.title
                        cell.detailTextLabel?.text = "Upgrade to Premium"
                        cell.detailTextLabel?.textColor = Constants.Colors.primary
                        cell.detailTextLabel?.font = UIFont.systemFont(ofSize: 15, weight: .medium)
                    }
                case .manage:
                    cell.textLabel?.text = row.title
                    cell.detailTextLabel?.text = "Premium, Fridge Mail…"
                    cell.detailTextLabel?.textColor = Constants.Colors.secondaryLabel
                    cell.accessoryType = .disclosureIndicator
                }
            }
            
        case .data:
            if let row = DataRow(rawValue: indexPath.row) {
                switch row {
                case .myOrders:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = "Order-ahead orders and their status"
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.image = UIImage(systemName: "bag")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                case .birthday:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = StoreAutomationsCopy.birthdayRowDetail(birthday)
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.image = UIImage(systemName: "gift")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                case .homeShortcuts:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = "Long-press the app icon"
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.image = UIImage(systemName: "square.grid.2x2")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                case .importPlaces, .exportData:
                    if row == .importPlaces {
                        // Say WHERE from — the bare title didn't tell users
                        // this covers the platforms they're coming from
                        let title = NSMutableAttributedString(string: row.title)
                        title.append(NSAttributedString(
                            string: "\nMapstr · Google Maps · Swarm",
                            attributes: [
                                .font: UIFont.systemFont(ofSize: 12),
                                .foregroundColor: UIColor.secondaryLabel
                            ]
                        ))
                        cell.textLabel?.numberOfLines = 0
                        cell.textLabel?.attributedText = title
                    } else {
                        cell.textLabel?.text = row.title
                    }
                    cell.accessoryType = .disclosureIndicator

                    // Add icon
                    let config = UIImage.SymbolConfiguration(pointSize: 18, weight: .medium)
                    let symbolName = row == .importPlaces ? "square.and.arrow.down.on.square" : "square.and.arrow.down"
                    let icon = UIImage(systemName: symbolName, withConfiguration: config)
                    let iconView = UIImageView(image: icon)
                    iconView.tintColor = Constants.Colors.primary
                    iconView.translatesAutoresizingMaskIntoConstraints = false
                    
                    // Add premium badge if not subscribed
                    if !SubscriptionManager.shared.isSubscribed {
                        let stackView = UIStackView()
                        stackView.axis = .horizontal
                        stackView.spacing = 8
                        stackView.alignment = .center
                        
                        let premiumBadge = UILabel()
                        premiumBadge.text = "Premium"
                        premiumBadge.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
                        premiumBadge.textColor = .white
                        premiumBadge.backgroundColor = Constants.Colors.primary
                        premiumBadge.layer.cornerRadius = 4
                        premiumBadge.clipsToBounds = true
                        premiumBadge.textAlignment = .center
                        
                        // Add padding to the badge
                        let paddedBadge = UIView()
                        paddedBadge.addSubview(premiumBadge)
                        premiumBadge.translatesAutoresizingMaskIntoConstraints = false
                        NSLayoutConstraint.activate([
                            premiumBadge.topAnchor.constraint(equalTo: paddedBadge.topAnchor, constant: 2),
                            premiumBadge.bottomAnchor.constraint(equalTo: paddedBadge.bottomAnchor, constant: -2),
                            premiumBadge.leadingAnchor.constraint(equalTo: paddedBadge.leadingAnchor, constant: 6),
                            premiumBadge.trailingAnchor.constraint(equalTo: paddedBadge.trailingAnchor, constant: -6)
                        ])
                        
                        // Rich: the icon is the row's leading tile, so only the badge
                        if !chrome.isRich { stackView.addArrangedSubview(iconView) }
                        stackView.addArrangedSubview(paddedBadge)
                        cell.accessoryView = stackView
                    } else {
                        cell.accessoryView = chrome.isRich ? nil : iconView
                    }
                case .livelyFeed:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ActivityFeedPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "sparkles")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ActivityFeedPreference.livelyOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(livelyFeedToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .chatLook:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ChatLookPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "bubble.left.and.bubble.right")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ChatLookPreference.polishedOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(chatLookToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .groupPages:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ActivityFeedPreference.groupPagesRowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "rectangle.stack")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ActivityFeedPreference.groupPagesOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(groupPagesToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .groupByPlace:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ActivityFeedPreference.groupByPlaceRowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "person.2")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ActivityFeedPreference.groupByPlaceOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(groupByPlaceToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .smartOrder:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ActivityFeedPreference.smartOrderRowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "arrow.up.square")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ActivityFeedPreference.smartOrderOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(smartOrderToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .mutedInActivity:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = "People and places you see less of"
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.image = UIImage(systemName: "speaker.slash")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    cell.accessoryView = nil
                    cell.accessoryType = .disclosureIndicator
                    cell.selectionStyle = .default
                case .reelsSwitcher:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ReelsForYouPreference.switcherRowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "arrow.left.arrow.right")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ReelsForYouPreference.switcherOnThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(reelsSwitcherToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .reelsForYou:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ReelsForYouPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "play.rectangle.on.rectangle")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ReelsForYouPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(reelsForYouToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .placeActionBar:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = PlaceActionBarPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "square.grid.4x3.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = PlaceActionBarPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(placeActionBarToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .ownerTour:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = StoreOwnerTourPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "list.bullet.rectangle.portrait.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = StoreOwnerTourPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(ownerTourToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .homeStoreCard:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = HomeStoreCardPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "storefront.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = HomeStoreCardPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(homeStoreCardToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .coinDeposit:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = CoinDepositPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "centsign.circle.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = CoinDepositPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(coinDepositToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .richScreens:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = RichScreensPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "paintpalette.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = RichScreensPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(richScreensToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .momentShare:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = MomentSharePreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "camera.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = MomentSharePreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(momentShareToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .connectionWalk:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = ConnectionWalkPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "person.2.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = ConnectionWalkPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(connectionWalkToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                case .welcomeBackCard:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = WelcomeBackCardPreference.rowDetail
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.secondaryTextProperties.numberOfLines = 0
                    config.image = UIImage(systemName: "hand.wave.fill")
                    config.imageProperties.tintColor = Constants.Colors.primary
                    cell.contentConfiguration = config
                    let toggle = UISwitch()
                    toggle.isOn = WelcomeBackCardPreference.onThisPhone
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(welcomeBackCardToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.accessoryType = .none
                    cell.selectionStyle = .none
                }
            }
            
        case .account:
            if let row = AccountRow(rawValue: indexPath.row) {
                switch row {
                case .email:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    if let email = AuthService.shared.currentUser?.email {
                        config.secondaryText = email
                        config.secondaryTextProperties.color = .secondaryLabel
                    }
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                case .changePassword:
                    cell.textLabel?.text = row.title
                    cell.accessoryType = .disclosureIndicator
                case .passkey:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = "Sign in with Face ID or your passcode"
                    config.secondaryTextProperties.color = .secondaryLabel
                    config.image = UIImage(systemName: "faceid")
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                case .manageAccounts:
                    cell.textLabel?.text = row.title
                    cell.accessoryType = .disclosureIndicator
                case .logout:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.textProperties.color = Constants.Colors.danger
                    cell.contentConfiguration = config
                    cell.accessoryType = .none
                }
            }

        case .privacy:
            if let row = PrivacyRow(rawValue: indexPath.row) {
                // The registered cell is `.default` style, whose
                // detailTextLabel is nil, so detail text only shows through a
                // content configuration (the notification rows do the same).
                var config = cell.defaultContentConfiguration()
                config.text = row.title
                config.secondaryTextProperties.color = .secondaryLabel
                cell.accessoryView = nil
                cell.accessoryType = .disclosureIndicator
                cell.selectionStyle = .default
                switch row {
                case .privateProfile:
                    config.secondaryText = "Only followers see your circles and places. You approve who follows you."
                    config.secondaryTextProperties.numberOfLines = 0
                    let toggle = UISwitch()
                    toggle.isOn = AuthService.shared.currentUser?.profilePrivate == true
                    toggle.onTintColor = Constants.Colors.primary
                    toggle.addTarget(self, action: #selector(privateProfileToggled(_:)), for: .valueChanged)
                    cell.accessoryView = toggle
                    cell.selectionStyle = .none
                case .followRequests:
                    let count = FollowRequestService.shared.pendingCount
                    config.secondaryText = count == 0 ? "None" : "\(count) waiting"
                case .activityVisibility:
                    let grid = AuthService.shared.currentUser?.activityPrivacy
                    config.secondaryText = (grid?.isDefault ?? true) ? "Followers" : "Custom"
                case .innerCircle:
                    let count = InnerCircleManager.shared.memberCount
                    config.secondaryText = count == 0 ? "No one yet" : "\(count)"
                }
                cell.contentConfiguration = config
            }
            
        case .notifications:
            if let row = NotificationRow(rawValue: indexPath.row) {
                switch row {
                case .pushNotifications:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    
                    // Show different text based on permission status
                    switch notificationPermissionStatus {
                    case "Enabled":
                        config.secondaryText = "Manage preferences"
                        config.secondaryTextProperties.color = .secondaryLabel
                    case "Disabled":
                        config.secondaryText = "Tap to enable"
                        config.secondaryTextProperties.color = .systemRed
                    case "Not Set":
                        config.secondaryText = "Tap to set up"
                        config.secondaryTextProperties.color = .systemOrange
                    default:
                        config.secondaryText = notificationPermissionStatus
                        config.secondaryTextProperties.color = .secondaryLabel
                    }
                    
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                    
                case .troubleshoot:
                    var config = cell.defaultContentConfiguration()
                    config.text = row.title
                    config.secondaryText = "Fix notification issues"
                    config.secondaryTextProperties.color = .secondaryLabel
                    cell.contentConfiguration = config
                    cell.accessoryType = .disclosureIndicator
                }
            }
            
        case .about:
            if let row = AboutRow(rawValue: indexPath.row) {
                var config = cell.defaultContentConfiguration()
                config.text = row.title
                
                switch row {
                case .version:
                    let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
                    let buildNumber = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
                    config.secondaryText = "\(appVersion) (\(buildNumber))"
                    config.secondaryTextProperties.color = .secondaryLabel
                    cell.contentConfiguration = config
                    cell.selectionStyle = .none
                    cell.accessoryType = .none
                case .termsOfService, .privacyPolicy:
                    cell.contentConfiguration = config
                    cell.selectionStyle = .default
                    cell.accessoryType = .disclosureIndicator
                }
            }
            
        case .admin:
            var config = cell.defaultContentConfiguration()
            if AdminRow(rawValue: indexPath.row) == .sellSheet {
                config.text = "Store Sell Sheet"
                config.secondaryText = "Open the PDF to print or share"
                config.image = UIImage(systemName: "printer")
            } else if AdminRow(rawValue: indexPath.row) == .friendCoins {
                config.text = "Friend Coins"
                config.secondaryText = "Make a coin for someone and write its NFC chip"
                config.image = UIImage(systemName: "seal")
            } else if AdminRow(rawValue: indexPath.row) == .joinCode {
                config.text = "Join FavCircles Code"
                config.secondaryText = "QR, NFC stickers and the App Clip card for any flyer or coaster"
                config.image = UIImage(systemName: "wave.3.right")
            } else {
                config.text = "Admin Dashboard"
                config.secondaryText = "Growth, people, money, email & push"
                config.image = UIImage(systemName: "chart.bar.xaxis")
            }
            config.secondaryTextProperties.color = Constants.Colors.secondaryLabel
            config.imageProperties.tintColor = Constants.Colors.primary
            cell.contentConfiguration = config
            cell.accessoryType = .disclosureIndicator

        case .tutorial:
            if let row = TutorialRow(rawValue: indexPath.row) {
                var config = cell.defaultContentConfiguration()
                config.text = row.title
                
                if row == .resetTutorial {
                    config.textProperties.color = Constants.Colors.primary
                } else {
                    config.textProperties.color = Constants.Colors.label
                }
                
                cell.contentConfiguration = config
                cell.accessoryType = .disclosureIndicator
            }
            
        case .danger:
            if let row = DangerRow(rawValue: indexPath.row) {
                // Use content configuration to properly reset cell state
                var config = cell.defaultContentConfiguration()
                config.text = row.title
                config.textProperties.color = Constants.Colors.danger
                cell.contentConfiguration = config
                cell.accessoryType = .disclosureIndicator
            }
        }
        
        return cell
    }
}

// MARK: - UITableViewDelegate
extension SettingsViewController {
    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        
        guard let section = Section(rawValue: indexPath.section) else { return }
        
        switch section {
        case .admin:
            if AdminRow(rawValue: indexPath.row) == .friendCoins {
                navigationController?.pushViewController(FriendCoinsViewController(), animated: true)
            } else if AdminRow(rawValue: indexPath.row) == .joinCode {
                openJoinCode()
            } else if AdminRow(rawValue: indexPath.row) == .sellSheet {
                // Safari's share button has Print
                let safari = SFSafariViewController(url: Self.sellSheetURL)
                safari.preferredControlTintColor = Constants.Colors.primary
                present(safari, animated: true)
            } else {
                openAdminDashboard()
            }

        case .subscription:
            if let row = SubscriptionRow(rawValue: indexPath.row) {
                switch row {
                case .status:
                    showSubscriptionDetails()
                case .manage:
                    // Every subscription in one place: Premium, Business,
                    // Fridge Mail (Wes, 2026-10-19)
                    navigationController?.pushViewController(SubscriptionsViewController(), animated: true)
                }
            }
            
        case .data:
            if let row = DataRow(rawValue: indexPath.row) {
                switch row {
                case .myOrders:
                    navigationController?.pushViewController(MyOrdersViewController(), animated: true)
                case .birthday:
                    let vc = BirthdayViewController()
                    vc.onChanged = { [weak self] saved in
                        self?.birthday = saved
                        self?.tableView.reloadData()
                    }
                    navigationController?.pushViewController(vc, animated: true)
                case .importPlaces:
                    showPlaceImport()
                case .exportData:
                    showDataExport()
                case .homeShortcuts:
                    navigationController?.pushViewController(HomeShortcutsViewController(), animated: true)
                case .mutedInActivity:
                    navigationController?.pushViewController(MutedInActivityViewController(), animated: true)
                case .livelyFeed, .chatLook, .groupPages, .groupByPlace, .smartOrder, .reelsForYou, .reelsSwitcher, .placeActionBar, .ownerTour, .homeStoreCard, .coinDeposit, .richScreens, .momentShare, .connectionWalk, .welcomeBackCard:
                    break
                }
            }
            
        case .account:
            if let row = AccountRow(rawValue: indexPath.row) {
                switch row {
                case .email:
                    showEmailDetails()
                case .changePassword:
                    showChangePassword()
                case .passkey:
                    setUpPasskey()
                case .manageAccounts:
                    showAccountMerge()
                case .logout:
                    showLogoutConfirmation()
                }
            }
            
        case .privacy:
            if let row = PrivacyRow(rawValue: indexPath.row) {
                switch row {
                case .privateProfile:
                    break // the switch does it
                case .followRequests:
                    navigationController?.pushViewController(FollowRequestsViewController(), animated: true)
                case .activityVisibility:
                    navigationController?.pushViewController(ActivityPrivacyViewController(), animated: true)
                case .innerCircle:
                    navigationController?.pushViewController(InnerCircleListsViewController(), animated: true)
                }
            }
            
        case .notifications:
            if let row = NotificationRow(rawValue: indexPath.row) {
                switch row {
                case .pushNotifications:
                    openNotificationSettings()
                case .troubleshoot:
                    showNotificationTroubleshooting()
                }
            }
            
        case .about:
            if let row = AboutRow(rawValue: indexPath.row) {
                switch row {
                case .version:
                    break // Do nothing for version
                case .termsOfService:
                    showTermsOfService()
                case .privacyPolicy:
                    showPrivacyPolicy()
                }
            }
            
        case .tutorial:
            if let row = TutorialRow(rawValue: indexPath.row) {
                switch row {
                case .helpCenter:
                    showHelpCenter()
                case .watchTutorial:
                    showTutorialVideo()
                case .resetTutorial:
                    showResetTutorialConfirmation()
                }
            }
            
        case .danger:
            if let row = DangerRow(rawValue: indexPath.row) {
                switch row {
                case .deleteAccount:
                    showDeleteAccountConfirmation()
                }
            }
        }
    }
    
    // MARK: - Subscription Methods
    
    private func showSubscriptionDetails() {
        let subscriptionVC = SubscriptionViewController()
        navigationController?.pushViewController(subscriptionVC, animated: true)
    }
}

// MARK: - Rich look

extension SettingsViewController {
    /// The glyph and color over each group, by what it's about
    private func richHeader(for section: Section) -> (symbol: String, tint: UIColor) {
        switch section {
        case .admin: return ("shield.lefthalf.filled", RichStyle.Tint.indigo)
        case .subscription: return ("crown.fill", RichStyle.Tint.yellow)
        case .data: return ("externaldrive.fill", RichStyle.Tint.teal)
        case .account: return ("person.crop.circle.fill", RichStyle.Tint.gray)
        case .privacy: return ("lock.fill", RichStyle.Tint.indigo)
        case .notifications: return ("bell.fill", RichStyle.Tint.red)
        case .about: return ("info.circle.fill", RichStyle.Tint.gray)
        case .tutorial: return ("questionmark.circle.fill", RichStyle.Tint.green)
        case .danger: return ("exclamationmark.triangle.fill", RichStyle.Tint.red)
        }
    }

    /// Every row's color tile: notifications red/orange, privacy blue/indigo,
    /// data teal, account gray, danger red
    private func richIcon(at indexPath: IndexPath) -> (symbol: String, tint: UIColor)? {
        guard let section = Section(rawValue: indexPath.section) else { return nil }
        let row = indexPath.row
        switch section {
        case .admin:
            switch AdminRow(rawValue: row) {
            case .dashboard: return ("chart.bar.xaxis", RichStyle.Tint.indigo)
            case .joinCode: return ("wave.3.right", RichStyle.Tint.teal)
            case .sellSheet: return ("printer.fill", RichStyle.Tint.orange)
            case .friendCoins: return ("seal.fill", RichStyle.Tint.yellow)
            case nil: return nil
            }
        case .subscription:
            switch SubscriptionRow(rawValue: row) {
            case .status: return ("crown.fill", RichStyle.Tint.yellow)
            case .manage: return ("creditcard.fill", RichStyle.Tint.green)
            case nil: return nil
            }
        case .data:
            switch DataRow(rawValue: row) {
            case .myOrders: return ("bag.fill", RichStyle.Tint.orange)
            case .birthday: return ("gift.fill", RichStyle.Tint.pink)
            case .importPlaces: return ("square.and.arrow.down.on.square.fill", RichStyle.Tint.teal)
            case .exportData: return ("square.and.arrow.up.fill", RichStyle.Tint.teal)
            case .homeShortcuts: return ("square.grid.2x2.fill", RichStyle.Tint.mint)
            case .livelyFeed: return ("sparkles", RichStyle.Tint.purple)
            case .chatLook: return ("bubble.left.and.bubble.right.fill", RichStyle.Tint.blue)
            case .groupPages: return ("rectangle.stack.fill", RichStyle.Tint.indigo)
            case .groupByPlace: return ("person.2.fill", RichStyle.Tint.indigo)
            case .smartOrder: return ("arrow.up.square.fill", RichStyle.Tint.indigo)
            case .mutedInActivity: return ("speaker.slash.fill", RichStyle.Tint.indigo)
            case .reelsForYou: return ("play.rectangle.on.rectangle.fill", RichStyle.Tint.indigo)
            case .reelsSwitcher: return ("arrow.left.arrow.right", RichStyle.Tint.indigo)
            case .placeActionBar: return ("square.grid.4x3.fill", RichStyle.Tint.teal)
            case .ownerTour: return ("list.bullet.rectangle.portrait.fill", RichStyle.Tint.teal)
            case .homeStoreCard: return ("storefront.fill", RichStyle.Tint.teal)
            case .coinDeposit: return ("centsign.circle.fill", RichStyle.Tint.yellow)
            case .richScreens: return ("paintpalette.fill", RichStyle.Tint.pink)
            case .momentShare: return ("camera.fill", RichStyle.Tint.orange)
            case .connectionWalk: return ("person.2.fill", RichStyle.Tint.blue)
            case .welcomeBackCard: return ("hand.wave.fill", RichStyle.Tint.yellow)
            case nil: return nil
            }
        case .account:
            switch AccountRow(rawValue: row) {
            case .email: return ("envelope.fill", RichStyle.Tint.gray)
            case .changePassword: return ("key.fill", RichStyle.Tint.gray)
            case .passkey: return ("faceid", RichStyle.Tint.gray)
            case .manageAccounts: return ("person.2.fill", RichStyle.Tint.gray)
            case .logout: return ("rectangle.portrait.and.arrow.right", RichStyle.Tint.red)
            case nil: return nil
            }
        case .privacy:
            switch PrivacyRow(rawValue: row) {
            case .privateProfile: return ("lock.fill", RichStyle.Tint.indigo)
            case .followRequests: return ("person.badge.plus", RichStyle.Tint.blue)
            case .activityVisibility: return ("eye.fill", RichStyle.Tint.blue)
            case .innerCircle: return (PrivacyTier.innerCircle.systemIconName, RichStyle.Tint.indigo)
            case nil: return nil
            }
        case .notifications:
            switch NotificationRow(rawValue: row) {
            case .pushNotifications: return ("bell.badge.fill", RichStyle.Tint.red)
            case .troubleshoot: return ("wrench.and.screwdriver.fill", RichStyle.Tint.orange)
            case nil: return nil
            }
        case .about:
            switch AboutRow(rawValue: row) {
            case .version: return ("info.circle.fill", RichStyle.Tint.gray)
            case .termsOfService: return ("doc.text.fill", RichStyle.Tint.gray)
            case .privacyPolicy: return ("hand.raised.fill", RichStyle.Tint.blue)
            case nil: return nil
            }
        case .tutorial:
            switch TutorialRow(rawValue: row) {
            case .helpCenter: return ("questionmark.circle.fill", RichStyle.Tint.green)
            case .watchTutorial: return ("play.rectangle.fill", RichStyle.Tint.orange)
            case .resetTutorial: return ("arrow.counterclockwise", RichStyle.Tint.purple)
            case nil: return nil
            }
        case .danger:
            return ("trash.fill", RichStyle.Tint.red)
        }
    }

    /// The tile and the see-through card surface. Reads the chrome's on/off
    /// (fixed when the screen opened), not the live switch, so flipping
    /// "Colorful screens" here never leaves this screen half-styled.
    private func applyRichRow(_ cell: UITableViewCell, at indexPath: IndexPath) {
        let icon = richIcon(at: indexPath)
        cell.applyRichTile(symbol: icon?.symbol, tint: icon?.tint ?? RichStyle.Tint.gray, isRich: chrome.isRich)
    }
}

