import Foundation
import StoreKit

class SubscriptionManager {
    static let shared = SubscriptionManager()
    
    private let service = SubscriptionService.shared
    private let userDefaults = UserDefaults.standard
    
    // UserDefaults keys
    private let kSubscriptionStatus = "subscription_status"
    private let kSubscriptionExpiryDate = "subscription_expiry_date"
    private let kTrialStartDate = "trial_start_date"
    private let kTrialEndDate = "trial_end_date"
    private let kHasSeenPaywall = "has_seen_paywall"
    private let kPaywallDismissedDate = "paywall_dismissed_date"
    
    private init() {
        setupPromotedPurchaseHandlers()
    }
    
    // MARK: - Initialization

    func initialize() async {
        // Load products — but a StoreKit failure here must never block the
        // status checks below. The old single do/catch meant one flaky
        // sandbox product-load killed the backend sync, so a premium user
        // wore the upgrade crown for the whole session (Wes, fresh Debug
        // install, 2026-08-19). The backend is the authority on premium for
        // accounts without a local StoreKit entitlement; always ask it.
        do {
            try await service.loadProducts()
        } catch {
            Logger.debug("❌ Failed to load subscription products (continuing to status check): \(error)")
        }

        await service.updateSubscriptionStatus()

        // Sync with backend on app launch to ensure subscription status is up-to-date
        await service.syncCurrentSubscriptionWithBackend()
    }
    
    // MARK: - Status Checks
    
    @MainActor
    var isSubscribed: Bool {
        service.subscriptionStatus.isActive
    }
    
    @MainActor
    var subscriptionStatus: SubscriptionStatus {
        service.subscriptionStatus
    }
    
    @MainActor
    var subscriptionInfo: SubscriptionInfo? {
        service.subscriptionInfo
    }
    
    @MainActor
    var monthlyProduct: SubscriptionProduct? {
        service.products.first { $0.id == SubscriptionProduct.monthlyProductId }
    }
    
    // MARK: - Feature Access
    
    @MainActor
    func checkCircleLimit(currentCount: Int, from viewController: UIViewController) -> Bool {
        if service.canCreateMoreCircles(currentCount: currentCount) {
            return true
        }
        
        showPaywall(from: viewController, reason: .circleLimit)
        return false
    }
    
    @MainActor
    func checkPlaceLimit(currentCount: Int, from viewController: UIViewController) -> Bool {
        if service.canAddMorePlaces(currentCount: currentCount) {
            return true
        }
        
        showPaywall(from: viewController, reason: .placeLimit)
        return false
    }
    
    @MainActor
    func checkExportAccess(from viewController: UIViewController) -> Bool {
        if service.canExportContent() {
            return true
        }
        
        showPaywall(from: viewController, reason: .exportFeature)
        return false
    }
    
    // MARK: - Purchase Flow
    
    @MainActor
    func purchaseSubscription(from viewController: UIViewController) async throws {
        guard let product = monthlyProduct else {
            throw SubscriptionError.productNotFound
        }
        
        switch try await service.purchase(product) {
        case .success(_, let backendSynced):
            if backendSynced {
                AlertPresenter.showSuccess("Welcome to FavCircles Premium! 🎉", from: viewController)
            } else {
                // Apple charged them but the server hasn't recorded it yet —
                // the unfinished transaction re-syncs on next launch
                AlertPresenter.showSuccess(
                    title: "Payment Confirmed",
                    message: "Your payment went through — premium unlocks automatically within a few minutes.",
                    from: viewController
                )
            }
        case .pending:
            AlertPresenter.showSuccess(
                title: "Approval Requested",
                message: "This purchase is waiting for approval (Ask to Buy). Premium unlocks automatically once it's approved.",
                from: viewController
            )
        case .cancelled:
            break
        }
    }
    
    @MainActor
    func restorePurchases(from viewController: UIViewController) async {
        do {
            try await service.restorePurchases()
            
            if self.isSubscribed {
                AlertPresenter.showSuccess("Subscription restored successfully!", from: viewController)
            } else {
                AlertPresenter.showError(
                    title: "No Subscription Found",
                    message: "We couldn't find a FavCircles subscription on this Apple Account.",
                    from: viewController
                )
            }
        } catch {
            AlertPresenter.showError(error, from: viewController)
        }
    }
    
    // MARK: - Paywall Management
    
    enum PaywallReason {
        case circleLimit
        case placeLimit
        case exportFeature
        case exportData  // Alias for exportFeature, specifically for data export
        case importFeature
        case eventVideo  // Events widget: longer and more videos (2026-10-10)
        case photoPlaces // Build my map from my photos: past the free 25 (2026-10-16)
        case chatMedia   // Chat: more photos, and 15-second videos (2026-12-08)
        case generalUpgrade

        var title: String {
            switch self {
            case .circleLimit:
                return "Circle Limit Reached"
            case .placeLimit:
                return "Place Limit Reached"
            case .exportFeature, .exportData, .importFeature, .eventVideo, .chatMedia:
                return "Premium Feature"
            case .photoPlaces:
                return "Your Whole Map"
            case .generalUpgrade:
                return "Upgrade to Premium"
            }
        }
        
        var message: String {
            switch self {
            case .circleLimit:
                return "Free users can create up to \(PremiumFeatures.maxFreeCircles) circles. Upgrade to Premium for unlimited circles!"
            case .placeLimit:
                return "Free users can add up to \(PremiumFeatures.maxFreePlacesPerCircle) places per circle. Upgrade to Premium for unlimited places!"
            case .exportFeature:
                return "Export and advanced sharing features are available to Premium members."
            case .exportData:
                return "Export your data to CSV and keep a backup of all your places and circles. Available to Premium members only."
            case .importFeature:
                return "Bring your saved places over from Google Maps, Mapstr, and Swarm. Available to Premium members only."
            case .eventVideo:
                return "Add videos up to a minute long, and up to 20 per event, with Premium."
            case .photoPlaces:
                return "Your first 25 places from your photos are free. Put every place you've photographed on your map with Premium."
            case .chatMedia:
                return "Send more photos and 15-second videos in your chats with Premium."
            case .generalUpgrade:
                return "Unlock all features with FavCircles Premium!"
            }
        }
    }
    
    @MainActor
    /// Server-enforced limit errors (403 upgradeRequired on create-circle
    /// etc.) route to the paywall instead of a raw error alert — the server
    /// is the authority, the paywall is the answer. Returns true when the
    /// error was a limit and the paywall was shown.
    @discardableResult
    func presentPaywallIfLimitError(_ error: Error, from viewController: UIViewController, reason: PaywallReason) -> Bool {
        if let apiError = error as? APIError, case .httpError(let statusCode, _) = apiError, statusCode == 403 {
            showPaywall(from: viewController, reason: reason)
            return true
        }
        return false
    }

    func showPaywall(from viewController: UIViewController, reason: PaywallReason) {
        let paywallVC = PaywallViewController(reason: reason)
        let navController = UINavigationController(rootViewController: paywallVC)
        navController.modalPresentationStyle = .pageSheet
        
        if let sheet = navController.sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = true
        }
        
        viewController.present(navController, animated: true)
        
        // Track paywall view
        userDefaults.set(true, forKey: kHasSeenPaywall)
        userDefaults.set(Date(), forKey: kPaywallDismissedDate)
    }
    
    // MARK: - Trial Management
    
    @MainActor
    func startFreeTrial() async throws {
        guard let product = monthlyProduct else {
            throw SubscriptionError.productNotFound
        }
        
        // Purchase with free trial — only record trial dates for a purchase
        // that actually completed (a cancelled sheet used to count as one)
        if case .success = try await service.purchase(product) {
            // Record trial start
            userDefaults.set(Date(), forKey: kTrialStartDate)

            let trialEndDate = Calendar.current.date(byAdding: .day, value: 7, to: Date())
            userDefaults.set(trialEndDate, forKey: kTrialEndDate)
        }
    }
    
    @MainActor
    var isInFreeTrial: Bool {
        guard subscriptionStatus == .trial,
              let trialEndDate = userDefaults.object(forKey: kTrialEndDate) as? Date else {
            return false
        }
        
        return Date() < trialEndDate
    }
    
    @MainActor
    var trialDaysRemaining: Int? {
        guard isInFreeTrial,
              let trialEndDate = userDefaults.object(forKey: kTrialEndDate) as? Date else {
            return nil
        }
        
        let days = Calendar.current.dateComponents([.day], from: Date(), to: trialEndDate).day ?? 0
        return max(0, days)
    }
    
    // MARK: - Local Storage
    
    func saveSubscriptionStatus(_ status: SubscriptionStatus, expiryDate: Date?) {
        userDefaults.set(status.rawValue, forKey: kSubscriptionStatus)
        userDefaults.set(expiryDate, forKey: kSubscriptionExpiryDate)
    }
    
    func loadCachedSubscriptionStatus() -> SubscriptionStatus {
        guard let statusString = userDefaults.string(forKey: kSubscriptionStatus),
              let status = SubscriptionStatus(rawValue: statusString) else {
            return .none
        }
        
        // Check if expired
        if let expiryDate = userDefaults.object(forKey: kSubscriptionExpiryDate) as? Date,
           Date() > expiryDate {
            return .expired
        }
        
        return status
    }
    
    // MARK: - Promoted Purchase Handling
    
    private func setupPromotedPurchaseHandlers() {
        // Handle login required for promoted purchase
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handlePromotedPurchaseRequiresLogin),
            name: .promotedPurchaseRequiresLogin,
            object: nil
        )
        
        // Handle already subscribed
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handlePromotedPurchaseAlreadySubscribed),
            name: .promotedPurchaseAlreadySubscribed,
            object: nil
        )
        
        // Handle process promoted purchase
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleProcessPromotedPurchase),
            name: .processPromotedPurchase,
            object: nil
        )
    }
    
    @objc private func handlePromotedPurchaseRequiresLogin(_ notification: Notification) {
        Logger.debug("💎 Promoted purchase requires login")
        
        DispatchQueue.main.async {
            guard let topViewController = self.getTopViewController() else { return }
            
            AlertPresenter.showConfirmation(
                title: "Sign In Required",
                message: "Please sign in to subscribe to FavCircles Premium",
                confirmTitle: "Sign In",
                from: topViewController
            ) {
                // Post notification to show login screen
                NotificationCenter.default.post(name: .showLoginForPromotedPurchase, object: nil)
            }
        }
    }
    
    @objc private func handlePromotedPurchaseAlreadySubscribed(_ notification: Notification) {
        Logger.debug("💎 User already subscribed to premium")
        
        DispatchQueue.main.async {
            guard let topViewController = self.getTopViewController() else { return }
            
            AlertPresenter.showSuccess(
                "You're already a FavCircles Premium member! 🎉",
                from: topViewController
            )
            
            // Optionally navigate to subscription management
            if topViewController.presentedViewController == nil {
                let subscriptionVC = SubscriptionViewController()
                let navController = UINavigationController(rootViewController: subscriptionVC)
                topViewController.present(navController, animated: true)
            }
        }
    }
    
    @objc private func handleProcessPromotedPurchase(_ notification: Notification) {
        Logger.debug("💎 Processing promoted purchase")
        
        guard let productId = notification.userInfo?["productId"] as? String else {
            Logger.debug("❌ No product ID in notification")
            return
        }
        
        DispatchQueue.main.async {
            guard let topViewController = self.getTopViewController() else { return }
            
            // Show paywall with promoted purchase context
            let paywallVC = PaywallViewController(reason: .generalUpgrade, promotedProductId: productId)
            let navController = UINavigationController(rootViewController: paywallVC)
            navController.modalPresentationStyle = .pageSheet
            
            if let sheet = navController.sheetPresentationController {
                sheet.detents = [.large()]
                sheet.prefersGrabberVisible = true
            }
            
            topViewController.present(navController, animated: true)
        }
    }
    
    private func getTopViewController() -> UIViewController? {
        if let windowScene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
           let window = windowScene.windows.first,
           var topController = window.rootViewController {
            while let presentedViewController = topController.presentedViewController {
                topController = presentedViewController
            }
            return topController
        }
        return nil
    }
}