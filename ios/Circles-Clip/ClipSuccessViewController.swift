import UIKit
import StoreKit
import PassKit

// After sign-in, and on every later scan by someone the clip knows: redeem
// the code, then show what they earned here, how to keep earning and what the
// store's points buy (Wes, 2026-10-31), over the store's photo. Hands the
// session to the full app and offers it via SKOverlay.
final class ClipSuccessViewController: UIViewController, SKOverlayDelegate {

    private let session: ClipSession
    private let isNewSignIn: Bool
    /// The account was made by this sign-in: the steps after the save
    /// (where they live, first favorites, people) come before the app (2026-11-24)
    private let isNewAccount: Bool
    private var scanResult: ScanResult?
    private let invocation: ClipInvocation
    private let code: String
    private let preview: VenuePreview

    private let backdrop = ClipBackdropView()
    private let brandMark = ClipTheme.brandMarkView(side: 40)
    private lazy var brandHeader = ClipTheme.brandHeader(mark: brandMark)
    private let stack = UIStackView()
    private let hookLabel = ClipTheme.label(ClipTheme.serif(46))
    private let nameLabel = ClipTheme.label(.systemFont(ofSize: 22, weight: .semibold))
    private let detailLabel = ClipTheme.label(.systemFont(ofSize: 17), color: UIColor.white.withAlphaComponent(0.9))
    private let panel = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
    private let panelStack = UIStackView()
    private let getAppButton = ClipTheme.primaryButton("Get the FavCircles app")
    /// The store's card in Apple Wallet, where its rewards are live (2026-11-26)
    private let walletButton = ClipTheme.glassButton("Add to Apple Wallet")
    private var walletVenueId: String?
    /// The card is already in Wallet: the button opens it (2026-11-28)
    private var walletHasCard = false
    private let signOutButton = ClipTheme.linkButton("")
    private let spinner = UIActivityIndicatorView(style: .large)
    private var overlayPresented = false
    private var stackBottom: NSLayoutConstraint?
    /// The result between the header and the bottom: scrolls when the rewards
    /// panel, Wallet and an open ticket make it taller than the screen
    private let contentScroll = UIScrollView()
    /// "Rate it 0–10" under the saved-store result (their own save)
    private let rateStack = UIStackView()
    private let rateLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .semibold))
    private var ratePlaceId: String?
    /// "Waiting for a table?" — the store's waitlist (2026-11-09)
    private let waitStack = UIStackView()
    private let waitLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .semibold))
    private let partyControl = UISegmentedControl(items: (1...6).map { "\($0)" })
    private lazy var joinLineButton = ClipTheme.primaryButton("Join the line")
    private var waitlistVenueId: String?
    private var waitlistObservers: [NSObjectProtocol] = []
    private var waitlistEntryShown = false
    /// Their spot, once they're in line: its own coloured card
    private let waitCard = ClipWaitlistCard()
    /// Whether iOS lets this clip notify (asked when they join the line)
    private var waitlistCanNotify = true
    /// While they wait with the clip open, the screen checks for itself
    private var waitlistPoll: Timer?
    private var waitlistWasCalled = false
    /// The rewards panel's last state, so a redeem or an open ticket redraws it
    private var panelState: (balance: Int, earnRate: Int?, nextLine: String?)?
    /// A ticket still open at this store (closing the clip doesn't lose it)
    private var openTicket: ClipVoucher?
    private var checkedTickets = false

    init(session: ClipSession, isNewSignIn: Bool, isNewAccount: Bool = false, invocation: ClipInvocation, code: String, preview: VenuePreview) {
        self.session = session
        self.isNewSignIn = isNewSignIn
        self.isNewAccount = isNewAccount
        self.invocation = invocation
        self.code = code
        self.preview = preview
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        // A prompt hid the App Store banner (ClipPrompt): back once nothing is over this screen
        NotificationCenter.default.addObserver(forName: .clipPromptClosed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.overlayPresented else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                    guard let self, self.presentedViewController == nil else { return }
                    self.overlayPresented = false
                    self.presentInstallOverlay(afterDelay: 0)
                }
            }
        }
        view.backgroundColor = ClipTheme.ink
        navigationController?.setNavigationBarHidden(true, animated: false)
        setupUI()
        Task { await backdrop.loadPhoto(from: preview.coverUrl.flatMap(URL.init(string:))) }

        // Hand the session to the full app FIRST — even if the scan call fails,
        // the install lands logged in.
        ClipHandoff.storeAuthHandoff(session: session, isNewSignIn: isNewSignIn)
        ClipNotifications.shared.register(session: session, code: code)

        if preview.isGeneric {
            // Generic join: nothing to redeem — the welcome gifts are claimed in
            // the full app. Mark the code handled so the full app's first launch
            // doesn't re-run the sticker flow on it.
            ClipHandoff.markStickerHandled(code)
            showGenericWelcome()
        } else {
            redeem()
        }
    }

    private func setupUI() {
        view.addSubview(backdrop)
        view.addSubview(brandHeader)

        stack.axis = .vertical
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        contentScroll.translatesAutoresizingMaskIntoConstraints = false
        contentScroll.showsVerticalScrollIndicator = false
        view.addSubview(contentScroll)
        contentScroll.addSubview(stack)

        hookLabel.adjustsFontSizeToFitWidth = true
        hookLabel.minimumScaleFactor = 0.7
        [hookLabel, nameLabel, detailLabel].forEach(ClipTheme.lift)

        panel.layer.cornerRadius = 18
        panel.layer.masksToBounds = true
        panel.layer.borderWidth = 1
        panel.layer.borderColor = UIColor.white.withAlphaComponent(0.18).cgColor
        panelStack.axis = .vertical
        panelStack.spacing = 10
        panelStack.translatesAutoresizingMaskIntoConstraints = false
        panel.contentView.addSubview(panelStack)
        panel.isHidden = true

        getAppButton.addTarget(self, action: #selector(getAppTapped), for: .touchUpInside)
        let firstName = session.displayName?.split(separator: " ").first.map(String.init)
        signOutButton.configuration?.attributedTitle = AttributedString(
            firstName.map { "Not \($0)? Sign out" } ?? "Not you? Sign out",
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15, weight: .medium)]))
        signOutButton.addTarget(self, action: #selector(signOutTapped), for: .touchUpInside)
        if isNewAccount {
            // The steps come first; the app is the last of them
            getAppButton.configuration?.attributedTitle = AttributedString("Keep going", attributes: AttributeContainer([.font: ClipTheme.primaryFont]))
            signOutButton.configuration?.attributedTitle = AttributedString("Skip to the app", attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15, weight: .medium)]))
            signOutButton.removeTarget(self, action: #selector(signOutTapped), for: .touchUpInside)
            signOutButton.addTarget(self, action: #selector(skipToAppTapped), for: .touchUpInside)
        }

        rateStack.axis = .vertical
        rateStack.spacing = 8
        rateStack.isHidden = true
        rateLabel.text = "Rate it 0–10"
        ClipTheme.lift(rateLabel)
        let pills = UIStackView()
        pills.axis = .horizontal
        pills.spacing = 4
        pills.distribution = .fillEqually
        for value in 0...10 {
            let button = UIButton(type: .system)
            button.setTitle("\(value)", for: .normal)
            button.setTitleColor(.white, for: .normal)
            button.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
            button.layer.cornerRadius = 8
            button.layer.borderWidth = 1
            button.layer.borderColor = UIColor.white.withAlphaComponent(0.45).cgColor
            button.heightAnchor.constraint(equalToConstant: 32).isActive = true
            button.tag = value
            button.addTarget(self, action: #selector(rateTapped(_:)), for: .touchUpInside)
            pills.addArrangedSubview(button)
        }
        rateStack.addArrangedSubview(rateLabel)
        rateStack.addArrangedSubview(pills)

        waitStack.axis = .vertical
        waitStack.spacing = 8
        waitStack.isHidden = true
        waitLabel.text = ClipWaitlistCopy.prompt
        ClipTheme.lift(waitLabel)
        partyControl.selectedSegmentIndex = 1
        partyControl.selectedSegmentTintColor = ClipTheme.gold
        partyControl.setTitleTextAttributes([.foregroundColor: UIColor.white], for: .normal)
        partyControl.setTitleTextAttributes([.foregroundColor: ClipTheme.ink], for: .selected)
        joinLineButton.addTarget(self, action: #selector(joinLineTapped), for: .touchUpInside)
        waitCard.isHidden = true
        [waitLabel, partyControl, joinLineButton, waitCard].forEach { waitStack.addArrangedSubview($0) }

        walletButton.configuration?.image = UIImage(systemName: "wallet.pass.fill")
        walletButton.configuration?.imagePadding = 8
        walletButton.isHidden = true
        walletButton.addTarget(self, action: #selector(walletTapped), for: .touchUpInside)
        [hookLabel, nameLabel, detailLabel, rateStack, waitStack, panel, walletButton, getAppButton, signOutButton].forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(14, after: hookLabel)
        stack.setCustomSpacing(6, after: nameLabel)
        stack.setCustomSpacing(18, after: detailLabel)
        stack.setCustomSpacing(18, after: rateStack)
        stack.setCustomSpacing(18, after: waitStack)
        stack.setCustomSpacing(18, after: panel)
        stack.setCustomSpacing(12, after: walletButton)
        stack.setCustomSpacing(4, after: getAppButton)
        stack.isHidden = true

        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()
        view.addSubview(spinner)

        let bottom = contentScroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8)
        stackBottom = bottom
        bottom.isActive = true
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            brandHeader.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            brandHeader.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            brandHeader.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            panelStack.topAnchor.constraint(equalTo: panel.contentView.topAnchor, constant: 16),
            panelStack.bottomAnchor.constraint(equalTo: panel.contentView.bottomAnchor, constant: -16),
            panelStack.leadingAnchor.constraint(equalTo: panel.contentView.leadingAnchor, constant: 18),
            panelStack.trailingAnchor.constraint(equalTo: panel.contentView.trailingAnchor, constant: -18),
            contentScroll.topAnchor.constraint(equalTo: brandHeader.bottomAnchor, constant: 12),
            contentScroll.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            contentScroll.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            contentScroll.contentLayoutGuide.widthAnchor.constraint(equalTo: contentScroll.frameLayoutGuide.widthAnchor),
            // Short results sit at the bottom as before; taller ones scroll
            contentScroll.contentLayoutGuide.heightAnchor.constraint(greaterThanOrEqualTo: contentScroll.frameLayoutGuide.heightAnchor),
            stack.leadingAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.leadingAnchor, constant: 26),
            stack.trailingAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.trailingAnchor, constant: -26),
            stack.topAnchor.constraint(greaterThanOrEqualTo: contentScroll.contentLayoutGuide.topAnchor, constant: 4),
            stack.bottomAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.bottomAnchor),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    // MARK: - Redeem

    private func redeem() {
        Task { @MainActor in
            // Register codes: Apple can confirm the phone is at the store
            // (no prompt). Only a clear "not here" withholds the visit points.
            // Window codes too where the store takes a waitlist (Wes,
            // 2026-12-04): the answer goes to the host as "location not
            // confirmed" and never stops them joining the line.
            var atStore: Bool?
            if (preview.kind == "register" && preview.loyaltyLive == true)
                || (preview.kind != "register" && preview.waitlist?.enabled == true) {
                atStore = await invocation.confirmAtStore(latitude: preview.location?.latitude,
                                                          longitude: preview.location?.longitude)
            }
            do {
                // A store's window code saves the store as it signs them in;
                // so does a points sticker or Favvy (window code + its tag),
                // which also pays the visit (2026-11-20)
                let saves = preview.isStoreWindow || (invocation.tag != nil && !preview.isGeneric)
                let consented = ClipRewardsConsent.agreed(code: code)
                let result = try await ClipAPIClient.shared.redeemSticker(code: code, token: session.token, atStore: atStore,
                                                                          save: saves, ref: invocation.ref, coupon: invocation.coupon,
                                                                          tag: invocation.tag, shareWithStore: consented)
                if consented { ClipRewardsConsent.sent(code: code) }
                // Scan handled in-clip — tell the full app not to redeem it again
                // A save that has to wait for the app goes through its own
                // save flow, not a welcome sheet as well
                ClipHandoff.markStickerHandled(code, welcome: result.savePending == true ? nil : result.venue.map { venue in
                    ClipHandoff.Welcome(code: code, kind: result.kind, venue: venue,
                                        awardedPoints: result.awarded?.points,
                                        venueBalance: result.venueBalance,
                                        earnRate: result.earnRate ?? preview.earnRate,
                                        offers: result.offers ?? preview.offers ?? [],
                                        nextRewardLine: result.nextRewardLine,
                                        alreadySaved: result.alreadySaved,
                                        saved: result.saved,
                                        savedCircleId: result.savedPlace?.circleId)
                })
                if result.savePending == true {
                    // Couldn't save it just now: the app's own flow finishes it
                    ClipHandoff.markStickerPending(code)
                }
                show(result)
            } catch ClipAPIError.unauthorized {
                // The remembered session ran out: sign in again
                ClipSession.clear()
                navigationController?.setViewControllers([ClipOfferViewController(invocation: invocation)], animated: true)
            } catch {
                // Let the full app's existing pending-sticker flow finish the award
                ClipHandoff.markStickerPending(code)
                showPending()
            }
        }
    }

    // MARK: - Results

    private func show(_ result: ScanResult) {
        scanResult = result
        let name = preview.venueName
        let earnsHere = preview.kind == "register" && preview.loyaltyLive == true
        let balance = result.venueBalance ?? 0
        let hello = isNewSignIn ? "You're in." : "Welcome back."
        nameLabel.text = name

        if preview.isStoreWindow {
            showWindowResult(result, balance: balance)
            return
        }
        if let award = result.awarded {
            hookLabel.attributedText = ClipTheme.hookText(hello, "+\(award.points) points.", size: 46)
            detailLabel.text = "You have \(balance) points at \(name)."
        } else if result.notAtStore == true {
            hookLabel.attributedText = ClipTheme.hookText("Almost.", "Scan it at the counter.", size: 46)
            detailLabel.text = "Visit points are for scans at \(name). Scan the code at the register on your next visit."
        } else if result.alreadyEarnedToday == true {
            hookLabel.attributedText = ClipTheme.hookText("Welcome back.", "See you next visit.", size: 46)
            detailLabel.text = "You've collected today's points here. You have \(balance) points at \(name)."
        } else if result.saved == true {
            // A points sticker where rewards aren't live: the scan saved the
            // store, so say so (it used to say "One step left", 2026-12-08)
            hookLabel.attributedText = ClipTheme.hookText("Saved.", "It's on your map.", size: 46)
            detailLabel.text = "Get the app to see \(name) on your map and find more places like it."
        } else if result.alreadySaved == true {
            hookLabel.attributedText = ClipTheme.hookText("Welcome back.", "Already on your map.", size: 46)
            detailLabel.text = "\(name) is saved in your FavCircles. Open the app to see it."
        } else {
            // A store whose rewards aren't live, not saved here: the app saves it
            hookLabel.attributedText = ClipTheme.hookText(hello, "One step left.", size: 46)
            detailLabel.text = "Get the FavCircles app to save \(name) to your map. It opens right on \(name)'s page."
        }

        if earnsHere {
            fillRewardsPanel(balance: balance, earnRate: result.earnRate ?? preview.earnRate, nextLine: result.nextRewardLine)
        }
        offerWallet(result)
        offerWaitlist(result)
        addReturningLines(result)
        reveal(celebrate: result.awarded != nil || result.saved == true)
    }

    /// For someone who has been here before (Wes, 2026-12-08): "Visit 12" and
    /// what the store is saying now, under the result. Both are the server's
    /// words; a first visit has neither count nor, usually, a need for more.
    private func addReturningLines(_ result: ScanResult) {
        guard result.notAtStore != true else { return }
        let lines = [result.visitLine, result.specialLine].compactMap { $0 }.filter { !$0.isEmpty }
        guard !lines.isEmpty else { return }
        detailLabel.text = ([detailLabel.text ?? ""] + lines).filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    /// The store's card in Apple Wallet wherever its rewards are live: the
    /// welcome's "You're connected", a window scan, and every points scan, so
    /// a customer who skipped it the first time gets it on the next visit
    /// (Wes, 2026-11-28: "it didn't offer me to get the apple card")
    private func offerWallet(_ result: ScanResult) {
        guard result.loyaltyLive == true, let venueId = result.venue?.venueId,
              PKAddPassesViewController.canAddPasses() else { return }
        walletVenueId = venueId
        // Already there (Wes, 2026-11-28: a returning customer should see
        // where their points are): open the card instead of adding it again
        walletHasCard = result.inWallet == true
        let title = walletHasCard ? "View in Apple Wallet" : "Add to Apple Wallet"
        walletButton.configuration?.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 18, weight: .semibold)]))
        walletButton.isHidden = false
    }

    /// The store takes a waitlist: join it right here, and the host's Notify pushes this phone
    private func offerWaitlist(_ result: ScanResult) {
        guard preview.waitlist?.enabled == true, let venueId = result.venue?.venueId else { return }
        waitlistVenueId = venueId
        waitStack.isHidden = false
        if waitlistObservers.isEmpty {
            // Back from the notification, or one arrived with the clip open
            for name in [UIApplication.didBecomeActiveNotification, Notification.Name.clipNotificationArrived] {
                waitlistObservers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    self?.refreshWaitlist()
                })
            }
        }
        refreshWaitlist()
    }

    /// Their spot as the store has it now: in line, or called. Someone
    /// already in line never sees "Join the line" again (Wes, 2026-12-01:
    /// tapping "Your table is ready" came back to the Join button).
    private func refreshWaitlist() {
        guard let venueId = waitlistVenueId else { return }
        Task { @MainActor in
            // A failed check changes nothing: what is on screen stays
            guard let found = try? await ClipAPIClient.shared.myWaitlistEntry(venueId: venueId, bearer: session.token) as ClipWaitlistEntry?? else { return }
            guard let entry = found else {
                // Not in line (seated, left, or never joined): the offer, unless a join is under way
                if joinLineButton.isEnabled, waitlistEntryShown {
                    waitlistEntryShown = false
                    waitlistWasCalled = false
                    waitlistPoll?.invalidate(); waitlistPoll = nil
                    waitLabel.text = ClipWaitlistCopy.prompt
                    waitLabel.isHidden = false
                    waitCard.isHidden = true
                    partyControl.isHidden = false
                    joinLineButton.isHidden = false
                }
                return
            }
            showWaitlistEntry(entry)
        }
    }

    private func showWaitlistEntry(_ entry: ClipWaitlistEntry) {
        waitlistEntryShown = true
        let called = ClipWaitlistCopy.isCalled(entry)
        waitCard.show(entry, canNotify: waitlistCanNotify)
        waitCard.isHidden = false
        waitLabel.isHidden = true
        partyControl.isHidden = true
        joinLineButton.isHidden = true
        // Just called, with the clip on screen: felt as well as read
        if called, !waitlistWasCalled { UINotificationFeedbackGenerator().notificationOccurred(.success) }
        waitlistWasCalled = called
        // Open and waiting: check every 15 s, so the screen says "ready"
        // even when no notification can reach this clip
        if waitlistPoll == nil {
            waitlistPoll = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.refreshWaitlist() }
            }
        }
    }

    @objc private func joinLineTapped() {
        guard let venueId = waitlistVenueId else { return }
        let party = partyControl.selectedSegmentIndex + 1
        joinLineButton.isEnabled = false
        Task { @MainActor in
            do {
                let entry = try await ClipAPIClient.shared.joinWaitlist(venueId: venueId, partySize: party, bearer: session.token)
                joinLineButton.isEnabled = true
                // They asked to be told: make sure this phone can be
                waitlistCanNotify = await ClipNotifications.shared.ensureCanNotify()
                showWaitlistEntry(entry)
            } catch {
                joinLineButton.isEnabled = true
                waitLabel.text = "Couldn't join the line just now — ask at the host stand."
            }
        }
    }

    /// A store's window code (Wes, 2026-11-01): the store is saved, said once,
    /// with its points and confetti; the app opens right on it
    private func showWindowResult(_ result: ScanResult, balance: Int) {
        let name = preview.venueName
        if let experience = preview.storeExperience, result.isOnTheirMap || result.savePending == true {
            showConnected(result, balance: balance, experience: experience)
            return
        }
        if let award = result.awarded {
            hookLabel.attributedText = ClipTheme.hookText("Saved.", "+\(award.points) points.", size: 46)
            detailLabel.text = "\(name) is on your map. Get the app to see it and earn more on every visit."
        } else if result.saved == true {
            hookLabel.attributedText = ClipTheme.hookText("Saved.", "It's on your map.", size: 46)
            detailLabel.text = "Get the app to see \(name) on your map and find more places like it."
        } else if result.alreadySaved == true {
            hookLabel.attributedText = ClipTheme.hookText("Welcome back.", "Already on your map.", size: 46)
            detailLabel.text = "\(name) is saved in your FavCircles. Open the app to see it."
        } else {
            // The save waits for the app (savePending)
            hookLabel.attributedText = ClipTheme.hookText("You're in.", "Almost saved.", size: 46)
            detailLabel.text = "Open the FavCircles app and \(name) goes on your map."
        }
        nameLabel.text = name
        // The flyer's coupon (2026-11-14): claimed, it leads the panel
        if let claimed = result.coupon, let coupon = claimed.coupon, claimed.status == "claimed" || claimed.status == "already" {
            hookLabel.attributedText = ClipTheme.hookText("Coupon saved.", coupon.title, size: 40)
            var line = "It's in \(name)'s rewards and on its Wallet card. Scan the register code when you're there and show the ticket."
            if let code = coupon.onlineCode { line += " Ordering online? Use code \(code)." }
            detailLabel.text = line
        }
        if result.loyaltyLive == true, result.isOnTheirMap {
            fillRewardsPanel(balance: balance, earnRate: result.earnRate ?? preview.earnRate, nextLine: result.nextRewardLine)
        }
        offerWallet(result)
        // On their map with their own save: a quick FavCircles rating
        // (Wes, 2026-11-09; the app asks the same way after a reward)
        if result.isOnTheirMap, let placeId = result.savedPlace?.placeId {
            ratePlaceId = placeId
            rateLabel.text = "Rate \(name) 0–10"
            rateStack.isHidden = false
        }
        offerWaitlist(result)
        addReturningLines(result)
        // Confetti for the save itself, not for a repeat scan
        reveal(celebrate: result.awarded != nil || result.saved == true)
    }

    /// Welcome → sign-in → here (2026-11-26): "You're connected to <store>.",
    /// the store followed with its bell on, points and Wallet where its
    /// rewards are live (and the owner shows them)
    private func showConnected(_ result: ScanResult, balance: Int, experience: ClipExperience) {
        let done = experience.done
        if result.wasOnTheirMap {
            // A second visit: not the first-time "You're connected" again (2026-12-08)
            hookLabel.attributedText = ClipTheme.hookText("Welcome back.", "Already on your map.", size: 42)
        } else if result.isOnTheirMap {
            hookLabel.attributedText = ClipTheme.hookText(done.hook.first ?? "You're connected", done.hook.dropFirst().joined(separator: " "), size: 42)
        } else {
            hookLabel.attributedText = ClipTheme.hookText("You're in.", "Almost connected.", size: 42)
        }
        nameLabel.isHidden = true
        var lines = [result.wasOnTheirMap ? "\(experience.shortName) is saved in your FavCircles."
                     : result.isOnTheirMap ? done.line
                     : "Open the FavCircles app and \(experience.shortName) goes on your map, with its alerts on."]
        if done.showRewards, let award = result.awarded {
            lines.insert("+\(award.points) points.", at: 0)
        }
        detailLabel.text = lines.joined(separator: " ")
        if done.showRewards, result.loyaltyLive == true, result.isOnTheirMap {
            fillRewardsPanel(balance: balance, earnRate: result.earnRate ?? preview.earnRate, nextLine: result.nextRewardLine)
        }
        if done.showWallet { offerWallet(result) }
        offerWaitlist(result)
        // Only on the visit that saved it: a return visit must not turn a
        // bell back on that they turned off
        if result.isOnTheirMap, !result.wasOnTheirMap, let placeId = result.venue?.globalPlaceId {
            connect(globalPlaceId: placeId)
        }
        addReturningLines(result)
        reveal(celebrate: result.awarded != nil || result.saved == true)
    }

    /// Follow the store and turn its bell on: alerts from this store, which
    /// the full app turns into notifications once they allow them
    private func connect(globalPlaceId: String) {
        let token = session.token
        let newAccount = isNewAccount
        Task {
            do {
                // Already following answers fine too; the bell is what matters
                try? await ClipAPIClient.shared.followPlace(globalPlaceId: globalPlaceId, bearer: token)
                try await ClipAPIClient.shared.turnOnPlaceAlerts(globalPlaceId: globalPlaceId, bearer: token)
                if newAccount { try await ClipAPIClient.shared.setStoresOnlyNotifications(bearer: token) }
            } catch {
                // The app's Follow and bell still work; never block the screen on it
                print("⚠️ Clip couldn't connect the store: \(error.localizedDescription)")
            }
        }
    }

    @objc private func walletTapped() {
        guard let venueId = walletVenueId else { return }
        walletButton.configuration?.showsActivityIndicator = true
        Task { @MainActor in
            defer { walletButton.configuration?.showsActivityIndicator = false }
            do {
                let data = try await ClipAPIClient.shared.walletPass(venueId: venueId, bearer: session.token)
                let pass = try PKPass(data: data)
                // In Wallet already: open that card where it is (Wallet
                // shows the up-to-date points); the add sheet if that fails
                if walletHasCard, let url = pass.passURL, await UIApplication.shared.open(url) { return }
                if let sheet = PKAddPassesViewController(pass: pass) {
                    present(sheet, animated: true)
                }
            } catch {
                walletButton.isHidden = true
            }
        }
    }

    /// How to keep earning, and what the points buy here
    private func fillRewardsPanel(balance: Int, earnRate: Int?, nextLine: String?) {
        panelState = (balance, earnRate, nextLine)
        panelStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if let ticket = openTicket, ticket.isOpen {
            let resume = ClipTheme.primaryButton("Show your ticket: \(ticket.offerTitle)")
            resume.addAction(UIAction { [weak self] _ in self?.presentTicket(ticket) }, for: .touchUpInside)
            panelStack.addArrangedSubview(resume)
            panelStack.setCustomSpacing(16, after: resume)
        }
        let heading = ClipTheme.label(.systemFont(ofSize: 13, weight: .bold), color: ClipTheme.gold)
        heading.text = "KEEP EARNING"
        panelStack.addArrangedSubview(heading)
        if let earnRate {
            let how = ClipTheme.label(.systemFont(ofSize: 16, weight: .medium))
            how.text = "Every visit earns \(earnRate) points. Scan the code at the register."
            panelStack.addArrangedSubview(how)
        }
        let offers = (preview.offers ?? []).sorted { $0.pointsCost < $1.pointsCost }.prefix(4)
        if !offers.isEmpty {
            let rewards = ClipTheme.label(.systemFont(ofSize: 13, weight: .bold), color: ClipTheme.gold)
            rewards.text = "REWARDS HERE"
            panelStack.setCustomSpacing(16, after: panelStack.arrangedSubviews.last!)
            panelStack.addArrangedSubview(rewards)
            for offer in offers {
                panelStack.addArrangedSubview(rewardRow(offer, balance: balance))
            }
        }
        if let nextLine {
            let next = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.8))
            next.text = nextLine
            panelStack.addArrangedSubview(next)
        }
        panel.isHidden = false
        checkOpenTicket()
    }

    // MARK: - Redeem a reward (2026-11-28: no app needed)

    private var rewardsVenueId: String? { scanResult?.venue?.venueId }

    /// Once per screen: a ticket they opened and closed shows again here
    private func checkOpenTicket() {
        guard !checkedTickets, let venueId = rewardsVenueId else { return }
        checkedTickets = true
        Task { @MainActor in
            guard let tickets = try? await ClipAPIClient.shared.openTickets(bearer: session.token),
                  let ticket = tickets.first(where: { $0.venueId == venueId && $0.isOpen && $0.couponId == nil }),
                  let state = panelState else { return }
            openTicket = ticket
            fillRewardsPanel(balance: state.balance, earnRate: state.earnRate, nextLine: state.nextLine)
        }
    }

    private func confirmRedeem(_ offer: ClipOffer) {
        let name = preview.venueName
        ClipPrompt.ask(on: self, symbol: "gift.fill", title: "Redeem \(offer.title)?",
                       message: "This uses \(offer.pointsCost) of your points at \(name) and opens a 15-minute ticket to show at the counter. If it isn't used in time, your points come back.",
                       primary: .init("Redeem") { [weak self] in self?.redeemOffer(offer) },
                       secondary: .init("Cancel"))
    }

    private func redeemOffer(_ offer: ClipOffer) {
        guard let venueId = rewardsVenueId, let offerId = offer.offerId else { return }
        Task { @MainActor in
            do {
                let redeemed = try await ClipAPIClient.shared.redeemOffer(venueId: venueId, offerId: offerId, bearer: session.token)
                openTicket = redeemed.voucher
                if let state = panelState {
                    fillRewardsPanel(balance: redeemed.venueBalance ?? max(0, state.balance - offer.pointsCost),
                                     earnRate: state.earnRate, nextLine: nil)
                }
                presentTicket(redeemed.voucher)
            } catch ClipAPIError.coded("share_required", _) {
                askToShare(then: offer, venueId: venueId)
            } catch ClipAPIError.unauthorized {
                ClipSession.clear()
                navigationController?.setViewControllers([ClipOfferViewController(invocation: invocation)], animated: true)
            } catch {
                showAlert("Couldn't redeem it", error.localizedDescription)
            }
        }
    }

    /// Once per store: rewards are claimed by name (Wes, 2026-11-02), same
    /// words as the app's ShareWithStoreViewController
    private func askToShare(then offer: ClipOffer, venueId: String) {
        let name = preview.venueName
        // Only what the account already has: a clip account has no photo, and
        // nobody is asked to add one (Wes, 2026-11-28)
        let hasName = !(session.displayName ?? "").trimmingCharacters(in: .whitespaces).isEmpty
        let what = hasName ? "name and email" : "email"
        // Only for someone who joined before the welcome said it (or in the
        // app): joining from the clip's welcome is the consent now
        ClipPrompt.ask(on: self, symbol: "person.crop.circle.badge.checkmark", title: "Claim rewards by name",
                       message: "Rewards at \(name) are claimed by name, so the counter knows whose reward it is. You only do this once here.\n\nI agree to share my FavCircles \(what) with \(name).",
                       primary: .init("Agree and claim") { [weak self] in
                           guard let self else { return }
                           Task { @MainActor in
                               do {
                                   try await ClipAPIClient.shared.shareWithStore(venueId: venueId, bearer: self.session.token)
                                   self.redeemOffer(offer)
                               } catch {
                                   self.showAlert("Couldn't share with \(name)", error.localizedDescription)
                               }
                           }
                       })
    }

    private func presentTicket(_ ticket: ClipVoucher) {
        let screen = ClipRewardTicketViewController(voucher: ticket, session: session)
        screen.onClose = { [weak self] ended in
            guard let self else { return }
            // Given or run out: the panel goes back to the rewards
            openTicket = ended.isOpen ? ended : nil
            if let state = panelState {
                // Ran out unused: the server gave the points back
                let refunded = !ended.isOpen && ended.status != "given" && ended.couponId == nil ? ended.pointsCost : 0
                fillRewardsPanel(balance: state.balance + refunded, earnRate: state.earnRate, nextLine: state.nextLine)
            }
            // The ticket hid the App Store banner; bring it back
            overlayPresented = false
            presentInstallOverlay(afterDelay: 0.6)
        }
        present(screen, animated: true)
    }

    private func showAlert(_ title: String, _ message: String) {
        ClipPrompt.problem(on: self, title: title, message: message)
    }

    /// "Free croissant · 100 points" with a bar showing how close they are
    private func rewardRow(_ offer: ClipOffer, balance: Int) -> UIView {
        let title = ClipTheme.label(.systemFont(ofSize: 16, weight: .semibold), lines: 1)
        title.text = offer.title
        let cost = ClipTheme.label(.systemFont(ofSize: 15, weight: .medium), color: UIColor.white.withAlphaComponent(0.8), lines: 1)
        let ready = balance >= offer.pointsCost
        cost.text = ready ? "Ready ✓" : "\(offer.pointsCost) pts"
        cost.textColor = ready ? ClipTheme.gold : UIColor.white.withAlphaComponent(0.8)
        cost.setContentHuggingPriority(.required, for: .horizontal)
        var parts: [UIView] = [title, cost]
        // Enough points: redeem it right here, no app needed (2026-11-28)
        if ready, offer.offerId != nil, rewardsVenueId != nil, openTicket?.isOpen != true {
            var config = UIButton.Configuration.filled()
            config.title = "Redeem"
            config.baseBackgroundColor = ClipTheme.gold
            config.baseForegroundColor = ClipTheme.ink
            config.cornerStyle = .capsule
            config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)
            let redeem = UIButton(configuration: config)
            redeem.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
            redeem.setContentHuggingPriority(.required, for: .horizontal)
            redeem.accessibilityLabel = "Redeem \(offer.title)"
            redeem.addAction(UIAction { [weak self] _ in self?.confirmRedeem(offer) }, for: .touchUpInside)
            cost.isHidden = true
            parts.append(redeem)
        }
        let line = UIStackView(arrangedSubviews: parts)
        line.spacing = 8
        line.alignment = .center

        let bar = UIProgressView(progressViewStyle: .bar)
        bar.progressTintColor = ClipTheme.gold
        bar.trackTintColor = UIColor.white.withAlphaComponent(0.18)
        bar.progress = Float(min(1, Double(balance) / Double(max(offer.pointsCost, 1))))
        bar.layer.cornerRadius = 2
        bar.clipsToBounds = true
        bar.heightAnchor.constraint(equalToConstant: 4).isActive = true

        let row = UIStackView(arrangedSubviews: [line, bar])
        row.axis = .vertical
        row.spacing = 6
        return row
    }

    private func showGenericWelcome() {
        hookLabel.attributedText = ClipTheme.hookText(isNewSignIn ? "You're in." : "Welcome back.", "+\(preview.favCoinBonus) FavCoins.", size: 46)
        nameLabel.isHidden = true
        detailLabel.text = "Get the FavCircles app to claim them, then add your first place for 25 more."
        reveal(celebrate: isNewSignIn)
    }

    private func showPending() {
        hookLabel.attributedText = ClipTheme.hookText("You're in.", "Almost done.", size: 46)
        nameLabel.text = preview.venueName
        detailLabel.text = preview.signupBonusPoints > 0
            ? "Your \(preview.signupBonusPoints) points at \(preview.venueName) are on the way. Open the FavCircles app to collect them."
            : "Open the FavCircles app to keep \(preview.venueName) on your map."
        reveal(celebrate: false)
    }

    private func reveal(celebrate: Bool) {
        spinner.stopAnimating()
        stack.isHidden = false
        ClipTheme.animateIn([brandHeader, hookLabel, nameLabel, detailLabel, panel, walletButton, getAppButton, signOutButton])
        if celebrate {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            rainConfetti()
        }
        #if DEBUG
        ClipAutopilot.shared?.ready(self)
        #endif
        // A new account goes on to the steps; Apple's banner waits for the last one
        guard !isNewAccount else { return }
        presentInstallOverlay(afterDelay: celebrate ? 2.2 : 1.4)
    }

    /// The steps after the save (2026-11-24): where they live, a few first
    /// favorites, people to follow, then the app
    private func startSteps() {
        let flow = ClipOnboardingFlow(session: session, code: code, preview: preview, result: scanResult)
        navigationController?.pushViewController(flow.screen(after: nil), animated: true)
    }

    @objc private func skipToAppTapped() {
        openAppStore()
    }

    private func openAppStore() {
        if let url = URL(string: "https://apps.apple.com/us/app/favcircles/id6746807095") {
            UIApplication.shared.open(url)
        }
    }

    // MARK: - Actions

    /// Straight to the App Store page. The banner (SKOverlay) can't be shown
    /// twice, and shows nothing for a clip that didn't come from the App
    /// Store, so the button never relies on it (Wes, 2026-10-31).
    @objc private func rateTapped(_ sender: UIButton) {
        guard let placeId = ratePlaceId else { return }
        let rating = sender.tag
        rateStack.isUserInteractionEnabled = false
        (rateStack.arrangedSubviews.last as? UIStackView)?.arrangedSubviews.forEach {
            $0.alpha = $0.tag == rating ? 1 : 0.4
            ($0 as? UIButton)?.backgroundColor = $0.tag == rating ? ClipTheme.gold.withAlphaComponent(0.9) : .clear
        }
        Task { @MainActor in
            do {
                try await ClipAPIClient.shared.ratePlace(placeId: placeId, rating: rating, bearer: session.token)
                rateLabel.text = "Thanks! \(rating)/10 is saved with the place on your map."
            } catch {
                rateLabel.text = "Couldn't save the rating — you can rate it in the app."
                rateStack.isUserInteractionEnabled = true
            }
        }
    }

    @objc private func getAppTapped() {
        if isNewAccount { startSteps(); return }
        openAppStore()
    }

    @objc private func signOutTapped() {
        ClipSession.clear()
        navigationController?.setViewControllers([ClipOfferViewController(invocation: invocation)], animated: true)
    }

    // MARK: - Celebration

    private func rainConfetti() {
        let emitter = CAEmitterLayer()
        emitter.emitterPosition = CGPoint(x: view.bounds.midX, y: -20)
        emitter.emitterShape = .line
        emitter.emitterSize = CGSize(width: view.bounds.width, height: 1)

        let colors: [UIColor] = [ClipTheme.gold, .white, ClipTheme.pinRed, ClipTheme.pinGreen, ClipTheme.pinGold]
        emitter.emitterCells = colors.map { color in
            let cell = CAEmitterCell()
            cell.contents = Self.confettiImage(color: color).cgImage
            cell.birthRate = 7
            cell.lifetime = 6
            cell.velocity = 190
            cell.velocityRange = 80
            cell.emissionLongitude = .pi
            cell.emissionRange = .pi / 5
            cell.spin = 3.2
            cell.spinRange = 4
            cell.scale = 0.7
            cell.scaleRange = 0.35
            cell.yAcceleration = 90
            return cell
        }
        view.layer.addSublayer(emitter)

        // Burst, then let the last pieces fall and clean up
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { emitter.birthRate = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { emitter.removeFromSuperlayer() }
    }

    private static func confettiImage(color: UIColor) -> UIImage {
        let size = CGSize(width: 10, height: 14)
        return UIGraphicsImageRenderer(size: size).image { context in
            color.setFill()
            context.cgContext.fill(CGRect(origin: .zero, size: size))
        }
    }

    private func presentInstallOverlay(afterDelay delay: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self = self, !self.overlayPresented,
                  let scene = self.view.window?.windowScene else { return }
            self.overlayPresented = true
            let config = SKOverlay.AppClipConfiguration(position: .bottom)
            let overlay = SKOverlay(configuration: config)
            overlay.delegate = self
            overlay.present(in: scene)
        }
    }

    // MARK: - SKOverlayDelegate

    // Apple's banner slides up over the bottom of the screen: lift the
    // content above it so the button and Sign out stay tappable (Wes,
    // 2026-10-31: the banner covered them)
    nonisolated func storeOverlayWillStartPresentation(_ overlay: SKOverlay, transitionContext: SKOverlay.TransitionContext) {
        let end = transitionContext.endFrame
        Task { @MainActor in self.liftContent(above: end) }
    }

    nonisolated func storeOverlayWillStartDismissal(_ overlay: SKOverlay, transitionContext: SKOverlay.TransitionContext) {
        Task { @MainActor in self.liftContent(above: nil) }
    }

    private func liftContent(above overlayFrame: CGRect?) {
        var lift: CGFloat = 0
        if let overlayFrame, let window = view.window {
            let inView = view.convert(overlayFrame, from: window)
            lift = max(0, view.bounds.maxY - view.safeAreaInsets.bottom - inView.minY)
        }
        stackBottom?.constant = -8 - lift
        UIView.animate(withDuration: 0.3) { self.view.layoutIfNeeded() }
    }
}

#if DEBUG
extension ClipSuccessViewController {
    /// The autopilot's tap on "Keep going"
    func autopilotKeepGoing() {
        // So a simulator run's test account can be deleted afterwards (DELETE /users/me)
        print("📎 autopilot session user=\(session.userId) token=\(session.token)")
        if ProcessInfo.processInfo.environment["CLIP_AUTOPILOT_REDEEM"] == "1" { autopilotRedeem(); return }
        guard isNewAccount else { return }
        getAppTapped()
    }

    /// CLIP_AUTOPILOT_REDEEM=1: Redeem → confirm → share by name → ticket → Given,
    /// pausing on each so a run can screenshot it
    private func autopilotRedeem() {
        guard let offer = (preview.offers ?? []).first(where: { $0.offerId != nil }) else { return }
        let pause = 4.0
        confirmRedeem(offer)
        DispatchQueue.main.asyncAfter(deadline: .now() + pause) { [weak self] in
            guard let self else { return }
            self.presentedViewController?.dismiss(animated: true) {
                self.redeemOffer(offer)   // the store asks to share once
                DispatchQueue.main.asyncAfter(deadline: .now() + pause) {
                    // Straight to the ticket when they joined on the welcome
                    guard self.presentedViewController is ClipPrompt else { return }
                    self.presentedViewController?.dismiss(animated: true) {
                        Task { @MainActor in
                            guard let venueId = self.rewardsVenueId else { return }
                            try? await ClipAPIClient.shared.shareWithStore(venueId: venueId, bearer: self.session.token)
                            self.redeemOffer(offer)
                        }
                    }
                }
            }
        }
    }
}
#endif
