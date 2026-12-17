import UIKit
import StoreKit
import SafariServices
import AuthenticationServices

// A store owner's setup code (QR or NFC) opened without the app (Wes,
// 2026-12-12: "introduces them to FavCircles and all the great features they
// get when they join the business program ... speaks to that unique store
// owner, entices them to sign up in the app clip, and then download the
// app"). Their store's photo and a line to them by name, what FavCircles does
// for their store, their website (a sheet, so nothing is lost), then sign in
// and "<store> is my store". The code is redeemed here; the app opens on a
// personal welcome and the owner tour (its StoreOwnerTour).
final class ClipStoreOwnerViewController: UIViewController, UITextFieldDelegate, SKOverlayDelegate {

    private let code: String
    private let action: ClipScanAction
    private let intro: ClipScanAction.OwnerIntro
    private let appleSignIn = ClipAppleSignIn()

    private let backdrop = ClipBackdropView()
    private let scrim = CAGradientLayer()
    private let brandMark = ClipTheme.brandMarkView(side: 40)
    private lazy var brandHeader = ClipTheme.brandHeader(mark: brandMark)
    private let scroll = UIScrollView()
    private let contentStack = UIStackView()
    private let hookLabel = ClipTheme.label(ClipTheme.serif(40))
    private let welcomeLabel = ClipTheme.label(.systemFont(ofSize: 18, weight: .medium), color: UIColor.white.withAlphaComponent(0.92))
    private let fromLabel = ClipTheme.label(.italicSystemFont(ofSize: 16), color: ClipTheme.gold)
    private let benefitsStack = UIStackView()
    private let websiteButton = ClipTheme.glassButton("See your website")
    private let signInTitle = ClipTheme.label(.systemFont(ofSize: 15, weight: .semibold), color: UIColor.white.withAlphaComponent(0.75))
    private let appleButton = ASAuthorizationAppleIDButton(type: .continue, style: .white)
    private let emailField = ClipTheme.field(placeholder: "Your email", contentType: .emailAddress)
    private let emailButton = ClipTheme.glassButton("Continue with email")
    private lazy var primaryButton = ClipTheme.primaryButton(intro.claimButton ?? "This is my store")
    private let errorLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .medium), color: UIColor(red: 1, green: 0.62, blue: 0.58, alpha: 1))
    private let statusLabel = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.7))
    private var working = false
    private var isNewAccount = false
    /// Kept alive while its steps run (each step holds it too)
    private var ownerFlow: ClipOnboardingFlow?

    init(code: String, action: ClipScanAction, intro: ClipScanAction.OwnerIntro) {
        self.code = code
        self.action = action
        self.intro = intro
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ClipTheme.ink
        navigationController?.setNavigationBarHidden(true, animated: false)
        setupUI()
        show()
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        Task { _ = await backdrop.loadPhoto(from: intro.coverPhotoUrl.flatMap(URL.init(string:))) }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scrim.frame = view.bounds
    }

    // MARK: - Layout

    private func setupUI() {
        view.addSubview(backdrop)
        // The words sit on the photo: darker as the list goes down
        scrim.colors = [UIColor.black.withAlphaComponent(0.15).cgColor, UIColor.black.withAlphaComponent(0.55).cgColor,
                        ClipTheme.ink.withAlphaComponent(0.92).cgColor]
        scrim.locations = [0, 0.35, 0.7]
        view.layer.addSublayer(scrim)
        view.addSubview(brandHeader)

        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.showsVerticalScrollIndicator = false
        view.addSubview(scroll)

        contentStack.axis = .vertical
        contentStack.spacing = 10
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(contentStack)

        hookLabel.adjustsFontSizeToFitWidth = true
        hookLabel.minimumScaleFactor = 0.6
        [hookLabel, welcomeLabel, fromLabel, statusLabel, signInTitle].forEach(ClipTheme.lift)
        statusLabel.textAlignment = .center
        signInTitle.textAlignment = .center

        benefitsStack.axis = .vertical
        benefitsStack.spacing = 10

        websiteButton.addTarget(self, action: #selector(websiteTapped), for: .touchUpInside)
        appleButton.addTarget(self, action: #selector(appleTapped), for: .touchUpInside)
        appleButton.translatesAutoresizingMaskIntoConstraints = false
        appleButton.heightAnchor.constraint(equalToConstant: 54).isActive = true
        appleButton.cornerRadius = 14
        emailButton.addTarget(self, action: #selector(emailTapped), for: .touchUpInside)
        primaryButton.addTarget(self, action: #selector(primaryTapped), for: .touchUpInside)
        emailField.keyboardType = .emailAddress
        emailField.autocapitalizationType = .none
        emailField.autocorrectionType = .no
        emailField.returnKeyType = .go
        emailField.delegate = self
        errorLabel.isHidden = true

        let spacer = UIView()
        spacer.translatesAutoresizingMaskIntoConstraints = false
        spacer.heightAnchor.constraint(equalToConstant: 150).isActive = true

        [spacer, hookLabel, welcomeLabel, fromLabel, benefitsStack, websiteButton, signInTitle,
         primaryButton, appleButton, emailField, emailButton, errorLabel, statusLabel].forEach { contentStack.addArrangedSubview($0) }
        contentStack.setCustomSpacing(14, after: hookLabel)
        contentStack.setCustomSpacing(8, after: welcomeLabel)
        contentStack.setCustomSpacing(22, after: fromLabel)
        contentStack.setCustomSpacing(16, after: benefitsStack)
        contentStack.setCustomSpacing(26, after: websiteButton)
        contentStack.setCustomSpacing(16, after: appleButton)
        contentStack.setCustomSpacing(8, after: emailField)

        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            brandHeader.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            brandHeader.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            brandHeader.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            scroll.topAnchor.constraint(equalTo: brandHeader.bottomAnchor, constant: 8),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            contentStack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            contentStack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -28),
            contentStack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 26),
            contentStack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -26)
        ])
    }

    /// One benefit: a gold symbol, the promise, one line under it
    private func benefitRow(_ benefit: ClipScanAction.OwnerIntro.Benefit) -> UIView {
        let card = UIView()
        card.backgroundColor = UIColor.white.withAlphaComponent(0.1)
        card.layer.cornerRadius = 16
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor.white.withAlphaComponent(0.14).cgColor

        let icon = UIImageView(image: UIImage(systemName: benefit.symbol ?? "star.fill",
                                              withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)))
        icon.tintColor = ClipTheme.gold
        icon.contentMode = .center
        icon.translatesAutoresizingMaskIntoConstraints = false

        let title = ClipTheme.label(.systemFont(ofSize: 16, weight: .bold))
        title.text = benefit.title
        let detail = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.82))
        detail.text = benefit.detail
        let words = UIStackView(arrangedSubviews: [title, detail])
        words.axis = .vertical
        words.spacing = 3
        words.translatesAutoresizingMaskIntoConstraints = false

        card.addSubview(icon)
        card.addSubview(words)
        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            icon.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            icon.widthAnchor.constraint(equalToConstant: 26),
            words.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 12),
            words.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            words.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            words.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
        ])
        return card
    }

    private func show() {
        let hook = intro.hook
        hookLabel.attributedText = ClipTheme.hookText(hook.first ?? intro.storeName, hook.dropFirst().joined(separator: " "), size: 40)
        welcomeLabel.text = intro.welcomeLine
        fromLabel.text = intro.fromLine
        fromLabel.isHidden = intro.fromLine == nil
        intro.benefits.forEach { benefitsStack.addArrangedSubview(benefitRow($0)) }
        websiteButton.isHidden = intro.websiteUrl == nil

        if action.store?.redeemed == true && action.store?.redeemedByViewer != true {
            // Someone else already used this store's code
            showMessage(hook: ("Already", "set up."),
                        subtitle: "Someone has already used this code for \(intro.storeName). If that wasn't you, write to wesley@favcircles.com.")
            return
        }
        if action.expired == true && action.store?.redeemedByViewer != true {
            showMessage(hook: ("This code", "has expired."), subtitle: "Ask FavCircles for a new one: wesley@favcircles.com.")
            return
        }
        let signedIn = ClipSession.current != nil
        signInTitle.text = signedIn ? nil
            : (intro.findStore == true ? "Free, no password. Then find your store." : "Make \(intro.storeName) yours. Free, no password.")
        signInTitle.isHidden = signedIn
        primaryButton.isHidden = !signedIn
        appleButton.isHidden = signedIn
        emailField.isHidden = signedIn
        emailButton.isHidden = signedIn
        statusLabel.text = intro.afterLine
        ClipTheme.animateIn([brandHeader, hookLabel, welcomeLabel, fromLabel, benefitsStack, websiteButton, signInTitle,
                             primaryButton, appleButton, emailField, emailButton, statusLabel])
        #if DEBUG
        ClipAutopilot.shared?.ready(self)
        // Simulator preview of the last screen without claiming anything
        if ProcessInfo.processInfo.environment["CLIP_OWNER_READY_PREVIEW"] == "1" {
            let ready = ClipStoreOwnerReadyViewController(intro: intro, websiteUrl: intro.websiteUrl,
                                                          coverURL: intro.coverPhotoUrl.flatMap(URL.init(string:)),
                                                          goals: ["Know my top customers", "Regulars & word of mouth"])
            navigationController?.setViewControllers([ready], animated: false)
        }
        #endif
    }

    #if DEBUG
    /// ClipAutopilot: the email path, as a person would type it
    func autopilotSignIn(email: String) {
        if ClipSession.current != nil { return primaryTapped() }
        emailField.text = email
        emailTapped()
    }
    #endif

    /// One message and the App Store (a used or expired code)
    private func showMessage(hook: (String, String), subtitle: String) {
        hookLabel.attributedText = ClipTheme.hookText(hook.0, hook.1, size: 40)
        welcomeLabel.text = subtitle
        [fromLabel, benefitsStack, websiteButton, signInTitle, appleButton, emailField, emailButton, statusLabel].forEach { $0.isHidden = true }
        primaryButton.isHidden = false
        primaryButton.setTitle("Get FavCircles", for: .normal)
        primaryButton.removeTarget(self, action: #selector(primaryTapped), for: .touchUpInside)
        primaryButton.addTarget(self, action: #selector(getAppTapped), for: .touchUpInside)
        ClipTheme.animateIn([brandHeader, hookLabel, welcomeLabel, primaryButton])
    }

    // MARK: - The website, without losing their place

    @objc private func websiteTapped() {
        guard let url = intro.websiteUrl.flatMap(URL.init(string:)) else { return }
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = ClipTheme.gold
        safari.preferredBarTintColor = ClipTheme.ink
        present(safari, animated: true)
    }

    // MARK: - Signing in

    @objc private func appleTapped() {
        setButtons(enabled: false)
        appleSignIn.signIn(from: view.window) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let credential):
                Task { @MainActor in
                    do {
                        let response = try await ClipAPIClient.shared.loginWithApple(idToken: credential.idToken, name: credential.displayName,
                                                                                    email: credential.email, stickerCode: nil)
                        self.signedIn(response, provider: "apple")
                    } catch {
                        self.setButtons(enabled: true)
                        self.showInlineError(error.localizedDescription)
                    }
                }
            case .failure(let error):
                self.setButtons(enabled: true)
                if (error as? ASAuthorizationError)?.code == .canceled { return }
                self.showInlineError(error.localizedDescription)
            }
        }
    }

    @objc private func emailTapped() {
        let typed = (emailField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard typed.range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", options: .regularExpression) != nil else {
            showInlineError(typed.isEmpty ? "Type your email to continue." : "Please enter a valid email address.")
            emailField.becomeFirstResponder()
            return
        }
        errorLabel.isHidden = true
        setButtons(enabled: false)
        emailButton.configuration?.showsActivityIndicator = true
        Task { @MainActor in
            defer {
                self.setButtons(enabled: true)
                self.emailButton.configuration?.showsActivityIndicator = false
            }
            do {
                let response = try await ClipAPIClient.shared.emailInstant(email: typed, stickerCode: nil)
                view.endEditing(true)
                signedIn(response, provider: "email")
            } catch ClipAPIError.coded("VERIFY_REQUIRED", _) {
                // They already have an account: the code is on its way
                view.endEditing(true)
                let hook = ClipTheme.hookText("Welcome back.", "Make \(intro.storeName) yours.", size: 40)
                let codeStep = ClipSignupViewController(hook: hook, knownEmail: typed) { [weak owner = self] response in
                    owner?.navigationController?.popToRootViewController(animated: true)
                    owner?.signedIn(response, provider: "email")
                }
                navigationController?.pushViewController(codeStep, animated: true)
            } catch {
                showInlineError(error.localizedDescription)
            }
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        emailTapped()
        return true
    }

    private func signedIn(_ response: ClipAuthResponse, provider: String) {
        let session = ClipSession(response: response, provider: provider)
        session.save()
        isNewAccount = response.isNewAccount
        ClipHandoff.storeAuthHandoff(session: session, isNewSignIn: response.isNewAccount)
        #if DEBUG
        if ClipAutopilot.shared != nil { print("📎 autopilot session user=\(session.userId) token=\(session.token)") }
        #endif
        redeem(session: session)
    }

    // MARK: - Making it theirs

    @objc private func primaryTapped() {
        guard let session = ClipSession.current else { return }
        if ClipHandoff.read() == nil { ClipHandoff.storeAuthHandoff(session: session) }
        redeem(session: session)
    }

    private func redeem(session: ClipSession) {
        // The coaster: no store yet, so find it and claim it (2026-12-16)
        if intro.findStore == true {
            navigationController?.pushViewController(ClipFindStoreViewController(session: session), animated: true)
            return
        }
        guard !working else { return }
        working = true
        setButtons(enabled: false)
        signInTitle.isHidden = true
        appleButton.isHidden = true
        emailField.isHidden = true
        emailButton.isHidden = true
        primaryButton.isHidden = false
        primaryButton.configuration?.showsActivityIndicator = true
        statusLabel.text = "Setting up \(intro.storeName)…"
        Task { @MainActor in
            defer { self.working = false }
            do {
                let result = try await ClipAPIClient.shared.redeemStoreSetup(code: code, contactName: session.displayName, bearer: session.token)
                if result.pending == true {
                    // Made for the owner's own email/phone: someone else asks first
                    primaryButton.configuration?.showsActivityIndicator = false
                    setButtons(enabled: true)
                    showMessage(hook: ("Thanks.", "We'll check with you."),
                                subtitle: "This code was made for the owner of \(intro.storeName). We've sent your request to FavCircles, and you'll hear back within a day. Get FavCircles to see your store once it's yours.")
                    return
                }
                guard let venueId = result.venueId else { throw ClipAPIError.coded("no_venue", "Your store is almost ready. Open the app to finish.") }
                ClipHandoff.markStoreOwner(ClipHandoff.StoreOwner(code: code, venueId: venueId,
                                                                  storeName: result.storeName ?? intro.storeName,
                                                                  ownerFirstName: intro.ownerFirstName ?? session.displayName?.split(separator: " ").first.map(String.init),
                                                                  websiteUrl: result.websiteUrl ?? intro.websiteUrl))
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                // Their store's zip, favorites near it, what matters most, then the app (2026-12-12)
                let flow = ClipOnboardingFlow(session: session,
                                              owner: .init(venueId: venueId, intro: intro, websiteUrl: result.websiteUrl ?? intro.websiteUrl),
                                              code: code, isNewAccount: isNewAccount)
                ownerFlow = flow
                navigationController?.setViewControllers([flow.ownerFirstScreen()], animated: true)
            } catch {
                // The app runs the code again on its first launch (it asks, then redeems)
                if ClipHandoff.read() != nil { ClipHandoff.markScanPending(code) }
                primaryButton.configuration?.showsActivityIndicator = false
                setButtons(enabled: true)
                statusLabel.text = nil
                showInlineError(error.localizedDescription)
            }
        }
    }

    // MARK: - Helpers

    @objc private func getAppTapped() {
        if let url = URL(string: "https://apps.apple.com/us/app/favcircles/id6746807095") {
            UIApplication.shared.open(url)
        }
    }

    private func showInlineError(_ message: String) {
        errorLabel.text = message
        errorLabel.isHidden = false
        UINotificationFeedbackGenerator().notificationOccurred(.error)
    }

    private func setButtons(enabled: Bool) {
        [appleButton, emailButton, primaryButton].forEach {
            $0.isEnabled = enabled
            $0.alpha = enabled ? 1 : 0.5
        }
    }

    @objc private func keyboardChanged(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let overlap = max(0, view.bounds.maxY - view.convert(frame, from: nil).minY)
        scroll.contentInset.bottom = overlap
        scroll.verticalScrollIndicatorInsets.bottom = overlap
        if overlap > 0, emailField.isFirstResponder {
            let rect = emailButton.convert(emailButton.bounds, to: scroll).insetBy(dx: 0, dy: -16)
            scroll.scrollRectToVisible(rect, animated: true)
        }
    }
}

// MARK: - "It's yours": continue in ChatGPT, or get the app

/// After the code is redeemed (and the zip, favorites and goals steps): the
/// store is theirs. Two ways on (Wes, 2026-12-17: "when the clip is over they
/// continue either in ChatGPT or by downloading the app"): ChatGPT leads, with
/// a one-time code copied so connecting FavCircles needs no password and the
/// first message typed in; or the app, which walks them through step by step.
final class ClipStoreOwnerReadyViewController: UIViewController, SKOverlayDelegate {

    enum AIApp: String, CaseIterable {
        case chatgpt, claude, grok
        /// The links the screen shows today
        static let offered: [AIApp] = [.claude]
        var title: String { self == .chatgpt ? "ChatGPT" : self == .claude ? "Claude" : "Grok" }
        func url(prompt: String) -> URL? {
            var allowed = CharacterSet.urlQueryAllowed
            allowed.remove(charactersIn: "&=+#?")
            let base = self == .chatgpt ? "https://chatgpt.com/" : self == .claude ? "https://claude.ai/new" : "https://grok.com/"
            return URL(string: base + "?q=" + (prompt.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""))
        }
    }

    private let intro: ClipScanAction.OwnerIntro
    private let websiteUrl: String?
    private let coverURL: URL?
    /// What they said matters most (titles): the app and the first message start there
    private let goals: [String]
    private let session: ClipSession?
    private let venueId: String?
    private let backdrop = ClipBackdropView()
    private let scrim = CAGradientLayer()
    private let brandMark = ClipTheme.brandMarkView(side: 40)
    private lazy var brandHeader = ClipTheme.brandHeader(mark: brandMark)
    private let stack = UIStackView()
    private let codeLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .semibold), color: ClipTheme.gold)
    private var stackBottom: NSLayoutConstraint?
    private var overlayPresented = false
    private var opening = false

    init(intro: ClipScanAction.OwnerIntro, websiteUrl: String?, coverURL: URL?, goals: [String] = [],
         session: ClipSession? = nil, venueId: String? = nil) {
        self.intro = intro
        self.websiteUrl = websiteUrl
        self.coverURL = coverURL
        self.goals = goals
        self.session = session
        self.venueId = venueId
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ClipTheme.ink
        navigationController?.setNavigationBarHidden(true, animated: false)
        view.addSubview(backdrop)
        scrim.colors = [UIColor.black.withAlphaComponent(0.2).cgColor, ClipTheme.ink.withAlphaComponent(0.94).cgColor]
        scrim.locations = [0, 0.45]
        view.layer.addSublayer(scrim)
        view.addSubview(brandHeader)

        let hook = ClipTheme.label(ClipTheme.serif(32))
        hook.adjustsFontSizeToFitWidth = true
        hook.minimumScaleFactor = 0.6
        hook.numberOfLines = 3
        hook.attributedText = ClipTheme.hookText("It's yours.", intro.storeName, size: 32)

        let offerings = intro.offerings ?? "menu"

        // The main way on (Wes, 2026-12-17: not every owner has ChatGPT): the
        // app, which walks them through starting with what matters to them
        let appLine = ClipTheme.label(.systemFont(ofSize: 17), color: UIColor.white.withAlphaComponent(0.9))
        appLine.text = "Get the app and it walks you through \(intro.storeName), step by step"
            + (goals.isEmpty ? "." : ", starting with what matters most to you.")
        let getApp = ClipTheme.primaryButton("Get the app")
        getApp.addTarget(self, action: #selector(getAppTapped), for: .touchUpInside)

        // The option: set it up by chatting
        let aiTitle = ClipTheme.label(.systemFont(ofSize: 17, weight: .bold))
        aiTitle.text = "Prefer to chat?"
        let aiLine = ClipTheme.label(.systemFont(ofSize: 15), color: UIColor.white.withAlphaComponent(0.85))
        aiLine.text = "Tell an AI assistant about \(intro.storeName) and it sets up your page, specials and \(offerings) with you."
        // One link for now (Wes, 2026-12-17: "only offer a claude link at this point"; ChatGPT's
        // iPhone app dropped the message, and its FavCircles listing is still in review)
        let aiButtons = UIStackView()
        aiButtons.axis = .horizontal
        for app in AIApp.offered {
            let button = ClipTheme.glassButton("Set up with \(app.title)")
            button.addAction(UIAction { [weak self] _ in self?.open(app) }, for: .touchUpInside)
            aiButtons.addArrangedSubview(button)
        }
        codeLabel.isHidden = true

        [hook, appLine, getApp, aiTitle, aiLine, aiButtons, codeLabel].forEach { stack.addArrangedSubview($0) }
        [hook, appLine, aiTitle, aiLine, codeLabel].forEach(ClipTheme.lift)
        stack.axis = .vertical
        stack.spacing = 10
        stack.setCustomSpacing(16, after: hook)
        stack.setCustomSpacing(14, after: appLine)
        stack.setCustomSpacing(30, after: getApp)
        stack.setCustomSpacing(4, after: aiTitle)
        stack.setCustomSpacing(12, after: aiLine)
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        // Apple's install banner always shows on this screen: its room is kept from the start
        let bottom = stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -18 - Self.overlayAllowance)
        stackBottom = bottom
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            brandHeader.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            brandHeader.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 26),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -26),
            stack.topAnchor.constraint(greaterThanOrEqualTo: brandHeader.bottomAnchor, constant: 16),
            bottom
        ])
        ClipTheme.animateIn([brandHeader, hook, appLine, getApp, aiTitle, aiLine, aiButtons])
        ClipTheme.pulse(getApp)
        Task { _ = await backdrop.loadPhoto(from: coverURL) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scrim.frame = view.bounds
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !overlayPresented, let scene = view.window?.windowScene else { return }
        overlayPresented = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            guard let self else { return }
            // Room for Apple's install banner up front: its own frame signal
            // doesn't always come (the simulator never sent it), and the
            // banner would sit over "Get the app"
            self.stackBottom?.constant = -18 - Self.overlayAllowance
            UIView.animate(withDuration: 0.3) { self.view.layoutIfNeeded() }
            let overlay = SKOverlay(configuration: SKOverlay.AppClipConfiguration(position: .bottom))
            overlay.delegate = self
            overlay.present(in: scene)
        }
    }

    /// Room for the install banner above the safe area (it measured ~150 pt on an iPhone 17)
    private static let overlayAllowance: CGFloat = 168

    /// The first message: the server's (store, city), plus what they said matters most
    private var prompt: String {
        var text = intro.aiPrompt ?? "I own \(intro.storeName) and I just joined FavCircles. Using the FavCircles connector, look at my store, tell me what's left to set up, and walk me through it one step at a time. Ask me about my store and what I want before you change anything."
        if !goals.isEmpty {
            text += " What matters most to me: " + goals.map { $0.lowercased() }.joined(separator: ", ") + "."
        }
        return text
    }

    /// A one-time code (the connector's sign-in page takes it), then the app.
    /// Claude and Grok take the first message in the link, so the code is
    /// what's copied. ChatGPT's iPhone app drops a message in a link (Wes's
    /// phone, 2026-12-17), so for it the message is copied to paste and the
    /// code is shown to type.
    private func open(_ app: AIApp) {
        guard !opening else { return }
        opening = true
        Task { @MainActor in
            defer { opening = false }
            var code: String?
            if let session { code = try? await ClipAPIClient.shared.mintConnectCode(app: app.rawValue, venueId: venueId, bearer: session.token) }
            let url: URL?
            if app == .chatgpt {
                UIPasteboard.general.string = prompt
                codeLabel.text = "Your first message is copied: paste it in ChatGPT and send."
                    + (code.map { " If ChatGPT asks you to connect FavCircles, type the code \($0)." } ?? "")
                url = URL(string: "https://chatgpt.com/")
            } else {
                if let code { UIPasteboard.general.string = code }
                codeLabel.text = code.map { "Your code \($0) is copied. If \(app.title) asks you to connect FavCircles, paste it." }
                    ?? "\(app.title) opens with your first message. Connect FavCircles when it asks."
                url = app.url(prompt: prompt)
            }
            codeLabel.isHidden = false
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            if let url { await UIApplication.shared.open(url) }
        }
    }

    @objc private func getAppTapped() {
        if let url = URL(string: "https://apps.apple.com/us/app/favcircles/id6746807095") {
            UIApplication.shared.open(url)
        }
    }

    @objc private func websiteTapped() {
        guard let url = websiteUrl.flatMap(URL.init(string:)) else { return }
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = ClipTheme.gold
        present(safari, animated: true)
    }

    nonisolated func storeOverlayWillStartPresentation(_ overlay: SKOverlay, transitionContext: SKOverlay.TransitionContext) {
        let end = transitionContext.endFrame
        Task { @MainActor in
            guard let window = self.view.window else { return }
            let inView = self.view.convert(end, from: window)
            // Its reported frame can run short of the banner it draws: never less than the allowance
            let lift = max(Self.overlayAllowance, self.view.bounds.maxY - self.view.safeAreaInsets.bottom - inView.minY)
            self.stackBottom?.constant = -18 - lift
            UIView.animate(withDuration: 0.3) { self.view.layoutIfNeeded() }
        }
    }

    nonisolated func storeOverlayWillStartDismissal(_ overlay: SKOverlay, transitionContext: SKOverlay.TransitionContext) {
        Task { @MainActor in
            self.stackBottom?.constant = -18
            UIView.animate(withDuration: 0.3) { self.view.layoutIfNeeded() }
        }
    }
}
