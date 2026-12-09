import UIKit
import StoreKit
import AuthenticationServices

// A friend's own card or profile QR opened without the app (Wes, 2026-12-03:
// "an app clip walks them through signing up and bringing them to a tutorial
// that shows ... your profile page, your saved places and then continues with
// the tutorial of the app ... rather than simply taking them to the app
// download page"). Who invited them and one way in; signing in connects the
// two (a genuine invite connects at once, else a request waits), then their
// profile and places (ClipFriendProfileViewController), then the usual steps.
final class ClipFriendInviteViewController: UIViewController, UITextFieldDelegate, SKOverlayDelegate {

    private let userId: String
    private let inviteToken: String?
    private var invite: ClipFriendInvite?
    private let appleSignIn = ClipAppleSignIn()

    private let backdrop = ClipBackdropView()
    private let brandMark = ClipTheme.brandMarkView(side: 40)
    private lazy var brandHeader = ClipTheme.brandHeader(mark: brandMark)
    private let spinner = UIActivityIndicatorView(style: .large)
    private let contentStack = UIStackView()
    private let avatar = ClipFriendAvatar(side: 84)
    private let hookLabel = ClipTheme.label(ClipTheme.serif(42))
    private let subtitleLabel = ClipTheme.label(.systemFont(ofSize: 17), color: UIColor.white.withAlphaComponent(0.88))
    private let appleButton = ASAuthorizationAppleIDButton(type: .continue, style: .white)
    private let emailField = ClipTheme.field(placeholder: "Your email", contentType: .emailAddress)
    private let emailButton = ClipTheme.glassButton("Continue with email")
    private let primaryButton = ClipTheme.primaryButton("Connect")
    private let errorLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .medium), color: UIColor(red: 1, green: 0.62, blue: 0.58, alpha: 1))
    private let statusLabel = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.7))
    private var contentBottom: NSLayoutConstraint?
    private var overlayPresented = false
    private var working = false

    init(userId: String, inviteToken: String?) {
        self.userId = userId
        self.inviteToken = inviteToken
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ClipTheme.ink
        navigationController?.setNavigationBarHidden(true, animated: false)
        setupUI()
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        load()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
    }

    private func setupUI() {
        view.addSubview(backdrop)
        view.addSubview(brandHeader)
        contentStack.axis = .vertical
        contentStack.spacing = 10
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(contentStack)

        hookLabel.adjustsFontSizeToFitWidth = true
        hookLabel.minimumScaleFactor = 0.7
        [hookLabel, subtitleLabel, statusLabel].forEach(ClipTheme.lift)
        statusLabel.textAlignment = .center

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

        let avatarRow = UIStackView(arrangedSubviews: [avatar, UIView()])
        avatarRow.axis = .horizontal
        [avatarRow, hookLabel, subtitleLabel, primaryButton, appleButton, emailField, emailButton, errorLabel, statusLabel]
            .forEach { contentStack.addArrangedSubview($0) }
        contentStack.setCustomSpacing(16, after: avatarRow)
        contentStack.setCustomSpacing(12, after: hookLabel)
        contentStack.setCustomSpacing(22, after: subtitleLabel)
        contentStack.setCustomSpacing(16, after: appleButton)
        contentStack.setCustomSpacing(8, after: emailField)
        contentStack.isHidden = true
        brandHeader.isHidden = true

        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()
        view.addSubview(spinner)

        let bottom = contentStack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -18)
        contentBottom = bottom
        bottom.isActive = true
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            brandHeader.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            brandHeader.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            brandHeader.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            contentStack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 26),
            contentStack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -26),
            contentStack.topAnchor.constraint(greaterThanOrEqualTo: brandHeader.bottomAnchor, constant: 16),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    // MARK: - Loading

    private func load() {
        Task { @MainActor in
            do {
                let invite = try await ClipAPIClient.shared.friendInvite(userId: userId, token: inviteToken)
                self.invite = invite
                self.show(invite)
            } catch {
                spinner.stopAnimating()
                showMessage(hook: ("This invite", "isn't working."),
                            subtitle: "Ask your friend to share their card again, or get FavCircles and find them in the app.")
            }
        }
    }

    private func show(_ invite: ClipFriendInvite) {
        spinner.stopAnimating()
        contentStack.isHidden = false
        brandHeader.isHidden = false
        avatar.set(name: invite.displayName, photo: invite.profilePicture.flatMap(URL.init(string:)))
        let name = invite.shortName

        if ClipSession.current?.userId == invite.userId {
            showMessage(hook: ("That's", "your card."), subtitle: "Show it to a friend: their camera opens this, and they join you in one tap.")
            return
        }

        hookLabel.attributedText = ClipTheme.hookText("\(name) invited you.", "See their map.", size: 42)
        subtitleLabel.text = Self.subtitle(for: invite)

        let signedIn = ClipSession.current != nil
        primaryButton.isHidden = !signedIn
        setPrimaryTitle(invite.inviteValid ? "Connect with \(name)" : "Ask to connect with \(name)")
        appleButton.isHidden = signedIn
        emailField.isHidden = signedIn
        emailButton.isHidden = signedIn
        statusLabel.text = signedIn ? nil : "Free · no password · connects you with \(name)"
        ClipTheme.animateIn([brandHeader, avatar, hookLabel, subtitleLabel, primaryButton, appleButton, emailField, emailButton, statusLabel])
        #if DEBUG
        ClipAutopilot.shared?.ready(self)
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

    /// What they're joining, in their friend's terms (never a count of zero)
    static func subtitle(for invite: ClipFriendInvite) -> String {
        let name = invite.shortName
        var line: String
        if let places = invite.placesCount, places > 0 {
            line = "\(name) keeps \(places) favorite place\(places == 1 ? "" : "s") on FavCircles."
        } else {
            line = "\(name) keeps their favorite places on FavCircles."
        }
        line += invite.inviteValid
            ? " Join free and you're connected: see their map, and they see the places you choose to share."
            : " Join free and ask to connect: once they say yes, you see each other's maps."
        return line
    }

    /// One message and the App Store (a dead invite, their own card)
    private func showMessage(hook: (String, String), subtitle: String) {
        contentStack.isHidden = false
        brandHeader.isHidden = false
        hookLabel.attributedText = ClipTheme.hookText(hook.0, hook.1, size: 42)
        subtitleLabel.text = subtitle
        appleButton.isHidden = true
        emailField.isHidden = true
        emailButton.isHidden = true
        primaryButton.isHidden = false
        setPrimaryTitle("Get FavCircles")
        primaryButton.removeTarget(self, action: #selector(primaryTapped), for: .touchUpInside)
        primaryButton.addTarget(self, action: #selector(getAppTapped), for: .touchUpInside)
        statusLabel.text = nil
        ClipTheme.animateIn([brandHeader, hookLabel, subtitleLabel, primaryButton])
        presentInstallOverlay(afterDelay: 1.2)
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
                let name = invite?.shortName ?? "your friend"
                let hook = ClipTheme.hookText("Welcome back.", "Connect with \(name).", size: 40)
                let codeStep = ClipSignupViewController(hook: hook, knownEmail: typed) { [weak landing = self] response in
                    landing?.navigationController?.popToRootViewController(animated: true)
                    landing?.signedIn(response, provider: "email")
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
        ClipHandoff.storeAuthHandoff(session: session, isNewSignIn: response.isNewAccount)
        // The clip's one reminder inside its 8 hours, like a store scan
        ClipNotifications.shared.register(session: session, code: "CONNECT")
        #if DEBUG
        // So a simulator run's throwaway account can be deleted afterwards
        if ClipAutopilot.shared != nil { print("📎 autopilot session user=\(session.userId) token=\(session.token)") }
        #endif
        connect(session: session, isNewAccount: response.isNewAccount)
    }

    // MARK: - Connecting

    @objc private func primaryTapped() {
        guard let session = ClipSession.current else { return }
        // Already signed in on this phone: no first-run steps
        if ClipHandoff.read() == nil { ClipHandoff.storeAuthHandoff(session: session) }
        ClipNotifications.shared.register(session: session, code: "CONNECT")
        connect(session: session, isNewAccount: false)
    }

    private func connect(session: ClipSession, isNewAccount: Bool) {
        guard let invite, !working else { return }
        working = true
        setButtons(enabled: false)
        primaryButton.configuration?.showsActivityIndicator = true
        statusLabel.text = "Connecting…"
        Task { @MainActor in
            var connected = false
            do {
                let result = try await ClipAPIClient.shared.connect(userId: invite.userId, inviteToken: inviteToken, bearer: session.token)
                connected = result.isConnected
            } catch {
                // The app sends it again on its first launch (the hand-off
                // keeps the invite); the tour still shows what it can
                #if DEBUG
                print("📎 Clip connect failed: \(error.localizedDescription)")
                #endif
            }
            ClipHandoff.markFriendInvite(ClipHandoff.FriendInvite(userId: invite.userId, displayName: invite.displayName,
                                                                  inviteToken: inviteToken, connected: connected))
            if connected { UINotificationFeedbackGenerator().notificationOccurred(.success) }
            let profile = try? await ClipAPIClient.shared.friendProfile(userId: invite.userId, bearer: session.token)
            let cover = profile?.places.first(where: { $0.photoUrl != nil })?.photoUrl.flatMap(URL.init(string:))
            let flow = ClipOnboardingFlow(session: session,
                                          friend: .init(userId: invite.userId, name: invite.displayName,
                                                        shortName: invite.shortName, connected: connected),
                                          isNewAccount: isNewAccount, coverURL: cover)
            working = false
            primaryButton.configuration?.showsActivityIndicator = false
            statusLabel.text = nil
            let tour = ClipFriendProfileViewController(flow: flow, invite: invite, profile: profile, stage: .profile)
            navigationController?.setViewControllers([tour], animated: true)
        }
    }

    // MARK: - Helpers

    @objc private func getAppTapped() {
        if let url = URL(string: "https://apps.apple.com/us/app/favcircles/id6746807095") {
            UIApplication.shared.open(url)
        }
    }

    private func setPrimaryTitle(_ title: String) {
        primaryButton.configuration?.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: ClipTheme.primaryFont]))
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
        let overlap = max(0, view.bounds.maxY - view.convert(frame, from: nil).minY - view.safeAreaInsets.bottom)
        contentBottom?.constant = -18 - overlap
        UIView.animate(withDuration: 0.25) { self.view.layoutIfNeeded() }
    }

    private func presentInstallOverlay(afterDelay delay: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, !self.overlayPresented, let scene = self.view.window?.windowScene else { return }
            self.overlayPresented = true
            let overlay = SKOverlay(configuration: SKOverlay.AppClipConfiguration(position: .bottom))
            overlay.delegate = self
            overlay.present(in: scene)
        }
    }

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
        contentBottom?.constant = -18 - lift
        UIView.animate(withDuration: 0.3) { self.view.layoutIfNeeded() }
    }
}

/// A round photo with the person's initials under it while it loads (or when there's none)
final class ClipFriendAvatar: UIView {
    private let initials = UILabel()
    private let photo = UIImageView()
    private let side: CGFloat

    init(side: CGFloat) {
        self.side = side
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        widthAnchor.constraint(equalToConstant: side).isActive = true
        heightAnchor.constraint(equalToConstant: side).isActive = true
        backgroundColor = UIColor(red: 0.19, green: 0.51, blue: 0.81, alpha: 1)
        layer.cornerRadius = side / 2
        layer.masksToBounds = true
        layer.borderWidth = 3
        layer.borderColor = ClipTheme.gold.cgColor
        initials.font = .systemFont(ofSize: side * 0.36, weight: .bold)
        initials.textColor = .white
        initials.textAlignment = .center
        photo.contentMode = .scaleAspectFill
        [initials, photo].forEach {
            $0.translatesAutoresizingMaskIntoConstraints = false
            addSubview($0)
            NSLayoutConstraint.activate([
                $0.topAnchor.constraint(equalTo: topAnchor), $0.bottomAnchor.constraint(equalTo: bottomAnchor),
                $0.leadingAnchor.constraint(equalTo: leadingAnchor), $0.trailingAnchor.constraint(equalTo: trailingAnchor)
            ])
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func set(name: String, photo url: URL?) {
        initials.text = name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
        guard let url else { return }
        Task { [weak self] in
            if let (data, _) = try? await URLSession.shared.data(from: url), let image = UIImage(data: data) {
                await MainActor.run { self?.photo.image = image }
            }
        }
    }
}
