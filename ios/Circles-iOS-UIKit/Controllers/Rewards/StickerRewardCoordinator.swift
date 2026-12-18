import UIKit
import CoreLocation

/// Drives the UX after a physical sticker QR code is scanned:
/// - window QR → "Build your map!" save prompt (never points, 2026-10-30)
/// - register card  → visit points + offer redemption sheet → voucher screen
///
/// Every scan first opens the store's place page, so the result (and the
/// points balance on the store card) reads over the store itself.
/// SceneDelegate calls `handleScannedCode` and this coordinator owns the rest,
/// including the CircleSelection delegate round-trip.

final class StickerRewardCoordinator: NSObject {

    static let shared = StickerRewardCoordinator()
    /// The App Clip store walk in progress (kept alive while it runs)
    var storeWalk: ClipStoreWalk?

    private var pendingVenue: RewardVenue?
    private var pendingCode: String?

    private override init() {
        super.init()
    }

    private var presenter: UIViewController? {
        guard let root = UIApplication.shared.connectedScenes
            .compactMap({ ($0 as? UIWindowScene)?.keyWindow })
            .first?.rootViewController else { return nil }
        var top = root
        while let presented = top.presentedViewController {
            top = presented
        }
        return top
    }

    // MARK: - Entry point

    func handleScannedCode(_ code: String) {
        guard let presenter = presenter else {
            // No window yet (a cold launch from the QR): keep the code so the
            // launch redeems it, instead of dropping the scan
            RewardsService.shared.savePendingStickerCode(code)
            return
        }
        // The generic "Join FavCircles" code: not a store, so no location, no
        // "Checking rewards…", no store page — straight into the app. The
        // server still counts the scan (quietly), and answers 'generic' too.
        if GenericJoinCode.matches(code) {
            _ = RewardsService.shared.takeStickerTag() // not a store: no sticker points
            RewardsService.shared.scan(code: code) { _ in }
            Task { @MainActor [weak self] in self?.startGettingStarted() }
            return
        }
        // Where the phone is first (ScanLocationProvider): a register scan
        // from far away earns nothing, location off still earns
        ScanLocationProvider.shared.locate(from: presenter) { [weak self] place in
            self?.scan(code, place: place)
        }
    }

    private func scan(_ code: String, place: ScanLocationProvider.Result) {
        guard let presenter = presenter else { return }
        // "Setting you up…", then what the code is for as soon as it's known
        // — save the store (window), rewards (register), join (JOINUS) — with
        // the store's name (a quick lookup alongside the scan; remembered
        // for repeat scans). ScanLoadingCopy has the words.
        let loading = AlertPresenter.showLoading(message: ScanLoadingCopy.initial, from: presenter)
        // The tapped sticker's tag, taken once for this scan (and its retry)
        let tag = RewardsService.shared.takeStickerTag()
        RewardsService.shared.codeInfo(forCode: code, tag: tag) { name, kind in
            guard name != nil || kind != nil else { return }
            DispatchQueue.main.async { loading.message = ScanLoadingCopy.message(kind: kind, name: name) }
        }

        scanWithRetry(code: code, tag: tag, place: place) { [weak self] result in
            DispatchQueue.main.async {
                if case .success(let scan) = result {
                    let generic = scan.kind == "generic" || scan.venue.genericJoin == true
                    // A sticker tag can change the kind (points), so only a bare code's is remembered
                    RewardsService.rememberCode(code, name: generic ? nil : scan.venue.venueName,
                                                kind: generic ? "generic" : (tag == nil ? scan.kind : nil))
                }
                loading.dismiss(animated: true) {
                    switch result {
                    case .success(let scan):
                        NotificationCenter.default.post(name: .rewardPointsDidChange, object: nil)
                        if scan.kind == "generic" || scan.venue.genericJoin == true {
                            // The generic "Join FavCircles" code: not a store
                            self?.startGettingStarted()
                            return
                        }
                        self?.showStorePage(for: scan.venue) {
                            // "Waiting for a table?" first (Wes, 2026-12-04);
                            // No, or once the line's sheet closes, the usual sheet
                            self?.offerWaitlistIfWaiting(scan) {
                                if scan.kind == "register" {
                                    self?.handleRegisterScan(scan, code: code)
                                } else {
                                    self?.handleWindowScan(scan, code: code)
                                }
                            }
                        }
                    case .failure(let error):
                        if let presenter = self?.presenter {
                            AlertPresenter.showError(error, from: presenter)
                        }
                    }
                }
            }
        }
    }

    /// A scan that hits a dropped or slow connection tries once more before
    /// saying so: the server records a visit once a day and a signup once,
    /// so a second try is safe and answers "already earned today" if the
    /// first one landed (2026-10-30: a scan that succeeded on the server
    /// showed "Can't reach FavCircles" on the phone).
    private func scanWithRetry(code: String, tag: String?, place: ScanLocationProvider.Result,
                               completion: @escaping (Result<RewardScanData, Error>) -> Void) {
        RewardsService.shared.scan(code: code, location: place.location, locationOff: place.locationOff, tag: tag) { result in
            if case .failure(let error) = result, Self.isConnectivity(error) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    RewardsService.shared.scan(code: code, location: place.location, locationOff: place.locationOff, tag: tag, completion: completion)
                }
                return
            }
            completion(result)
        }
    }

    private static func isConnectivity(_ error: Error) -> Bool {
        if let api = error as? APIError, case .noInternet = api { return true }
        let ns = error as NSError
        return ns.domain == NSURLErrorDomain
    }

    // MARK: - First launch after the App Clip

    /// The store they scanned in the App Clip: its page, with a welcome over
    /// it (points earned, how to keep earning, what the points buy)
    func showClipWelcome(_ welcome: ClipWelcome) {
        // The clip saved the store (2026-11-01): open its page, already saved,
        // celebrate, and start the first run from it. No sheet asking them to
        // save what they already saved.
        if welcome.isOnTheirMap {
            showSavedStore(welcome)
            return
        }
        showStorePage(for: welcome.venue) { [weak self] in
            guard let presenter = self?.presenter else { return }
            let sheet = ClipWelcomeViewController(welcome: welcome)
            sheet.onSave = { [weak self] in self?.startSaveFlow(venue: welcome.venue, code: welcome.code) }
            sheet.onSeeRewards = { [weak self] in self?.openThisStoreRewards(venue: welcome.venue) }
            if let controller = sheet.sheetPresentationController {
                controller.detents = [.medium(), .large()]
                controller.prefersGrabberVisible = true
                controller.preferredCornerRadius = 24
            }
            presenter.present(sheet, animated: true)
        }
    }

    private func showSavedStore(_ welcome: ClipWelcome) {
        guard let placeId = welcome.venue.globalPlaceId,
              let tabBar = UIApplication.shared.connectedScenes
                .compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController as? CirclesTabBarController })
                .first,
              let nav = tabBar.selectedViewController as? UINavigationController else {
            DispatchQueue.main.async { self.startClipFirstSessionWithoutPage() }
            return
        }
        let name = welcome.venue.venueName
        let points = welcome.awardedPoints ?? 0
        let line = points > 0 ? "Saved to your map · +\(points) points" : "\(name) is on your map"
        waitUntilNothingPresented(over: tabBar) {
            PlaceService.shared.fetchPlaceById(id: placeId) { result in
                DispatchQueue.main.async {
                    guard case .success(let place) = result else {
                        DispatchQueue.main.async { self.startClipFirstSessionWithoutPage() }
                        return
                    }
                    let page = PlaceDetailViewController(place: place)
                    nav.pushViewController(page, animated: true)
                    let rewardsLive = !welcome.offers.isEmpty || (welcome.awardedPoints ?? 0) > 0
                    let firstSession = (tabBar.view.window?.windowScene?.delegate as? SceneDelegate)?.firstSession
                    // Page → the circle it's in → the map with it selected →
                    // the usual first run (Wes, 2026-11-28; Logic/ClipStoreWalkPlan)
                    let plan = ClipStoreWalkPlan(isNewAccount: firstSession?.clipWalkPending == true,
                                                 hasCircle: welcome.savedCircleId != nil,
                                                 hasLocation: place.location?.clLocation != nil)
                    let walk = ClipStoreWalk(plan: plan, place: place, circleId: welcome.savedCircleId,
                                             tabBar: tabBar, nav: nav) {
                        firstSession?.startClipFirstSession(store: place)
                    }
                    self.storeWalk = walk
                    let celebrate = {
                        CelebrationBurst.show(line, over: tabBar.view)
                        // A moment on the page, then a tour of the store
                        // (Wes, 2026-11-26), then the rest of the walk
                        DispatchQueue.main.asyncAfter(deadline: .now() + 2.6) { [weak page] in
                            guard let page, page.view.window != nil else { return walk.next(after: .storePage) }
                            page.runStoreWelcomeGuide(rewardsLive: rewardsLive) { walk.next(after: .storePage) }
                        }
                    }
                    if let transition = nav.transitionCoordinator {
                        transition.animate(alongsideTransition: nil) { _ in celebrate() }
                    } else {
                        celebrate()
                    }
                }
            }
        }
    }

    /// The store's page couldn't open: the usual first run, from its start
    /// The generic "Join FavCircles" code (JOINUS) scanned in the app (Wes,
    /// 2026-11-09: the demo "FavCircles" venue is never something to save).
    /// A new account gets the first run — "What's your favorite place?" and the
    /// steps after it; everyone else goes straight to adding a place.
    @MainActor private func startGettingStarted() {
        guard let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }),
              let delegate = scene.delegate as? SceneDelegate else { return }
        if FirstFavoriteViewController.isNeeded, !OnboardingManager.shared.isFirstSessionFlowActive {
            delegate.firstSession.armFirstSessionChain()
            delegate.firstSession.continueFirstSessionAfterCarousel()
        } else if !OnboardingManager.shared.isFirstSessionFlowActive {
            delegate.deepLinks.route(.addPlace)
        }
    }

    @MainActor private func startClipFirstSessionWithoutPage() {
        guard let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }),
              let delegate = scene.delegate as? SceneDelegate else { return }
        // Held for a store walk that can't happen: the usual first run instead
        if delegate.firstSession.clipWalkPending {
            delegate.firstSession.startFirstSessionWithoutStore()
            return
        }
        guard !OnboardingManager.shared.isFirstSessionFlowActive else { return }
        delegate.firstSession.armFirstSessionChain()
        delegate.firstSession.continueFirstSessionAfterCarousel()
    }

    // MARK: - Store page

    /// Opens the store's place page on the current tab (unless it's already
    /// the page on screen), then runs `then` over it. Falls back to `then`
    /// alone when the store has no place or the page can't load.
    /// The store takes a waitlist and this scan proves they're there (Wes,
    /// 2026-12-04: only a scan of the window or register code lets someone
    /// join): "Waiting for a table?" with Join the line / No. Join opens the
    /// line's sheet on the store's page; `then` runs after No, or once that
    /// sheet closes. Already in line: their spot is on the page, no question.
    /// A location check that said "away" still asks (the host sees it flagged).
    private func offerWaitlistIfWaiting(_ scan: RewardScanData, then: @escaping () -> Void) {
        guard ScanWaitlistPrompt.shouldAsk(waitlist: scan.waitlist, myWaitlist: scan.myWaitlist),
              let waitlist = scan.waitlist, let presenter = presenter else { return then() }
        let name = scan.venue.venueName
        AlertPresenter.showAlert(
            title: WaitlistCopy.scanPromptTitle(storeName: name),
            message: WaitlistCopy.scanPromptMessage(quoteMinutes: waitlist.quoteMinutes),
            actions: [
                (title: WaitlistCopy.joinButton, style: .default, handler: { [weak self] in
                    guard let page = self?.storePageOnTop(venueId: scan.venue.venueId, globalPlaceId: scan.venue.globalPlaceId) else {
                        return then()
                    }
                    page.presentWaitlist(waitlist.waitlist, entry: nil, venueId: scan.venue.venueId, venueName: name, onClose: then)
                }),
                (title: WaitlistCopy.scanPromptNo, style: .cancel, handler: then)
            ],
            from: presenter)
    }

    /// The store's page the scan just opened, if it's the one showing
    private func storePageOnTop(venueId: String, globalPlaceId: String?) -> PlaceDetailViewController? {
        storePage(globalPlaceId: globalPlaceId)
    }

    private func showStorePage(for venue: RewardVenue, then: @escaping () -> Void) {
        guard let placeId = venue.globalPlaceId,
              let tabBar = UIApplication.shared.connectedScenes
                .compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController as? CirclesTabBarController })
                .first,
              let nav = tabBar.selectedViewController as? UINavigationController else {
            then()
            return
        }
        let push = {
            if let showing = nav.topViewController as? PlaceDetailViewController,
               showing.shownGlobalPlaceId == placeId {
                then()
                return
            }
            PlaceService.shared.fetchPlaceById(id: placeId) { result in
                DispatchQueue.main.async {
                    guard case .success(let place) = result else { then(); return }
                    nav.pushViewController(PlaceDetailViewController(place: place), animated: true)
                    // Present only once the page has finished sliding in: an
                    // alert presented mid-push is silently dropped, which hid
                    // the points result
                    if let transition = nav.transitionCoordinator {
                        transition.animate(alongsideTransition: nil) { _ in then() }
                    } else {
                        then()
                    }
                }
            }
        }
        // Never close a sheet that's up (a new account's zip-code prompt was
        // shut by this, Wes 2026-10-29): wait for it to be answered, then go
        waitUntilNothingPresented(over: tabBar, then: push)
    }

    /// Runs `then` once nothing is presented over `host` (checked every half
    /// second for up to five minutes; after that it goes ahead anyway).
    private func waitUntilNothingPresented(over host: UIViewController, attempt: Int = 0, then: @escaping () -> Void) {
        guard host.presentedViewController != nil, attempt < 600 else { then(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.waitUntilNothingPresented(over: host, attempt: attempt + 1, then: then)
        }
    }

    // MARK: - Typed codes

    /// "Type a code": a brand redemption code from an order card or handout,
    /// or a store sticker's code typed by hand — one box takes both.
    /// `onRedeemed` runs after a brand code is accepted (sticker codes carry
    /// on through the scan flow above).
    func promptForCode(from presenter: UIViewController, onRedeemed: (() -> Void)? = nil) {
        AlertPresenter.showTextInput(
            title: "Type a Code",
            message: "Enter the code from the store's QR card, your receipt, or an order card",
            placeholder: "CODE",
            confirmTitle: "Redeem",
            from: presenter
        ) { [weak self] text in
            let code = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            guard !code.isEmpty else { return }
            self?.submitTypedCode(code, from: presenter, onRedeemed: onRedeemed)
        }
    }

    private func submitTypedCode(_ code: String, from presenter: UIViewController, onRedeemed: (() -> Void)?) {
        RewardsService.shared.redeemCode(code) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let data):
                    NotificationCenter.default.post(name: .rewardPointsDidChange, object: nil)
                    if let awarded = data.awarded {
                        let store = awarded.venueName ?? "the store"
                        AlertPresenter.showSuccess("+\(awarded.points) points from \(store)!", from: presenter)
                    } else {
                        AlertPresenter.showSuccess("Code accepted", from: presenter)
                    }
                    onRedeemed?()
                case .failure(let error):
                    // Not a brand code? It may be a sticker code typed by hand.
                    let message = (error as? APIError)?.serverMessage ?? error.localizedDescription
                    if message.localizedCaseInsensitiveContains("not found") {
                        self?.handleScannedCode(code)
                    } else {
                        AlertPresenter.showError(message: message, from: presenter)
                    }
                }
            }
        }
    }

    // MARK: - Window sticker (discovery / signup / save)

    /// The window QR is for getting the app, saving the store and building
    /// your map: no points and no rewards wording, ever (Wes, 2026-10-30).
    /// Store points come only from the register QR.
    private func handleWindowScan(_ scan: RewardScanData, code: String) {
        guard let presenter = presenter else { return }
        let name = scan.venue.venueName
        if scan.alreadySaved == true {
            welcomeBack(scan)
            return
        }
        // The flyer's coupon came along (2026-11-14): say it's saved, then the save
        let couponLine = scan.coupon.flatMap { StoreCouponCopy.scanLine($0, storeName: name) }
        // Where it will go is said up front (2026-11-16), never asked first
        withSaveTarget { [weak self] target, circles in
            guard let self, let presenter = self.presenter else { return }
            AlertPresenter.showConfirmation(
                title: couponLine != nil ? "Coupon saved" : "Don't forget \(name)!",
                message: [couponLine, StickerSaveCopy.offer(storeName: name, listName: target?.name)].compactMap { $0 }.joined(separator: "\n\n"),
                confirmTitle: "Save",
                cancelTitle: "Not Now",
                from: presenter
            ) { [weak self] in
                self?.startSaveFlow(venue: scan.venue, code: code, target: target, circles: circles)
            }
        }
    }

    /// The circle a store's save lands in (ScanSaveTarget: Favorite Local
    /// Spots, the App Clip's rule), with the circles it was picked from
    private func withSaveTarget(_ then: @escaping (Circle?, [Circle]) -> Void) {
        CircleService.shared.fetchUserCircles { result in
            DispatchQueue.main.async {
                let circles = (try? result.get()) ?? []
                then(ScanSaveTarget.pick(.storeSticker, from: circles), circles)
            }
        }
    }

    // MARK: - Welcome back (already saved)

    /// Someone who already saved the store scanned its code: the card with
    /// next steps (WelcomeBackPlan), or the earlier alert when the card is
    /// switched off or a first run is going.
    private func welcomeBack(_ scan: RewardScanData) {
        guard WelcomeBackCardPreference.isOn, !OnboardingManager.shared.isFirstSessionFlowActive else {
            // The alert has only ever followed a window scan
            if scan.kind != "register", let presenter { showWelcomeBack(scan, from: presenter) }
            return
        }
        // Their save (their rating) or, without one, the store: the bell's state
        guard let placeId = scan.savedPlace?.placeId ?? scan.venue.globalPlaceId else {
            return showWelcomeBackCard(scan, place: nil)
        }
        PlaceService.shared.fetchPlaceById(id: placeId) { [weak self] result in
            DispatchQueue.main.async { self?.showWelcomeBackCard(scan, place: try? result.get()) }
        }
    }

    private func showWelcomeBackCard(_ scan: RewardScanData, place: Place?) {
        guard let presenter else { return }
        let venue = scan.venue
        let name = venue.venueName
        let rewardsLive = scan.loyaltyLive == true
        var input = WelcomeBackPlan.Input(storeName: name)
        input.rewardsLive = rewardsLive
        input.canRedeem = rewardsLive && RewardsAvailability.nextReward(scan.rewardDetails)?.canRedeem == true
        input.rewardLine = rewardsLive ? RewardsAvailability.welcomeBackLine(scan.rewardDetails) : nil
        input.visitLine = scan.visitLine
        input.specialLine = scan.specialLine
        input.couponLine = scan.coupon.flatMap { StoreCouponCopy.scanLine($0, storeName: name) }
        input.hasSave = scan.savedPlace != nil
        input.hasCircle = scan.savedPlace?.circleId != nil
        input.alertsOn = place?.followAlerts
        input.knowsRating = place?.isAddedByCurrentUser == true
        input.hasRating = place?.userRating != nil
        input.ratedAt = place?.userRatedAt
        let card = WelcomeBackPlan.card(input)

        let sheet = WelcomeBackViewController(card: card)
        sheet.onStep = { [weak self] step in
            guard let self else { return }
            switch step {
            case .rewards:
                self.openThisStoreRewards(venue: venue)
            case .rate:
                if let saved = scan.savedPlace { PostCheckInRatePresenter.offerAfterVisit(placeId: saved.placeId, venue: venue) }
            case .whoSaved:
                guard let saved = scan.savedPlace else { return }
                let savers = PlaceSaversViewController()
                savers.placeId = saved.placeId
                savers.placeName = name
                self.push(savers)
            case .whereSaved:
                if let saved = scan.savedPlace, let circleId = saved.circleId {
                    self.openSavedCircle(circleId: circleId, placeId: saved.placeId)
                }
            case .alerts:
                break // stays on the card (onTurnOnAlerts)
            }
        }
        sheet.onTurnOnAlerts = { [weak self] done in
            self?.turnOnAlerts(venue: venue, place: place, completion: done)
        }
        AnalyticsService.shared.logEvent("welcome_back_card", parameters: [
            "kind": scan.kind, "steps": card.steps.map(WelcomeBackPlan.name).joined(separator: ",")
        ])
        WelcomeBackViewController.present(sheet, from: presenter)
    }

    /// The bell from the card: follow the store if they don't yet, then its
    /// alerts; the page under the card shows its bell on.
    private func turnOnAlerts(venue: RewardVenue, place: Place?, completion: @escaping (Bool) -> Void) {
        guard let id = venue.globalPlaceId ?? place?.id else { return completion(false) }
        let alerts = {
            PlaceService.shared.setPlaceAlerts(id: id, on: true) { [weak self] result in
                DispatchQueue.main.async {
                    let on = (try? result.get())?.alertsOn == true
                    if on { self?.storePage(globalPlaceId: venue.globalPlaceId)?.noteAlertsTurnedOn() }
                    completion(on)
                }
            }
        }
        if place?.isFollowing == true { return alerts() }
        PlaceService.shared.followPlace(id: id) { _ in DispatchQueue.main.async { alerts() } }
    }

    /// The store's page on the current tab, whatever is presented over it
    private func storePage(globalPlaceId: String?) -> PlaceDetailViewController? {
        let nav = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController as? CirclesTabBarController }
            .first?.selectedViewController as? UINavigationController
        guard let page = nav?.topViewController as? PlaceDetailViewController else { return nil }
        if let globalPlaceId, page.shownGlobalPlaceId != globalPlaceId { return nil }
        return page
    }

    /// A saved store's window QR: lead with something worth tapping (Wes,
    /// 2026-11-05: "something more exciting… not just show me where it's
    /// saved"). Live rewards first (points here, the next reward), then who
    /// else saved it, then the circle it's in. Stores whose rewards aren't
    /// live get no rewards wording.
    private func showWelcomeBack(_ scan: RewardScanData, from presenter: UIViewController) {
        let name = scan.venue.venueName
        let rewardsLive = scan.loyaltyLive == true
        let line = rewardsLive ? RewardsAvailability.welcomeBackLine(scan.rewardDetails) : nil
        let canRedeem = rewardsLive && RewardsAvailability.nextReward(scan.rewardDetails)?.canRedeem == true

        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []
        if rewardsLive {
            actions.append((title: canRedeem ? "Use my reward" : "See my rewards", style: .default, handler: { [weak self] in
                self?.openThisStoreRewards(venue: scan.venue)
            }))
        }
        if let saved = scan.savedPlace {
            actions.append((title: "Who else saved it", style: .default, handler: { [weak self] in
                let savers = PlaceSaversViewController()
                savers.placeId = saved.placeId
                savers.placeName = name
                self?.push(savers)
            }))
            // The circle it's saved in, scrolled to it (2026-10-30)
            if let circleId = saved.circleId {
                actions.append((title: "Where it's saved", style: .default, handler: { [weak self] in
                    self?.openSavedCircle(circleId: circleId, placeId: saved.placeId)
                }))
            }
        }
        actions.append((title: "OK", style: .cancel, handler: {}))

        var message = "\(name) is already in your circles."
        if let line { message += "\n\n\(line)" }
        if let special = scan.specialLine { message += "\n\n\(special)" }
        // The flyer's coupon came along (2026-11-14)
        let couponLine = scan.coupon.flatMap { StoreCouponCopy.scanLine($0, storeName: name) }
        if let couponLine { message = couponLine + "\n\n" + message }
        AlertPresenter.showAlert(title: couponLine != nil ? "Coupon saved" : "Welcome back!", message: message, actions: actions, from: presenter)
    }

    /// "Save this store?" after a register scan, into the circle they pick
    private func offerSave(venue: RewardVenue, code: String, bonus: Int) {
        withSaveTarget { [weak self] target, circles in
            guard let self, let presenter = self.presenter else { return }
            AlertPresenter.showConfirmation(
                title: "Save \(venue.venueName)?",
                message: StickerSaveCopy.offer(storeName: venue.venueName, listName: target?.name, bonus: bonus),
                confirmTitle: bonus > 0 ? "Save & Earn" : "Save",
                cancelTitle: "Not Now",
                from: presenter
            ) { [weak self] in
                self?.startSaveFlow(venue: venue, code: code, target: target, circles: circles)
            }
        }
    }

    /// Saves straight into the shown list; the picker only when there is no
    /// circle at all. `target`/`circles` come from the offer's lookup; absent
    /// (the App Clip welcome's button), they are looked up here.
    private func startSaveFlow(venue: RewardVenue, code: String, target: Circle? = nil, circles: [Circle]? = nil) {
        guard let circles else {
            return withSaveTarget { [weak self] target, circles in self?.startSaveFlow(venue: venue, code: code, target: target, circles: circles) }
        }
        if let target {
            savePlace(venue: venue, code: code, to: target, others: circles.filter { $0.id != target.id })
            return
        }
        guard let presenter = presenter else { return }
        pendingVenue = venue
        pendingCode = code
        let circleSelectionVC = CircleSelectionViewController(customTitle: StickerSaveCopy.pickerTitle(storeName: venue.venueName))
        circleSelectionVC.delegate = self
        presenter.present(circleSelectionVC, animated: true)
    }

    private func savePlace(venue: RewardVenue, code: String, to circle: Circle, others: [Circle] = []) {
        guard let presenter = presenter else { return }
        let loading = AlertPresenter.showLoading(message: "Saving place...", from: presenter)

        var geoLocation: GeoLocation?
        if let location = venue.location {
            geoLocation = GeoLocation(type: "Point", coordinates: [location.lng, location.lat])
        }

        let category = PlaceCategory(rawValue: venue.category ?? "") ?? .restaurant

        PlaceService.shared.addPlaceFromPOI(
            name: venue.placeName ?? venue.venueName,
            address: venue.placeAddress ?? "",
            location: geoLocation,
            category: category,
            circleId: circle.id,
            notes: nil,
            googlePlaceId: venue.googlePlaceId,
            // The store's venue record: stores with no Google id link too
            globalPlaceId: venue.globalPlaceId
        ) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let place):
                    self?.confirmSaveReward(code: code, venue: venue, loading: loading, savedTo: circle.name,
                                            move: others.isEmpty ? nil : (place: place, circles: others))
                case .failure(let error):
                    if let duplicate = PlaceDuplicate.from(error) {
                        // Already in one of their circles (the scan's own check
                        // missed it): not an error — say so, and still claim
                        // the save points if they were never paid
                        self?.confirmSaveReward(code: code, venue: venue, loading: loading, alreadySaved: duplicate)
                        return
                    }
                    loading.dismiss(animated: true) {
                        if let presenter = self?.presenter {
                            AlertPresenter.showError(error, from: presenter)
                        }
                    }
                }
            }
        }
    }

    /// Claims the one-time save points, then tells the user. `alreadySaved`
    /// is the server's "you already have it" answer to the save: the place
    /// was in a circle all along, so the wording is "already saved", never
    /// an error.
    private func confirmSaveReward(code: String, venue: RewardVenue, loading: UIAlertController,
                                   alreadySaved: PlaceDuplicate? = nil, savedTo: String? = nil,
                                   move: (place: Place, circles: [Circle])? = nil) {
        RewardsService.shared.confirmStickerSave(code: code) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let presenter = self?.presenter else { return }
                    // "Move to another list" when it just landed somewhere (2026-11-16)
                    let moveAction: (title: String, style: UIAlertAction.Style, handler: () -> Void)? = move.map { pair in
                        (title: StickerSaveCopy.moveButton, style: .default, handler: { [weak self] in self?.offerMove(pair.place, among: pair.circles) })
                    }
                    let savedWhere: String = {
                        guard let duplicate = alreadySaved else { return StickerSaveCopy.saved(listName: savedTo) }
                        if let circle = duplicate.circleName {
                            return "\(venue.venueName) is already in your \"\(circle)\" circle."
                        }
                        return "\(venue.venueName) is already in your circles."
                    }()
                    switch result {
                    case .success(let save):
                        if let awarded = save.awarded {
                            self?.showWithMyRewards(
                                title: alreadySaved == nil
                                    ? "Place saved! +\(awarded.points) points"
                                    : "Already saved! +\(awarded.points) points",
                                message: (alreadySaved == nil && savedTo != nil ? "\(savedWhere) " : "") + "You now have \(save.venueBalance ?? save.balance) points at \(venue.venueName).",
                                from: presenter,
                                highlight: venue.venueId, earned: awarded.points,
                                extra: moveAction
                            )
                        } else if alreadySaved != nil {
                            AlertPresenter.showSuccess(title: "Already saved", message: savedWhere, from: presenter)
                        } else if let moveAction {
                            AlertPresenter.showAlert(title: savedWhere, message: nil, actions: [moveAction, (title: "OK", style: .cancel, handler: {})], from: presenter)
                        } else {
                            AlertPresenter.showSuccess(savedWhere, from: presenter)
                        }
                    case .failure:
                        // The place is saved either way — don't surface a reward hiccup as an error
                        if let moveAction {
                            AlertPresenter.showAlert(title: savedWhere, message: nil, actions: [moveAction, (title: "OK", style: .cancel, handler: {})], from: presenter)
                        } else {
                            AlertPresenter.showSuccess(savedWhere, from: presenter)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Register card (visit + redemption)

    /// Confetti across the whole window, added just after the points message
    /// appears so it falls over it, with the success buzz. Reduce Motion: the buzz only.
    static func celebratePoints(over presenter: UIViewController) {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        guard !UIAccessibility.isReduceMotionEnabled else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak presenter] in
            guard let window = presenter?.view.window else { return }
            CelebrationBurst.rainConfetti(over: window)
        }
    }

    private func handleRegisterScan(_ scan: RewardScanData, code: String) {
        guard let presenter = presenter else { return }
        // After the points: offer to save the store if it isn't saved yet;
        // already on their map, a quick FavCircles rating now and then
        // (Wes, 2026-11-09: PostVisitRatingRule — Google stays as it is)
        let afterPoints: () -> Void = { [weak self] in
            if scan.alreadySaved == false {
                self?.offerSave(venue: scan.venue, code: code, bonus: scan.saveBonus)
                return
            }
            if scan.awarded != nil, let placeId = scan.savedPlace?.placeId {
                PostCheckInRatePresenter.offerAfterVisit(placeId: placeId, venue: scan.venue)
            }
        }

        // Per-store loyalty: points earned here spend here — every number in
        // this flow is the balance AT this shop (fallback: old-server payload)
        let balanceHere = scan.venueBalance ?? scan.balance

        // A store not on the loyalty program: no rewards wording at all (Wes,
        // 2026-10-30: never embarrass an owner who allows the window QR but
        // hasn't bought into rewards). The store page is open; offer the save.
        // Already saved: the welcome-back card, never silence (Wes,
        // 2026-12-18: a figure's points code opened the page and said nothing).
        if scan.loyaltyPaused == true {
            switch WelcomeBackPlan.afterPointsCodeWithoutRewards(alreadySaved: scan.alreadySaved) {
            case .welcomeBack where WelcomeBackCardPreference.isOn && !OnboardingManager.shared.isFirstSessionFlowActive:
                welcomeBack(scan)
            default:
                afterPoints()
            }
            return
        }

        // Location off for FavCircles: no points until it's on (Wes,
        // 2026-12-05). Settings, then scan again.
        if scan.locationOff == true {
            AlertPresenter.showAlert(
                title: ScanLocationCopy.offTitle,
                message: ScanLocationCopy.offMessage(storeName: scan.venue.venueName),
                actions: [
                    (title: ScanLocationCopy.openSettings, style: .default, handler: {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }),
                    (title: "Not now", style: .cancel, handler: afterPoints)
                ],
                from: presenter)
            return
        }

        var title = scan.venue.venueName
        var message = ""
        if let awarded = scan.awarded {
            // Points earned: confetti over the message (Wes, 2026-12-05: "Why
            // don't I see confetti when it gave me the points?")
            if awarded.points > 0 { Self.celebratePoints(over: presenter) }
            title = "+\(awarded.points) points at \(scan.venue.venueName)!"
            // "Welcome!" on a first visit, "Visit 12. Thanks for coming back." for a regular
            message = RewardsAvailability.visitGreeting(visits: scan.visits, visitLine: scan.visitLine,
                                                        balance: balanceHere, earned: awarded.points)
            // A win-back or birthday bonus the store promised, paid on this visit
            if let bonus = awarded.bonus, bonus > 0 {
                message = "That includes your +\(bonus) bonus from \(scan.venue.venueName). " + message
            }
        } else if scan.notAtStore == true {
            title = "Scan this at the store"
            message = "Points are for purchases at \(scan.venue.venueName), so the register code only earns when your phone is there. You have \(balanceHere) points here."
        } else if scan.removedFromRewards == true {
            title = scan.venue.venueName
            message = "\(scan.venue.venueName) has taken you off its rewards. Ask at the counter if that's a mistake."
        } else if scan.alreadyEarnedToday == true {
            title = "Already earned today"
            message = "You've collected today's points at \(scan.venue.venueName). You have \(balanceHere) points here."
        } else if balanceHere > 0 {
            message = "You have \(balanceHere) points here."
        }

        // What the store is saying now (Wes, 2026-12-08: a regular should see
        // the special, not only their points)
        if let special = scan.specialLine, scan.notAtStore != true, scan.removedFromRewards != true {
            message += message.isEmpty ? special : "\n\n\(special)"
        }

        let affordableOffers = (scan.offers ?? []).filter { $0.pointsCost <= balanceHere }

        // A claimed coupon became its counter ticket on this scan (2026-11-14):
        // the ticket is already open; one tap shows it to staff
        var couponAction: (title: String, style: UIAlertAction.Style, handler: () -> Void)?
        if let coupon = scan.coupon, let voucher = coupon.voucher, let line = StoreCouponCopy.ticketLine(coupon) {
            message += "\n\n\(line)"
            RewardsService.shared.storeActiveVoucher(voucher)
            couponAction = (title: StoreCouponCopy.ticketButton(coupon) ?? "Show my coupon", style: .default, handler: { [weak self] in
                guard let presenter = self?.presenter else { return }
                let ticket = VoucherViewController(voucher: voucher)
                ticket.modalPresentationStyle = .fullScreen
                presenter.present(ticket, animated: true)
            })
        }

        guard !affordableOffers.isEmpty else {
            // The store's own terms (Wes, 2026-10-29): "75 more points for a
            // free coffee · about 3 more visits", the same line as Get Rewards
            if let next = RewardsAvailability.nextReward(scan.rewardDetails) {
                message += "\n\n\(RewardsAvailability.nextRewardLine(next))"
            }
            // OK, or straight to their rewards (Wes, 2026-10-30). The save
            // offer follows OK only: My Rewards leaves the store page.
            var plain: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []
            if let couponAction { plain.append(couponAction) }
            plain.append((title: "My Rewards", style: .default, handler: { [weak self] in
                self?.openStoreRewards(highlight: scan.venue.venueId, earned: scan.awarded?.points)
            }))
            plain.append((title: "OK", style: .cancel, handler: afterPoints))
            AlertPresenter.showAlert(title: title, message: message, actions: plain, from: presenter)
            return
        }

        message += "\n\nYou have enough points for a reward — redeem one right now at the counter?"

        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = affordableOffers.map { offer in
            (title: "\(offer.title) — \(offer.pointsCost) pts", style: .default, handler: { [weak self] in
                self?.redeemOffer(offer, venue: scan.venue)
            })
        }
        if let couponAction { actions.insert(couponAction, at: 0) }
        actions.append((title: "My Rewards", style: .default, handler: { [weak self] in
            self?.openStoreRewards(highlight: scan.venue.venueId, earned: scan.awarded?.points)
        }))
        actions.append((title: "Not now", style: .default, handler: afterPoints))

        AlertPresenter.showActionSheet(
            title: title,
            message: message,
            actions: actions,
            from: presenter
        )
    }

    /// A rewards result with two ways out: My Rewards (the Store Rewards
    /// screen) or OK, which carries on with `onOK` (Wes, 2026-10-30: saving a
    /// store from its QR code earns points too, so it gets the button as well)
    private func showWithMyRewards(title: String, message: String, from presenter: UIViewController, onOK: (() -> Void)? = nil,
                                   highlight venueId: String? = nil, earned: Int? = nil,
                                   extra: (title: String, style: UIAlertAction.Style, handler: () -> Void)? = nil) {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = [
            (title: "My Rewards", style: .default, handler: { [weak self] in self?.openStoreRewards(highlight: venueId, earned: earned) })
        ]
        if let extra { actions.append(extra) }
        actions.append((title: "OK", style: .cancel, handler: { onOK?() }))
        AlertPresenter.showAlert(title: title, message: message, actions: actions, from: presenter)
    }

    /// "Move to another list": the just-saved store goes to the circle they pick
    private func offerMove(_ place: Place, among circles: [Circle]) {
        guard let presenter else { return }
        let picker = CirclePickerViewController(circles: circles)
        picker.pickerTitle = CirclePickerCopy.pairedTitle
        picker.forMove = true
        picker.placeName = place.name
        picker.placeAddress = place.address
        picker.onCircleSelected = { [weak self] target in
            guard let presenter = self?.presenter else { return }
            let loading = AlertPresenter.showLoading(message: "Moving…", from: presenter)
            PlaceService.shared.movePlaceToCircle(placeId: place.id, targetCircleId: target.id) { result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        switch result {
                        case .success:
                            NotificationCenter.default.post(name: .refreshCircles, object: nil)
                            AlertPresenter.showSuccess("Moved to \(target.name).", from: presenter)
                        case .failure(let error):
                            AlertPresenter.showError(error, from: presenter)
                        }
                    }
                }
            }
        }
        let nav = UINavigationController(rootViewController: picker)
        nav.modalPresentationStyle = .pageSheet
        nav.sheetPresentationController?.detents = [.medium(), .large()]
        nav.sheetPresentationController?.prefersGrabberVisible = true
        presenter.present(nav, animated: true)
    }

    /// The circle a store is saved in, scrolled to the store and flashed
    private func openSavedCircle(circleId: String, placeId: String) {
        CircleService.shared.fetchCircleById(id: circleId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let circle) = result else {
                    if case .failure(let error) = result, let presenter = self?.presenter { AlertPresenter.showError(error, from: presenter) }
                    return
                }
                let detail = CircleDetailViewController(circle: circle)
                detail.highlightPlaceId = placeId
                self.push(detail)
            }
        }
    }

    /// This store's own rewards page — points here, the next reward, your
    /// visits — not the hub for every store (Wes, 2026-11-12: "See my
    /// rewards" after scanning a store should be that store's page; the
    /// page's own "All my rewards" button leads to the rest). Falls back to
    /// the hub, with this store outlined, when the page can't be built.
    private func openThisStoreRewards(venue: RewardVenue) {
        guard let placeId = venue.globalPlaceId, let presenter else {
            openStoreRewards(highlight: venue.venueId)
            return
        }
        let loading = AlertPresenter.showLoading(message: "Loading rewards\u{2026}", from: presenter)
        var place: Place?
        var data: PlaceVenueData?
        let group = DispatchGroup()
        group.enter()
        PlaceService.shared.fetchPlaceById(id: placeId) { result in
            DispatchQueue.main.async { place = try? result.get(); group.leave() }
        }
        group.enter()
        RewardsService.shared.getVenueByPlace(placeId: placeId, googlePlaceId: venue.googlePlaceId) { result in
            DispatchQueue.main.async { data = try? result.get(); group.leave() }
        }
        group.notify(queue: .main) { [weak self] in
            loading.dismiss(animated: true) {
                guard let self else { return }
                if let place, let page = GetRewardsViewController(place: place, data: data) {
                    self.push(page)
                } else {
                    self.openStoreRewards(highlight: venue.venueId)
                }
            }
        }
    }

    /// The Store Rewards screen (every store's points and offers), pushed on
    /// the screen the scan result showed over
    private func openStoreRewards(highlight venueId: String? = nil, earned: Int? = nil) {
        let hub = RewardsHubViewController()
        hub.initialTab = .rewards
        // The store just earned at leads, outlined, with "+25 just now"
        hub.highlightVenueId = venueId
        hub.justEarnedPoints = earned
        push(hub)
    }

    /// Usually the tab bar: push onto the current tab, after the store page,
    /// so Back returns to the store
    private func push(_ controller: UIViewController) {
        let tabNav = (presenter as? UITabBarController)?.selectedViewController as? UINavigationController
        if let nav = tabNav ?? presenter?.navigationController ?? (presenter as? UINavigationController) {
            nav.pushViewController(controller, animated: true)
        } else if let presenter {
            presenter.present(UINavigationController(rootViewController: controller), animated: true)
        }
    }

    private func redeemOffer(_ offer: RewardOffer, venue: RewardVenue) {
        // The one redemption flow (UIViewController+RewardRedemption)
        presenter?.redeemOffer(offer, venueId: venue.venueId, venueName: venue.venueName)
    }
}

// MARK: - CircleSelectionDelegate

extension StickerRewardCoordinator: CircleSelectionDelegate {

    func circleSelectionViewController(_ controller: CircleSelectionViewController, didSelectCircle circle: Circle) {
        let venue = pendingVenue
        let code = pendingCode
        pendingVenue = nil
        pendingCode = nil

        controller.dismiss(animated: true) { [weak self] in
            guard let venue = venue, let code = code else { return }
            self?.savePlace(venue: venue, code: code, to: circle)
        }
    }

    func circleSelectionViewControllerDidCancel(_ controller: CircleSelectionViewController) {
        pendingVenue = nil
        pendingCode = nil
        controller.dismiss(animated: true)
    }
}
