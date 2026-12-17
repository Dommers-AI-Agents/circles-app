import UIKit
import AuthenticationServices
import LocalAuthentication

class LoginViewController: BaseViewController {

    // MARK: - UI Elements
    private let backgroundView: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.primary
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let scrollView: UIScrollView = {
        let scrollView = UIScrollView()
        scrollView.keyboardDismissMode = .interactive
        scrollView.showsVerticalScrollIndicator = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        return scrollView
    }()

    private let contentView: UIView = {
        let view = UIView()
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let logoImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.image = UIImage(systemName: "circle.grid.2x2.fill")
        imageView.tintColor = .white
        imageView.contentMode = .scaleAspectFit
        imageView.translatesAutoresizingMaskIntoConstraints = false
        return imageView
    }()

    private let titleLabel: UILabel = {
        let label = UILabel()
        label.text = "FavCircles"
        label.font = UIFont.systemFont(ofSize: 40, weight: .bold)
        label.textColor = .white
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let taglineLabel: UILabel = {
        let label = UILabel()
        label.text = "Your personal map of favorite places — and everyone else's"
        label.font = UIFont.systemFont(ofSize: 18, weight: .regular)
        label.textColor = .white
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let emailTextField: UITextField = {
        let textField = UITextField()
        // Fixed placeholder color: dynamic .placeholderText goes light in dark
        // mode and vanishes on the forced-white field
        textField.attributedPlaceholder = NSAttributedString(
            string: "Email", attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1.0)])
        textField.borderStyle = .roundedRect
        textField.backgroundColor = .white
        textField.textColor = .black
        textField.autocapitalizationType = .none
        textField.autocorrectionType = .no
        textField.keyboardType = .emailAddress
        textField.returnKeyType = .next
        textField.textContentType = .username // Enable AutoFill
        textField.translatesAutoresizingMaskIntoConstraints = false
        textField.heightAnchor.constraint(equalToConstant: 50).isActive = true
        return textField
    }()

    private let passwordTextField: UITextField = {
        let textField = UITextField()
        textField.attributedPlaceholder = NSAttributedString(
            string: "Password", attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1.0)])
        textField.borderStyle = .roundedRect
        textField.backgroundColor = .white
        textField.textColor = .black
        textField.isSecureTextEntry = true
        textField.returnKeyType = .go
        textField.textContentType = .password // Enable AutoFill
        textField.translatesAutoresizingMaskIntoConstraints = false
        textField.heightAnchor.constraint(equalToConstant: 50).isActive = true
        return textField
    }()

    private lazy var togglePasswordButton: UIButton = {
        let button = UIButton.iconButton(systemName: "eye.slash.fill", pointSize: 17)
        button.tintColor = Constants.Colors.secondaryLabel
        return button
    }()

    private lazy var loginButton: UIButton = {
        // Factory base, inverted for the gradient background: white fill with
        // primary-colored text instead of the standard primary fill
        let button = UIButton.primaryButton(title: "Log In")
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.backgroundColor = .white
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        return button
    }()

    // Email-first entry: enter email → Continue → the app decides (Face ID if
    // that account has a passkey, else reveal the password field).
    private lazy var continueButton: UIButton = {
        let button = UIButton.primaryButton(title: "Continue →")
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.backgroundColor = .white
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        return button
    }()

    // Quiet sibling to Log In on the password step: shown only when the typed
    // account has a passkey, so a dismissed or missed Face ID sheet can be
    // retried without re-typing the email (Wes, 2026-10-28). Outline style so
    // the white-filled Log In stays primary.
    private lazy var passkeyLoginButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Use \(BiometricAuthService.shared.biometricType().displayName) instead", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        button.setImage(UIImage(systemName: "faceid", withConfiguration:
            UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)), for: .normal)
        button.tintColor = .white
        button.titleEdgeInsets = UIEdgeInsets(top: 0, left: 8, bottom: 0, right: -8)
        button.backgroundColor = .clear
        button.layer.borderColor = UIColor.white.withAlphaComponent(0.6).cgColor
        button.layer.borderWidth = 1
        button.layer.cornerRadius = 8
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()

    private let forgotPasswordButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Forgot password?", for: .normal)
        button.setTitleColor(UIColor.white.withAlphaComponent(0.9), for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()

    // Signup is the screen's TOP action (Wes, 2026-08-19: make it easy for
    // new users) — a full-width primary CTA above the returning-user section,
    // not a small footer link.
    private lazy var createAccountButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Create an Account", for: .normal)
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        button.backgroundColor = .white
        button.layer.cornerRadius = 8
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()

    private let createAccountCaptionLabel: UILabel = {
        let label = UILabel()
        label.text = "Build your map. Explore your friends'."
        label.font = UIFont.systemFont(ofSize: 13)
        label.textColor = UIColor.white.withAlphaComponent(0.85)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    // Section divider that hands returning users off to the login form below
    private let alreadyHaveAccountLabel: UILabel = {
        let label = UILabel()
        label.text = LoginViewController.alreadyHaveAccountText
        label.font = UIFont.systemFont(ofSize: 14, weight: .regular)
        label.textColor = UIColor.white.withAlphaComponent(0.7)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let buttonsStackView: UIStackView = {
        let stackView = UIStackView()
        stackView.axis = .vertical
        stackView.distribution = .fill
        stackView.spacing = 12
        stackView.translatesAutoresizingMaskIntoConstraints = false
        return stackView
    }()

    private let orDividerLabel: UILabel = {
        let label = UILabel()
        label.text = "— or continue with —"
        label.font = UIFont.systemFont(ofSize: 14, weight: .regular)
        label.textColor = UIColor.white.withAlphaComponent(0.7)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private lazy var facebookSignInButton = UIButton.facebookSignInButton()
    private lazy var googleSignInButton = UIButton.googleSignInButton()

    private let appleSignInContainerView: UIView = {
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.backgroundColor = .clear
        return container
    }()

    private lazy var appleSignInButton = UIButton.appleSignInButton()

    // A text view, not a label: the Terms and Privacy mentions must be REAL
    // tappable links (App Review 2.1(a) — "no working links" rejection).
    private let privacyLabel: UITextView = {
        let textView = LegalLinks.makeLegalTextView(linkColor: .white)
        textView.attributedText = LegalLinks.agreementText(
            "By using FavCircles, you agree to the Terms of Use and Privacy Policy",
            fontSize: 12,
            color: .white.withAlphaComponent(0.8)
        )
        textView.textAlignment = .center
        return textView
    }()

    // MARK: - Properties
    private let savedEmailKey = "savedUserEmail"

    private var isLoggingIn = false {
        didSet {
            updateButtonStates()
        }
    }

    // Returning-user flow is email-first: .email shows the email field + Continue;
    // .password reveals the password field + Log In once we know the account has
    // no passkey (or the passkey ceremony was dismissed).
    private enum Step { case email, password }
    private var step: Step = .email { didSet { applyStep() } }
    // The email the server (or the register screen) confirmed has a passkey.
    // While set, the password step also offers the passkey again. Cleared when
    // the email is edited; left nil when the check failed (offline), since the
    // ceremony needs a server challenge anyway.
    private var passkeyConfirmedEmail: String? { didSet { applyStep() } }

    private static let alreadyHaveAccountText = "— already have an account? —"

    /// "Welcome back" for the account last signed in on this phone (2026-11-01)
    private var welcomeBackCard: WelcomeBackCardView?
    private var lastSignIn: LastSignInHint?

    // MARK: - BaseViewController Configuration
    override var showsLoadingIndicator: Bool { false } // Custom loading state
    override var loadsDataOnViewDidLoad: Bool { false }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        setupActions()
        loadSavedEmail()
        showWelcomeBackIfKnown()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        navigationController?.setNavigationBarHidden(false, animated: animated)
    }

    // MARK: - UI Setup
    private func setupUI() {
        view.backgroundColor = Constants.Colors.background

        // Add background
        view.addSubview(backgroundView)
        backgroundView.addSubview(scrollView)
        scrollView.addSubview(contentView)

        // Add content
        contentView.addSubview(logoImageView)
        contentView.addSubview(titleLabel)
        contentView.addSubview(taglineLabel)

        // Setup password field right view
        passwordTextField.rightView = togglePasswordButton
        passwordTextField.rightViewMode = .always
        togglePasswordButton.widthAnchor.constraint(equalToConstant: 44).isActive = true

        // Configure Apple sign-in container
        appleSignInContainerView.addSubview(appleSignInButton)

        // NEW USERS FIRST: the create-account CTA leads, then a labeled
        // divider hands returning users to the login form below it
        buttonsStackView.addArrangedSubview(createAccountButton)
        buttonsStackView.addArrangedSubview(createAccountCaptionLabel)
        buttonsStackView.setCustomSpacing(6, after: createAccountButton)

        let signInSpacer = UIView()
        signInSpacer.translatesAutoresizingMaskIntoConstraints = false
        signInSpacer.heightAnchor.constraint(equalToConstant: 10).isActive = true
        buttonsStackView.addArrangedSubview(signInSpacer)
        buttonsStackView.addArrangedSubview(alreadyHaveAccountLabel)
        let signInSpacer2 = UIView()
        signInSpacer2.translatesAutoresizingMaskIntoConstraints = false
        signInSpacer2.heightAnchor.constraint(equalToConstant: 2).isActive = true
        buttonsStackView.addArrangedSubview(signInSpacer2)

        buttonsStackView.addArrangedSubview(emailTextField)
        buttonsStackView.addArrangedSubview(continueButton)   // .email step
        buttonsStackView.addArrangedSubview(passwordTextField) // .password step
        buttonsStackView.addArrangedSubview(loginButton)       // .password step
        buttonsStackView.addArrangedSubview(passkeyLoginButton) // .password step, passkey accounts only
        buttonsStackView.addArrangedSubview(forgotPasswordButton) // .password step
        // Passkey runs automatically after Continue when the account has one;
        // passkeyLoginButton is the retry for a dismissed or missed sheet.
        applyStep()

        // Spacer before "or" divider
        let spacerView1 = UIView()
        spacerView1.translatesAutoresizingMaskIntoConstraints = false
        spacerView1.heightAnchor.constraint(equalToConstant: 8).isActive = true
        buttonsStackView.addArrangedSubview(spacerView1)

        buttonsStackView.addArrangedSubview(orDividerLabel)

        // Spacer after "or" divider
        let spacerView2 = UIView()
        spacerView2.translatesAutoresizingMaskIntoConstraints = false
        spacerView2.heightAnchor.constraint(equalToConstant: 8).isActive = true
        buttonsStackView.addArrangedSubview(spacerView2)

        // Social logins demoted below the divider. Google leads and Apple goes
        // last: Sign in with Apple offers relay emails, which fragment account
        // identity when the same person later signs in with their real address.
        buttonsStackView.addArrangedSubview(googleSignInButton)
        // Facebook Sign-In is intentionally omitted from the login screen — it's
        // not wired up. The button, action, and handler are kept below so it can
        // be re-added by uncommenting this line if we enable Facebook later.
        // buttonsStackView.addArrangedSubview(facebookSignInButton)
        buttonsStackView.addArrangedSubview(appleSignInContainerView)

        orDividerLabel.heightAnchor.constraint(equalToConstant: 20).isActive = true

        contentView.addSubview(buttonsStackView)
        contentView.addSubview(privacyLabel)

        setupConstraints()
    }

    private func setupConstraints() {
        NSLayoutConstraint.activate([
            // Background view
            backgroundView.topAnchor.constraint(equalTo: view.topAnchor),
            backgroundView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backgroundView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            backgroundView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            // Scroll view fills the background (keyboard-friendly)
            scrollView.topAnchor.constraint(equalTo: backgroundView.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: backgroundView.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: backgroundView.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: backgroundView.keyboardLayoutGuide.topAnchor),

            contentView.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
            contentView.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            contentView.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            contentView.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
            contentView.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor),

            // Logo
            logoImageView.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            logoImageView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 24),
            logoImageView.widthAnchor.constraint(equalToConstant: 64),
            logoImageView.heightAnchor.constraint(equalToConstant: 64),

            // Title
            titleLabel.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            titleLabel.topAnchor.constraint(equalTo: logoImageView.bottomAnchor, constant: 12),

            // Tagline
            taglineLabel.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            taglineLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 8),
            taglineLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: 40),
            taglineLabel.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -40),

            // Buttons stack view
            buttonsStackView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: 40),
            buttonsStackView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -40),
            buttonsStackView.topAnchor.constraint(equalTo: taglineLabel.bottomAnchor, constant: 32),

            // Privacy label
            privacyLabel.topAnchor.constraint(equalTo: buttonsStackView.bottomAnchor, constant: 24),
            privacyLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: 40),
            privacyLabel.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -40),
            privacyLabel.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -20),

            // Apple sign-in container constraints
            appleSignInContainerView.heightAnchor.constraint(equalToConstant: 50),

            // Apple sign-in button within container
            appleSignInButton.topAnchor.constraint(equalTo: appleSignInContainerView.topAnchor),
            appleSignInButton.leadingAnchor.constraint(equalTo: appleSignInContainerView.leadingAnchor),
            appleSignInButton.trailingAnchor.constraint(equalTo: appleSignInContainerView.trailingAnchor),
            appleSignInButton.bottomAnchor.constraint(equalTo: appleSignInContainerView.bottomAnchor)
        ])
    }

    private func setupActions() {
        // Email/password login
        loginButton.addTarget(self, action: #selector(loginButtonTapped), for: .touchUpInside)
        continueButton.addTarget(self, action: #selector(continueTapped), for: .touchUpInside)
        // Editing the email after we've advanced returns to the email step so
        // Continue re-runs the passkey/password decision for the new address.
        emailTextField.addTarget(self, action: #selector(emailEditingChanged), for: .editingChanged)
        forgotPasswordButton.addTarget(self, action: #selector(forgotPasswordTapped), for: .touchUpInside)
        passkeyLoginButton.addTarget(self, action: #selector(passkeyRetryTapped), for: .touchUpInside)
        createAccountButton.addTarget(self, action: #selector(registerButtonTapped), for: .touchUpInside)
        togglePasswordButton.addTarget(self, action: #selector(togglePasswordVisibility), for: .touchUpInside)

        emailTextField.delegate = self
        passwordTextField.delegate = self

        // Social login buttons
        appleSignInButton.addTarget(self, action: #selector(appleSignInButtonTapped), for: .touchUpInside)
        googleSignInButton.addTarget(self, action: #selector(googleSignInButtonTapped), for: .touchUpInside)
        facebookSignInButton.addTarget(self, action: #selector(facebookSignInButtonTapped), for: .touchUpInside)

        // Dismiss keyboard
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(dismissKeyboard))
        tapGesture.cancelsTouchesInView = false
        view.addGestureRecognizer(tapGesture)
    }

    private func updateButtonStates() {
        let controls: [UIControl] = [
            loginButton, continueButton, emailTextField, passwordTextField, forgotPasswordButton,
            passkeyLoginButton, createAccountButton, appleSignInButton, googleSignInButton, facebookSignInButton
        ]
        controls.forEach { $0.isEnabled = !isLoggingIn }

        // Show/hide loading state
        if isLoggingIn {
            loginButton.setTitle("Logging in…", for: .normal)
            showLoadingState()
        } else {
            loginButton.setTitle("Log In", for: .normal)
            hideLoadingState()
        }
    }

    // MARK: - Email-first step machine

    private func applyStep() {
        let isEmail = (step == .email)
        continueButton.isHidden = !isEmail
        passwordTextField.isHidden = isEmail
        loginButton.isHidden = isEmail
        forgotPasswordButton.isHidden = isEmail
        passkeyLoginButton.isHidden = isEmail || passkeyConfirmedEmail == nil
        // The card's Continue fell through to a password: show the form
        if !isEmail { revealOtherSignInOptions() }
    }

    @objc private func emailEditingChanged() {
        passkeyConfirmedEmail = nil
        if step == .password { step = .email }
    }

    /// Password-step retry of the passkey ceremony for the confirmed account.
    /// We're already on the password step, so a dismissed sheet just stays put;
    /// a real failure is shown.
    @objc private func passkeyRetryTapped() {
        guard let email = passkeyConfirmedEmail else { return }
        dismissKeyboard()
        performPasskeySignIn(email: email, preferImmediate: true, fallbackToPassword: false)
    }

    @objc private func continueTapped() {
        dismissKeyboard()
        let email = (emailTextField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard Self.isValidEmail(email) else {
            showError("Please enter a valid email address")
            return
        }

        isLoggingIn = true
        AuthService.shared.checkEmail(email) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isLoggingIn = false
                switch result {
                case .success(let check):
                    if check.exists && check.hasPasskey {
                        // Scoped Face ID for exactly this account (no picker);
                        // remembered so the password step can offer it again
                        self.passkeyConfirmedEmail = email
                        self.performPasskeySignIn(email: email, preferImmediate: true, fallbackToPassword: true)
                    } else if check.exists, let social = Self.socialOnlyMethod(check.methods) {
                        // No password on this account: say how it signs in
                        // instead of asking for one it never had
                        self.offerSocialSignIn(social, email: email)
                    } else if check.exists {
                        self.step = .password
                        self.passwordTextField.becomeFirstResponder()
                    } else {
                        self.offerCreateAccount(email: email)
                    }
                case .failure:
                    // Couldn't check (offline etc.) — let them try their password
                    self.step = .password
                    self.passwordTextField.becomeFirstResponder()
                }
            }
        }
    }

    private func offerCreateAccount(email: String) {
        let alert = UIAlertController(
            title: "No account yet",
            message: "We couldn't find an account for \(email). Want to create one?",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Create Account", style: .default) { [weak self] _ in
            let registerVC = RegisterViewController()
            registerVC.prefillEmail = email
            self?.navigationController?.pushViewController(registerVC, animated: true)
        })
        alert.addAction(UIAlertAction(title: "Try Another Email", style: .cancel))
        present(alert, animated: true)
    }

    /// "google"/"apple" when the account has no password (and no passkey,
    /// which is checked first); nil when a password works or the server
    /// didn't say (older backend)
    private static func socialOnlyMethod(_ methods: [String]?) -> String? {
        guard let methods, !methods.isEmpty, !methods.contains("password") else { return nil }
        if methods.contains("google") { return "google" }
        if methods.contains("apple") { return "apple" }
        return nil
    }

    private func offerSocialSignIn(_ method: String, email: String) {
        let name = method == "google" ? "Google" : "Apple"
        AlertPresenter.showConfirmation(
            title: "This account uses \(name)",
            message: "\(email) signs in with \(name), so there's no password to type. After you're in, you can turn on Face ID for next time.",
            confirmTitle: "Continue with \(name)",
            cancelTitle: "Cancel",
            from: self
        ) { [weak self] in
            guard let self else { return }
            if method == "google" {
                self.startGoogleSignIn(hint: email)
            } else {
                self.proceedWithAppleSignIn()
            }
        }
    }

    // MARK: - Welcome back

    private func showWelcomeBackIfKnown() {
        guard let hint = AuthService.shared.lastSignIn else { return }
        lastSignIn = hint
        let card = WelcomeBackCardView(hint: hint)
        card.onContinue = { [weak self] in self?.continueAsLastSignIn() }
        card.onNotYou = { [weak self] in self?.forgetLastSignIn() }
        card.onOtherOptions = { [weak self] in self?.revealOtherSignInOptions() }
        buttonsStackView.insertArrangedSubview(card, at: 0)
        buttonsStackView.setCustomSpacing(20, after: card)
        welcomeBackCard = card
        // The card is the one choice (Wes, 2026-11-01: a Google card above a
        // prefilled email + Continue read as two different ways in). The rest
        // of the screen waits behind "Other ways to sign in" / "Not you?".
        createAccountButton.isHidden = true
        createAccountCaptionLabel.isHidden = true
        otherSignInViews.forEach { $0.isHidden = true }
        emailTextField.text = nil
        passwordTextField.text = nil
    }

    /// Everything below the card: the email form and the Google/Apple buttons
    private var otherSignInViews: [UIView] {
        [alreadyHaveAccountLabel, emailTextField, continueButton, orDividerLabel,
         googleSignInButton, appleSignInContainerView]
    }

    private func revealOtherSignInOptions() {
        guard welcomeBackCard?.showsOtherOptionsLink == true else { return }
        welcomeBackCard?.showsOtherOptionsLink = false
        alreadyHaveAccountLabel.text = "— or sign in another way —"
        UIView.animate(withDuration: 0.25) {
            self.otherSignInViews.forEach { $0.isHidden = false }
            self.applyStepVisibilityOnly()
        }
    }

    /// applyStep without the reveal (avoids recursing from the reveal)
    private func applyStepVisibilityOnly() {
        continueButton.isHidden = step != .email
    }

    private func continueAsLastSignIn() {
        guard let hint = lastSignIn else { return }
        switch hint.method {
        case .google:
            startGoogleSignIn(hint: hint.email)
        case .apple:
            proceedWithAppleSignIn()
        case .passkey:
            dismissKeyboard()
            passkeyConfirmedEmail = hint.email
            emailTextField.text = hint.email   // for the password fallback
            performPasskeySignIn(email: hint.email, preferImmediate: true, fallbackToPassword: hint.email != nil)
        case .password, .other:
            // Same as typing the email and tapping Continue: Face ID when the
            // account has it, the password (AutoFill offers the saved one) when not
            guard let email = hint.email, !hint.isHiddenEmail else {
                revealOtherSignInOptions()
                return
            }
            emailTextField.text = email
            continueTapped()
        }
    }

    private func forgetLastSignIn() {
        AuthService.shared.forgetLastSignIn()
        lastSignIn = nil
        UIView.animate(withDuration: 0.25) {
            self.welcomeBackCard?.isHidden = true
            self.createAccountButton.isHidden = false
            self.createAccountCaptionLabel.isHidden = false
            self.otherSignInViews.forEach { $0.isHidden = false }
            self.continueButton.isHidden = false
        } completion: { _ in
            self.welcomeBackCard?.removeFromSuperview()
            self.welcomeBackCard = nil
        }
        alreadyHaveAccountLabel.text = Self.alreadyHaveAccountText
        emailTextField.text = nil
        passwordTextField.text = nil
        step = .email
    }

    private static func isValidEmail(_ email: String) -> Bool {
        return email.range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", options: .regularExpression) != nil
    }

    // MARK: - Actions
    @objc private func loginButtonTapped() {
        guard let email = emailTextField.text?.trimmingCharacters(in: .whitespacesAndNewlines), !email.isEmpty,
              let password = passwordTextField.text, !password.isEmpty else {
            showError("Please enter both email and password")
            return
        }

        dismissKeyboard()
        isLoggingIn = true

        AuthService.shared.login(email: email, password: password) { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoggingIn = false

                switch result {
                case .success(let user):
                    Logger.debug("Successfully logged in user: \(user.displayName)")
                    AnalyticsService.shared.trackLogin(method: "email")
                    UserDefaults.standard.set(email, forKey: self?.savedEmailKey ?? "savedUserEmail")

                    // Always remember credentials so the session can be silently
                    // restored later and the user stays logged in
                    KeychainManager.shared.saveCredentials(email: email, password: password)

                    // They just signed in with a password — flag a one-time
                    // "set up a passkey?" offer, presented after the home screen
                    // settles (SceneDelegate.runPostLaunchSideEffects).
                    UserDefaults.standard.set(email, forKey: "pendingPasskeyOfferEmail")

                    // Authentication state listener in SceneDelegate will handle UI update

                case .failure(let error):
                    if let authError = error as? AuthError, authError == .emailNotVerified {
                        self?.showEmailVerificationAlert(email: email)
                    } else {
                        self?.showError(error)
                    }
                }
            }
        }
    }

    /// Shared passkey assertion path, scoped to `email` so only that account's
    /// passkey is offered (Face ID, no picker). preferImmediate makes a device
    /// with no matching credential fail fast (silent .canceled) instead of the
    /// scan-QR/other-device sheet. On failure, fallbackToPassword reveals the
    /// password field so the user can still get in.
    private func performPasskeySignIn(email: String?, preferImmediate: Bool, fallbackToPassword: Bool = false) {
        isLoggingIn = true
        PasskeyAuthService.shared.signInWithPasskey(email: email, presentationAnchor: view.window, preferImmediate: preferImmediate) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isLoggingIn = false

                switch result {
                case .success(let user):
                    Logger.debug("🔑 Passkey sign-in: \(user.displayName)")
                    AnalyticsService.shared.trackLogin(method: "passkey")
                    if let email = user.email, !email.isEmpty {
                        UserDefaults.standard.set(email, forKey: self.savedEmailKey)
                    }
                    // Auth state listener in SceneDelegate swaps the root
                case .failure(let error):
                    if case PasskeyAuthService.PasskeyError.canceled = error {
                        if fallbackToPassword { self.step = .password }
                        return // dismissed / no local credential — no toast
                    }
                    if fallbackToPassword {
                        self.step = .password
                    } else {
                        self.showError(error)
                    }
                }
            }
        }
    }

    // MARK: - Register-screen handoff

    private var pendingAutoPasskeySignIn = false
    private var autoFaceIDTried = false

    /// Set by RegisterViewController when the typed email already has a
    /// passkey: after the pop lands, kick off the assertion automatically.
    func signInWithPasskeyOnNextAppear() {
        pendingAutoPasskeySignIn = true
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if pendingAutoPasskeySignIn {
            pendingAutoPasskeySignIn = false
            // Scope to the prefilled email (set via prefill() before the handoff)
            // so the register-side "this email has a passkey" lands on the right
            // account; on cancel, drop to the password field.
            let email = (emailTextField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            passkeyConfirmedEmail = email.isEmpty ? nil : email
            performPasskeySignIn(email: email.isEmpty ? nil : email, preferImmediate: true, fallbackToPassword: true)
        } else {
            startFaceIDIfSetUp()
        }
    }

    /// Face ID starts on its own when the account last used on this phone
    /// has one (Wes, 2026-11-02: "they don't even need to tap"). Apple's
    /// sheet still asks for one Continue before it reads their face. Not
    /// right after a Log Out in this run (they may be switching accounts),
    /// and once per visit to the screen.
    private func startFaceIDIfSetUp() {
        guard !autoFaceIDTried, !AuthService.shared.loggedOutThisSession,
              let hint = lastSignIn, !isLoggingIn else { return }
        autoFaceIDTried = true
        let start = { [weak self] in
            guard let self, self.view.window != nil, self.presentedViewController == nil, !self.isLoggingIn else { return }
            AnalyticsService.shared.logEvent("login_auto_face_id", parameters: ["method": "\(hint.method)"])
            self.passkeyConfirmedEmail = hint.email
            self.performPasskeySignIn(email: hint.email, preferImmediate: true, fallbackToPassword: false)
        }
        if hint.method == .passkey {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: start)
        } else if let email = hint.email, !hint.isHiddenEmail {
            // Signed in another way last time, but may have set up Face ID since
            AuthService.shared.checkEmail(email) { result in
                guard case .success(let check) = result, check.hasPasskey else { return }
                DispatchQueue.main.async(execute: start)
            }
        }
    }

    @objc private func forgotPasswordTapped() {
        let passwordResetVC = PasswordResetViewController()
        navigationController?.pushViewController(passwordResetVC, animated: true)
    }

    @objc private func registerButtonTapped() {
        let registerVC = RegisterViewController()
        navigationController?.pushViewController(registerVC, animated: true)
    }

    /// Prefills the email field — used by the register screen's
    /// "Welcome back — sign in" path when the email already has an account.
    func prefill(email: String) {
        loadViewIfNeeded()
        emailTextField.text = email
        passwordTextField.text = ""
    }

    @objc private func togglePasswordVisibility() {
        passwordTextField.isSecureTextEntry.toggle()
        let imageName = passwordTextField.isSecureTextEntry ? "eye.slash.fill" : "eye.fill"
        togglePasswordButton.setImage(UIImage(systemName: imageName), for: .normal)
    }

    @objc private func appleSignInButtonTapped() {
        Logger.debug("🍎 Apple Sign-In button tapped in LoginViewController - Action triggered successfully!")
        proceedWithAppleSignIn()
    }

    private func proceedWithAppleSignIn() {
        Logger.debug("🍎 Proceeding with Apple Sign-In")
        isLoggingIn = true

        SocialAuthService.shared.signInWithApple(from: self) { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoggingIn = false

                switch result {
                case .success(let user):
                    Logger.debug("🍎 Successfully logged in with Apple: \(user.displayName)")
                    AnalyticsService.shared.trackLogin(method: "apple")
                case .failure(let error):
                    Logger.debug("🍎 Apple Sign-In Failed with error: \(error.localizedDescription)")

                    self?.showError(FriendlyError.message(for: error))
                }
            }
        }
    }

    @objc private func googleSignInButtonTapped() {
        Logger.debug("🔍 Google Sign-In button tapped in LoginViewController")
        // Preselect last time's Google account when it was a Google sign-in
        startGoogleSignIn(hint: lastSignIn?.method == .google ? lastSignIn?.email : nil)
    }

    private func startGoogleSignIn(hint: String?) {
        isLoggingIn = true
        SocialAuthService.shared.signInWithGoogle(from: self, loginHint: hint) { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoggingIn = false

                switch result {
                case .success(let user):
                    Logger.debug("🔍 Successfully logged in with Google: \(user.displayName)")
                    AnalyticsService.shared.trackLogin(method: "google")
                case .failure(let error):
                    Logger.debug("🔍 Google Sign-In failed with error: \(error.localizedDescription)")
                    self?.showError(FriendlyError.message(for: error))
                }
            }
        }
    }

    @objc private func facebookSignInButtonTapped() {
        isLoggingIn = true

        Logger.debug("📘 Facebook Sign-In button tapped in LoginViewController")

        SocialAuthService.shared.signInWithFacebook(from: self) { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoggingIn = false

                switch result {
                case .success(let user):
                    Logger.debug("📘 Successfully logged in with Facebook: \(user.displayName)")
                    AnalyticsService.shared.trackLogin(method: "facebook")
                case .failure(let error):
                    Logger.debug("📘 Facebook Sign-In failed with error: \(error.localizedDescription)")
                    self?.showError(FriendlyError.message(for: error))
                }
            }
        }
    }

    @objc private func dismissKeyboard() {
        view.endEditing(true)
    }

    // MARK: - Helper Methods
    /// The account that signed in most recently (any way), never an older
    /// account's saved password login (Wes, 2026-12-17)
    private func loadSavedEmail() {
        let saved = KeychainManager.shared.retrieveCredentials()
        let recent = AuthService.shared.lastSignIn?.email.flatMap { $0.isEmpty ? nil : $0 }
            ?? UserDefaults.standard.string(forKey: savedEmailKey)
        switch LoginEmailPrefill.choose(recentEmail: recent, savedEmail: saved?.email) {
        case .savedLogin:
            emailTextField.text = saved?.email
            passwordTextField.text = saved?.password
        case .email(let email):
            emailTextField.text = email
        case .none:
            break
        }
    }

    private func showEmailVerificationAlert(email: String) {
        AlertPresenter.showConfirmation(
            title: "Email Not Verified",
            message: "Please verify your email address before logging in. Check your inbox for the verification link sent to \(email).",
            confirmTitle: "Resend Email",
            from: self,
            onConfirm: { [weak self] in
                self?.resendVerificationEmail(email: email)
            }
        )
    }

    private func resendVerificationEmail(email: String) {
        AlertPresenter.showError(
            title: "Check Your Email",
            message: "A verification email was sent when you registered. Please check your inbox and spam folder for the verification link.",
            from: self
        )
    }

    // Note: Hide My Email (private relay) sign-ins are supported as of
    // 2026-08-06 — favcircles.com is registered with Apple for relay email
    // forwarding, and the backend no longer rejects relay addresses.
}

// MARK: - UITextFieldDelegate
extension LoginViewController: UITextFieldDelegate {
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField == emailTextField {
            passwordTextField.becomeFirstResponder()
        } else if textField == passwordTextField {
            dismissKeyboard()
            loginButtonTapped()
        }
        return true
    }
}
