import Foundation
import FirebaseAuth

// Authentication-related errors
enum AuthError: Error, LocalizedError, Equatable {
    case invalidCredentials
    case accountExists
    case accountNotFound
    case tokenExpired
    case networkError(Error)
    case emailNotVerified
    case invalidEmail
    case emailAlreadyInUse
    case weakPassword
    case userNotFound
    case unknown(String)
    
    var errorDescription: String? {
        switch self {
        case .invalidCredentials:
            return "Invalid email or password"
        case .accountExists:
            return "An account with this email already exists"
        case .accountNotFound:
            return "Account not found"
        case .tokenExpired:
            return "Your session has expired. Please log in again"
        case .networkError(let error):
            return "Network error: \(error.localizedDescription)"
        case .emailNotVerified:
            return "Please verify your email before logging in. Check your inbox for the verification link."
        case .invalidEmail:
            return "Please enter a valid email address"
        case .emailAlreadyInUse:
            return "An account with this email already exists"
        case .weakPassword:
            return "Password must be at least 6 characters"
        case .userNotFound:
            return "No account found with this email"
        case .unknown(let message):
            return message
        }
    }
    
    static func == (lhs: AuthError, rhs: AuthError) -> Bool {
        switch (lhs, rhs) {
        case (.invalidCredentials, .invalidCredentials),
             (.accountExists, .accountExists),
             (.accountNotFound, .accountNotFound),
             (.tokenExpired, .tokenExpired),
             (.emailNotVerified, .emailNotVerified),
             (.invalidEmail, .invalidEmail),
             (.emailAlreadyInUse, .emailAlreadyInUse),
             (.weakPassword, .weakPassword),
             (.userNotFound, .userNotFound):
            return true
        case (.networkError(let lhsError), .networkError(let rhsError)):
            return (lhsError as NSError) == (rhsError as NSError)
        case (.unknown(let lhsMsg), .unknown(let rhsMsg)):
            return lhsMsg == rhsMsg
        default:
            return false
        }
    }
}

// Authentication service
class AuthService {
    static let shared = AuthService()

    // Sign-in-time duplicate-account hint from the backend, held until the
    // home screen can prompt the user (consumed exactly once)
    private(set) var pendingDuplicateSuggestion: DuplicateSuggestion?

    func consumeDuplicateSuggestion() -> DuplicateSuggestion? {
        let suggestion = pendingDuplicateSuggestion
        pendingDuplicateSuggestion = nil
        return suggestion
    }

    // MARK: - Device-local duplicate-account guard

    private static let lastAccountKey = "lastAccountOnDevice"

    /// Remembers which account this device last authenticated as, so a
    /// different sign-in method creating a SECOND account can be caught.
    private func rememberAccountOnDevice(_ user: User) {
        // Another account's saved password login (Wes, 2026-12-17: an old
        // test account's email kept filling the login screen after every
        // sign-out; it lives in the keychain, which survives a reinstall)
        if let saved = KeychainManager.shared.retrieveCredentials(),
           let email = user.email?.lowercased(), !email.isEmpty,
           saved.email.lowercased() != email {
            KeychainManager.shared.deleteCredentials()
        }
        // This account's Settings → Data switches onto this phone (a reinstall, a new phone)
        AccountSwitches.sync()
        UserDefaults.standard.set([
            "id": user.id,
            "email": user.email ?? "",
            "displayName": user.displayName,
            // For the login screen's "Welcome back" after a logout (2026-11-01)
            "photo": user.profilePicture ?? "",
            "method": getAuthProvider() ?? "",
            "at": Date().timeIntervalSince1970
        ], forKey: Self.lastAccountKey)
    }

    /// The account last signed in on this phone (kept through logout), for
    /// the login screen's "Welcome back"
    var lastSignIn: LastSignInHint? {
        LastSignInHint(stored: UserDefaults.standard.dictionary(forKey: Self.lastAccountKey))
    }

    /// "Not you?" on the login screen, and account deletion
    func forgetLastSignIn() {
        UserDefaults.standard.removeObject(forKey: Self.lastAccountKey)
    }

    /// A brand-new account, on a phone that authenticated as a DIFFERENT
    /// account within the last two weeks, is almost certainly the same human
    /// twice (email signup then Apple sign-in). Returns a merge suggestion
    /// mirroring the server's shape so the existing home-screen prompt and
    /// AccountMergeViewController handle it unchanged.
    private func deviceLocalDuplicateHint(for user: User) -> DuplicateSuggestion? {
        guard let stored = UserDefaults.standard.dictionary(forKey: Self.lastAccountKey),
              let storedId = stored["id"] as? String,
              storedId != user.id,
              let at = stored["at"] as? TimeInterval,
              Date().timeIntervalSince1970 - at < 14 * 24 * 3600 else { return nil }

        // Only fire when THIS auth minted a fresh account — signing into a
        // long-standing second account is a choice, not an accident
        guard let created = user.createdAt, Date().timeIntervalSince(created) < 15 * 60 else { return nil }

        let email = (stored["email"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return DuplicateSuggestion(
            message: "This phone was signed into another FavCircles account recently.",
            suggestedAction: "merge",
            duplicateAccounts: [DuplicateAccountHint(
                id: storedId,
                email: email,
                displayName: stored["displayName"] as? String,
                matchType: "sameDevice",
                reason: "An account was created on this phone recently"
            )]
        )
    }
    
    private let keychainService = KeychainService.shared
    private let userDefaults = UserDefaults.standard
    private let tokenKey = "authToken"
    private let refreshTokenKey = "refreshToken"
    private let userIdKey = "userId"
    private let authProviderKey = "authProvider"
    
    // Authentication state
    private var _currentUser: User? {
        didSet {
            // A different account is now signed in (any way, the App Clip's
            // hand-off too): it's the one the login screen offers next time
            if let user = _currentUser, oldValue?.id != user.id { rememberAccountOnDevice(user) }
            // The "Me" tab and chips wear this person's face (MeAvatar)
            guard oldValue?.id != _currentUser?.id
                    || oldValue?.profilePicture != _currentUser?.profilePicture else { return }
            NotificationCenter.default.postOnMain(name: .meAvatarDidChange)
        }
    }
    
    // Public getter for current user
    var currentUser: User? {
        return _currentUser
    }
    
    // Update current user
    func updateCurrentUser(_ user: User) {
        _currentUser = user
        // Note: AuthManager removed - listeners notified via authStateListeners
    }

    /// After an account merge the person may be a different user than the
    /// one this phone signed in as (the new empty account was folded into
    /// the old one). Install the survivor's session so every following
    /// request, cache key and "is this me" check uses the surviving id.
    func adoptMergedSession(user: User, token: String?, expiresIn: Int?) {
        if let token {
            let expiration = expiresIn.map { Date().addingTimeInterval(TimeInterval($0)) }
            saveToken(token, expiration: expiration)
            APIService.shared.setAuthToken(token)
        }
        saveUserId(user.id)
        _currentUser = user
        rememberAccountOnDevice(user)
    }

    /// Keep the cached user's `following` list in sync after a follow/unfollow
    /// succeeds. Screens derive settled state from this cache (e.g. the
    /// notifications "Follow Back" button shows "✓ Following" only when
    /// currentUser.following contains the id) — before this helper, ten call
    /// sites POSTed follows without touching the cache, so buttons reverted to
    /// "Follow" after navigating away even though the follow stuck server-side.
    func recordFollowChange(userId: String, isFollowing: Bool) {
        guard let user = _currentUser else { return }
        var list = user.following ?? []
        if isFollowing {
            guard !list.contains(userId) else { return }
            list.append(userId)
        } else {
            guard list.contains(userId) else { return }
            list.removeAll { $0 == userId }
        }
        _currentUser = user.copy(following: list, followingCount: list.count)
    }
    
    // Auth state change listeners
    private var authStateListeners: [String: (Bool) -> Void] = [:]
    
    var isLoggedIn: Bool {
        let token = getToken()
        let loggedIn = token != nil
        Logger.debug("🔐 AuthService: isLoggedIn called, token exists: \(token != nil), returning: \(loggedIn)")
        return loggedIn
    }
    
    func isTokenExpired() -> Bool {
        return keychainService.isTokenExpired()
    }
    
    func shouldRefreshToken() -> Bool {
        guard let expiration = keychainService.getTokenExpiration() else {
            // If no expiration date, don't refresh
            return false
        }

        // Refresh if token expires in less than 5 minutes
        let timeUntilExpiration = expiration.timeIntervalSinceNow
        return timeUntilExpiration < 300 // 5 minutes
    }

    /// True only when the server definitively rejected the user's credentials or identity.
    /// Transport errors, timeouts, 5xx, and rate limits are NOT definitive — the session
    /// may still be valid, so callers must never clear tokens for those.
    static func isDefinitiveAuthFailure(_ error: Error) -> Bool {
        if let authError = error as? AuthError {
            switch authError {
            case .tokenExpired, .invalidCredentials, .userNotFound, .accountNotFound:
                return true
            default:
                return false
            }
        }
        if let apiError = error as? APIError {
            switch apiError {
            case .unauthorized:
                return true
            case .httpError(let code, _):
                // 4xx from an auth endpoint = the server understood the request
                // and rejected the credentials/token
                return (400...404).contains(code)
            default:
                return false
            }
        }
        // NSURLErrorDomain and anything unrecognized: assume transient
        return false
    }
    
    private init() {
        // Migrate existing tokens from UserDefaults to Keychain
        keychainService.migrateFromUserDefaults()
        
        // Load token from Keychain if available
        if let token = keychainService.getAuthToken() {
            APIService.shared.setAuthToken(token)
        }
        
        if let refreshToken = keychainService.getRefreshToken() {
            APIService.shared.setRefreshToken(refreshToken)
        }
    }
    
    // MARK: - Authentication Methods
    
    func register(email: String, password: String, displayName: String, zipcode: String? = nil, completion: @escaping (Result<User, Error>) -> Void) {
        var body: [String: Any] = [
            "email": email,
            "password": password,
            "displayName": displayName
        ]
        
        if let zipcode = zipcode {
            body["zipcode"] = zipcode
        }
        
        APIService.shared.request(
            endpoint: "auth/register",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            switch result {
            case .success(let response):
                // Brand-new account: queue the welcome carousel for first launch
                UserDefaults.standard.set(true, forKey: "pendingWelcomeCarousel")
                // A NEW account on this device must never inherit the previous
                // account's tour progress — the old reset was gated on a
                // previousUserId that is always nil after logout, which
                // permanently suppressed the tour on any reused device
                OnboardingManager.shared.resetForNewUser()
                self?.handleAuthResponse(response, completion: completion)
            case .failure(let error):
                let authError = self?.mapAPIErrorToAuthError(error, context: .register)
                completion(.failure(authError ?? error))
            }
        }
    }
    
    /// Requests a branded password reset email from our backend (sent via the
    /// FavCircles SMTP domain instead of Firebase's default sender, which
    /// tends to land in spam). Works for Google/Apple accounts too —
    /// completing the reset adds password login to the same account.
    func requestPasswordReset(email: String, completion: @escaping (Result<String, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/forgot-password",
            method: .post,
            body: ["email": email],
            requiresAuth: false
        ) { (result: Result<SimpleAPIResponse, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.message ?? "Reset link sent — check your email."))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func login(email: String, password: String, completion: @escaping (Result<User, Error>) -> Void) {
        let body: [String: Any] = [
            "email": email,
            "password": password
        ]
        
        APIService.shared.request(
            endpoint: "auth/login",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            switch result {
            case .success(let response):
                // Save auth provider as "email" for email/password login
                self?.saveAuthProvider("email")
                self?.handleAuthResponse(response, completion: completion)
            case .failure(let error):
                let authError = self?.mapAPIErrorToAuthError(error, context: .login)
                completion(.failure(authError ?? error))
            }
        }
    }
    
    func loginWithSocialProvider(provider: String, token: String, name: String? = nil, email: String? = nil, picture: String? = nil, completion: @escaping (Result<User, Error>) -> Void) {
        Logger.debug("🔐 AuthService.loginWithSocialProvider called with provider: \(provider)")
        Logger.debug("🔐 Profile data - name: \(name ?? "nil"), email: \(email ?? "nil"), picture: \(picture ?? "nil")")
        
        // Use different endpoints for different providers
        let endpoint: String
        var body: [String: Any] = [:]
        
        switch provider {
        case "linkedin":
            // LinkedIn uses authorization code exchange
            endpoint = "auth/linkedin"
            body["code"] = token // LinkedIn sends authorization code, not token
            if let name = name {
                body["name"] = name
            }
            if let email = email {
                body["email"] = email
            }
            if let picture = picture {
                body["picture"] = picture
            }
        default:
            // Other providers (Apple, Google, Facebook) use Firebase
            endpoint = "auth/firebase"
            body["idToken"] = token
            if let name = name {
                body["name"] = name
            }
            if let email = email {
                body["email"] = email
            }
            if let picture = picture {
                body["picture"] = picture
            }
        }
        
        APIService.shared.request(
            endpoint: endpoint,
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            Logger.debug("🔐 AuthService.loginWithSocialProvider API response received")
            
            switch result {
            case .success(let response):
                Logger.debug("🔐 Social login successful, handling auth response")
                // Brand-new account via Apple/Google: run the same first-
                // session onboarding (carousel → first-people sheet) that
                // email signups get. Server flag first; createdAt-age
                // fallback covers a backend that predates isNewUser.
                let createdSecondsAgo = response.user.createdAt.map { Date().timeIntervalSince($0) }
                if response.isNewUser ?? (createdSecondsAgo.map { $0 < 120 } ?? false) {
                    UserDefaults.standard.set(true, forKey: "pendingWelcomeCarousel")
                // A NEW account on this device must never inherit the previous
                // account's tour progress — the old reset was gated on a
                // previousUserId that is always nil after logout, which
                // permanently suppressed the tour on any reused device
                OnboardingManager.shared.resetForNewUser()
                }
                // Save the auth provider for session restoration
                self?.saveAuthProvider(provider)
                self?.handleAuthResponse(response, completion: completion)
            case .failure(let error):
                Logger.debug("🔐 Social login failed with error: \(error)")
                let authError = self?.mapAPIErrorToAuthError(error, context: .login)
                completion(.failure(authError ?? error))
            }
        }
    }
    
    // MARK: - Passkeys

    struct EmailCheckResult: Decodable {
        let success: Bool
        let exists: Bool
        let hasPasskey: Bool
        /// How the account signs in: "password", "google", "apple", "passkey"
        /// (nil from a backend older than 2026-11-01)
        let methods: [String]?
    }

    /// Pre-signup routing: does this email already have an account?
    func checkEmail(_ email: String, completion: @escaping (Result<EmailCheckResult, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/email-check",
            method: .post,
            body: ["email": email],
            requiresAuth: false
        ) { (result: Result<EmailCheckResult, APIError>) in
            DispatchQueue.main.async {
                completion(result.mapError { $0 as Error })
            }
        }
    }

    /// Finishes passkey signup by sending the attestation. Bad-signal ladder:
    /// if the create call fails on a network-class error AFTER the passkey
    /// exists on-device, quietly re-check the email — a lost response means
    /// the account WAS created, and the fresh credential can just sign in.
    func completePasskeyRegistration(email: String, body: [String: Any], completion: @escaping (Result<User, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/passkey/register-verify",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch result {
                case .success(let response):
                    UserDefaults.standard.set(true, forKey: "pendingWelcomeCarousel")
                // A NEW account on this device must never inherit the previous
                // account's tour progress — the old reset was gated on a
                // previousUserId that is always nil after logout, which
                // permanently suppressed the tour on any reused device
                OnboardingManager.shared.resetForNewUser()
                    self.saveAuthProvider("passkey")
                    self.handleAuthResponse(response, completion: completion)
                case .failure(let error):
                    if self.isNetworkClassError(error) {
                        // Lost-response recovery: did the server actually create it?
                        self.checkEmail(email) { checkResult in
                            if case .success(let check) = checkResult, check.exists, check.hasPasskey {
                                Logger.info("🔑 Passkey signup response was lost but account exists — signing in")
                                UserDefaults.standard.set(true, forKey: "pendingWelcomeCarousel")
                // A NEW account on this device must never inherit the previous
                // account's tour progress — the old reset was gated on a
                // previousUserId that is always nil after logout, which
                // permanently suppressed the tour on any reused device
                OnboardingManager.shared.resetForNewUser()
                                PasskeyAuthService.shared.signInWithPasskey(presentationAnchor: nil, completion: completion)
                            } else {
                                completion(.failure(error))
                            }
                        }
                    } else {
                        completion(.failure(self.mapPasskeyAPIError(error)))
                    }
                }
            }
        }
    }

    /// Finishes passkey sign-in by sending the assertion.
    func completePasskeyLogin(body: [String: Any], completion: @escaping (Result<User, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/passkey/login-verify",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            DispatchQueue.main.async {
                switch result {
                case .success(let response):
                    self?.saveAuthProvider("passkey")
                    self?.handleAuthResponse(response, completion: completion)
                case .failure(let error):
                    completion(.failure(self?.mapPasskeyAPIError(error) ?? error))
                }
            }
        }
    }

    /// 409 on passkey endpoints = account exists (same code the register
    /// screen already knows how to show as "Welcome back")
    func mapPasskeyAPIError(_ error: APIError) -> Error {
        if case .httpError(409, _) = error { return AuthError.accountExists }
        return error
    }

    private func isNetworkClassError(_ error: APIError) -> Bool {
        switch error {
        case .noInternet, .requestFailed, .invalidResponse:
            return true
        default:
            return false
        }
    }

    func refreshToken(completion: @escaping (Result<Void, Error>) -> Void) {
        guard let refreshToken = keychainService.getRefreshToken() else {
            completion(.failure(AuthError.tokenExpired))
            return
        }
        
        let body: [String: Any] = [
            "refreshToken": refreshToken
        ]
        
        APIService.shared.request(
            endpoint: "auth/refresh-token",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<RefreshTokenResponse, APIError>) in
            switch result {
            case .success(let response):
                if let token = response.token {
                    // Save the new expiration too — otherwise the old (possibly past)
                    // expiration date sticks around and the app keeps treating the
                    // fresh token as expired, forcing users back to the login screen.
                    let expiresIn = response.expiresIn ?? Constants.Auth.defaultTokenLifetime
                    let expiration = Date().addingTimeInterval(TimeInterval(expiresIn))
                    self?.saveToken(token, expiration: expiration)
                    APIService.shared.setAuthToken(token)
                    completion(.success(()))
                } else {
                    completion(.failure(AuthError.tokenExpired))
                }
            case .failure(let error):
                let authError = self?.mapAPIErrorToAuthError(error, context: .refreshToken)
                completion(.failure(authError ?? error))
            }
        }
    }
    
    /// They tapped Log Out in this run of the app: the login screen doesn't
    /// start Face ID on its own (they may be switching accounts). A fresh
    /// launch clears it.
    private(set) var loggedOutThisSession = false

    func logout(completion: ((Bool) -> Void)? = nil) {
        loggedOutThisSession = true
        NextStepService.shared.reset()
        DeltaSync.clearAll()
        ScreenSnapshot.clearAll()
        // The next account on this phone must report its own push permission
        UserDefaults.standard.removeObject(forKey: "lastReportedPushStatus")
        // …and never gets this account's "set up Face ID" offer (2026-11-07)
        UserDefaults.standard.removeObject(forKey: "pendingPasskeyOfferEmail")
        AccountSafetyPrompt.done()
        // …and its own analytics / crash-report identity
        AnalyticsService.shared.setUserId(nil)
        // Handle notifications cleanup
        NotificationService.shared.handleUserLogout()
        
        // Clear all cached data from various services
        PreloadManager.shared.clearPreloadedData()
        CategoryService.shared.clearCache()
        
        // Clear MessagingManager cached data
        MessagingManager.shared.clearCache()
        
        // Clear NetworkManager cached data
        NetworkManager.shared.clearCache()

        // One account's Inner Circle must never be visible to the next
        InnerCircleManager.shared.clear()
        
        // Clear ImageService cache
        ImageService.shared.clearCache()

        // Saved places are personal data — pull them out of system search
        SpotlightIndexService.shared.clearIndex()

        // And out of the home-screen widget's snapshot
        WidgetSnapshotService.shared.clearOnLogout()

        // Clear app-specific UserDefaults
        clearAppUserDefaults()
        
        // Attempt to notify server about logout
        APIService.shared.request(
            endpoint: "auth/logout",
            method: .post,
            requiresAuth: true
        ) { [weak self] (result: Result<EmptyResponse, APIError>) in
            // Regardless of server response, clear local tokens
            self?.clearLocalAuth()
            
            // Sign out from Google
            SocialAuthService.shared.signOutFromGoogle { _ in
                // Notify auth state change
                self?.notifyAuthStateChange(isLoggedIn: false)
                
                completion?(true)
            }
        }
    }
    
    func fetchCurrentUser(completion: @escaping (Result<User, Error>) -> Void) {
        // If we already have the current user cached and it's from the current session, return it
        if let currentUser = _currentUser, getUserId() == currentUser.id {
            Logger.debug("🔐 Returning cached current user: \(currentUser.displayName)")
            completion(.success(currentUser))
            return
        }
        
        // Otherwise fetch from the API
        guard let userId = getUserId() else {
            Logger.debug("🔐 No user ID found, cannot fetch current user")
            completion(.failure(AuthError.tokenExpired))
            return
        }
        
        Logger.debug("🔐 Fetching current user with ID: \(userId)")
        
        // Use the specific user endpoint instead of /me endpoint which seems to have issues
        APIService.shared.request(
            endpoint: "users/\(userId)",
            method: .get,
            requiresAuth: true
        ) { [weak self] (result: Result<UserResponse, APIError>) in
            switch result {
            case .success(let response):
                Logger.debug("🔐 Successfully fetched current user: \(response.user.displayName)")
                self?._currentUser = response.user
                // Account-level toggle → device-local gate for the nearby check-in banner
                ProximityNotificationScheduler.isEnabled = response.user.notificationPreferences?.locationPrompts ?? true
                completion(.success(response.user))
            case .failure(let error):
                Logger.debug("🔐 Failed to fetch current user: \(error)")
                
                // If user not found (404), clear the invalid session
                if case .httpError(404, _) = error {
                    Logger.debug("🔐 User not found (404) - clearing invalid session")
                    self?.clearLocalAuth()
                    self?.notifyAuthStateChange(isLoggedIn: false)
                    completion(.failure(AuthError.userNotFound))
                } else {
                    let authError = self?.mapAPIErrorToAuthError(error, context: .fetchUser)
                    completion(.failure(authError ?? error))
                }
            }
        }
    }
    
    // MARK: - Email Verification Methods
    
    func sendVerificationEmail(completion: @escaping (Result<Void, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/send-verification-email",
            method: .post,
            requiresAuth: true
        ) { (result: Result<EmptyResponse, APIError>) in
            switch result {
            case .success(_):
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func checkEmailVerificationStatus(completion: @escaping (Result<Bool, Error>) -> Void) {
        APIService.shared.request(
            endpoint: "auth/verification-status",
            method: .get,
            requiresAuth: true
        ) { (result: Result<VerificationStatusResponse, APIError>) in
            switch result {
            case .success(let response):
                completion(.success(response.isVerified))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    // MARK: - Firebase Integration
    
    func syncFirebaseUser(idToken: String, userData: [String: Any], completion: @escaping (Result<User, Error>) -> Void) {
        var body = userData
        body["firebaseIdToken"] = idToken
        
        APIService.shared.request(
            endpoint: "auth/firebase/sync",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            switch result {
            case .success(let response):
                self?.handleAuthResponse(response) { _ in }
                self?.saveAuthProvider("firebase")
                completion(.success(response.user))
                
            case .failure(let error):
                let authError = self?.mapAPIErrorToAuthError(error, context: .login) ?? .unknown("Unknown error")
                completion(.failure(authError))
            }
        }
    }
    
    func verifyFirebaseToken(_ token: String, completion: @escaping (Result<User, Error>) -> Void) {
        let body: [String: Any] = ["firebaseIdToken": token]
        
        APIService.shared.request(
            endpoint: "auth/firebase/verify",
            method: .post,
            body: body,
            requiresAuth: false
        ) { [weak self] (result: Result<AuthResponse, APIError>) in
            switch result {
            case .success(let response):
                self?.handleAuthResponse(response) { _ in }
                self?.saveAuthProvider("firebase")
                completion(.success(response.user))
                
            case .failure(let error):
                let authError = self?.mapAPIErrorToAuthError(error, context: .login) ?? .unknown("Unknown error")
                completion(.failure(authError))
            }
        }
    }
    
    // MARK: - Helper Methods
    
    private func handleAuthResponse(_ response: AuthResponse, completion: @escaping (Result<User, Error>) -> Void) {
        Logger.debug("🔐 handleAuthResponse called, success: \(response.success)")

        if response.success {
            // Stash any duplicate-account hint; the home screen surfaces it
            // once after login (an alert here would be lost in the root swap)
            if let suggestion = response.duplicateSuggestion, !suggestion.duplicateAccounts.isEmpty {
                pendingDuplicateSuggestion = suggestion
            } else if let local = deviceLocalDuplicateHint(for: response.user) {
                // Server-side detection can't see the strongest signal we
                // have: THIS phone signed into a different account minutes
                // ago. Catches the email-signup-then-Apple-sign-in double
                // account (relay emails defeat every server-side heuristic).
                pendingDuplicateSuggestion = local
            }
            rememberAccountOnDevice(response.user)
            // Any sign-in that wasn't Face ID: offer to set it up once Home has
            // settled (ReauthCoordinator.offerPasskeySetupIfPending), so next
            // time is one glance (Wes, 2026-11-01; it used to follow only a
            // password sign-in, so Google and Apple users never saw it)
            let brandNew = response.isNewUser == true
                || (response.user.createdAt.map { Date().timeIntervalSince($0) < 600 } ?? false)
            if !brandNew, getAuthProvider() != "passkey", let email = response.user.email, !email.isEmpty {
                UserDefaults.standard.set(email, forKey: "pendingPasskeyOfferEmail")
            }

            // Check if this is a different user than the last one
            let previousUserId = getUserId()
            let isNewUser = previousUserId != response.user.id
            
            if isNewUser && previousUserId != nil {
                Logger.debug("🔐 Different user detected - resetting onboarding state")
                // Reset onboarding state for the new user
                OnboardingManager.shared.resetForNewUser()
            }
            
            // Track analytics
            AnalyticsService.shared.setUserId(response.user.id)
            
            // Save tokens with expiration
            let expiration: Date?
            if let expiresIn = response.expiresIn {
                expiration = Date().addingTimeInterval(TimeInterval(expiresIn))
            } else {
                // Backend JWTs live for 30 days (JWT_EXPIRE=30d); assuming 24 hours
                // here used to force users back to the login screen every day.
                expiration = Date().addingTimeInterval(TimeInterval(Constants.Auth.defaultTokenLifetime))
            }
            saveToken(response.token, expiration: expiration)
            Logger.debug("🔐 Token saved with expiration: \(expiration?.description ?? "none")")
            
            if let refreshToken = response.refreshToken {
                saveRefreshToken(refreshToken)
                APIService.shared.setRefreshToken(refreshToken)
                Logger.debug("🔐 Refresh token saved")
            }
            saveUserId(response.user.id)
            Logger.debug("🔐 User ID saved: \(response.user.id)")
            
            // Set token in API service
            APIService.shared.setAuthToken(response.token)
            
            // Save current user
            self._currentUser = response.user
            Logger.debug("🔐 Current user set: \(response.user.displayName)")
            
            // Handle notifications setup for logged in user
            NotificationService.shared.handleUserLogin()
            
            // Notify auth state change
            Logger.debug("🔐 About to notify auth state change - isLoggedIn: true")
            notifyAuthStateChange(isLoggedIn: true)
            
            // Register device token if available
            if let savedToken = UserDefaults.standard.string(forKey: "FCMToken") {
                Logger.debug("🔐 Found saved FCM token, registering with backend")
                NotificationService.shared.registerDeviceToken(savedToken)
            } else {
                Logger.debug("🔐 No saved FCM token found")
            }
            
            // Refresh subscription status now that we're authenticated.
            // SubscriptionManager.initialize() only runs at app launch, so a user who
            // logs in after launch would otherwise appear as a free user until restart.
            Task {
                await SubscriptionManager.shared.initialize()
            }

            // Check for deferred promoted purchase
            Task { @MainActor in
                if StoreKitObserver.shared.hasDeferredPurchase {
                    Logger.debug("💎 Resuming deferred promoted purchase after login")
                    try? await Task.sleep(nanoseconds: 1_000_000_000) // 1 second delay
                    StoreKitObserver.shared.resumeDeferredPurchase()
                }
            }
            
            completion(.success(response.user))
        } else {
            Logger.debug("🔐 Auth response not successful")
            completion(.failure(AuthError.unknown("Authentication failed")))
        }
    }
    
    private func clearLocalAuth() {
        clearToken()
        clearRefreshToken()
        clearUserId()
        clearAuthProvider()
        _currentUser = nil
        LocationService.shared.clearPersistedFix()
        APIService.shared.clearTokens()
    }
    
    // Public method to handle token expiration from APIService
    func handleTokenExpired() {
        Logger.debug("🔐 AuthService: Handling token expiration - logging out user")
        clearLocalAuth()
        notifyAuthStateChange(isLoggedIn: false)
    }
    
    // MARK: - Auth State Listener
    
    func addAuthStateListener(id: String, listener: @escaping (Bool) -> Void) {
        authStateListeners[id] = listener
        // Immediately notify with current state
        listener(isLoggedIn)
    }
    
    func removeAuthStateListener(id: String) {
        authStateListeners.removeValue(forKey: id)
    }
    
    private func notifyAuthStateChange(isLoggedIn: Bool) {
        Logger.debug("🔐 notifyAuthStateChange called with isLoggedIn: \(isLoggedIn)")
        Logger.debug("🔐 Number of auth listeners: \(authStateListeners.count)")
        
        DispatchQueue.main.async {
            for (id, listener) in self.authStateListeners {
                Logger.debug("🔐 Notifying listener: \(id)")
                listener(isLoggedIn)
            }
        }
    }
    
    // MARK: - Token Management
    
    private func saveToken(_ token: String, expiration: Date? = nil) {
        keychainService.saveAuthToken(token, expiration: expiration)
    }
    
    func getToken() -> String? {
        let token = keychainService.getAuthToken()
        // Removed verbose logging - this method is called very frequently
        return token
    }
    
    private func clearToken() {
        keychainService.clearAllTokens()
    }
    
    private func saveRefreshToken(_ token: String) {
        keychainService.saveRefreshToken(token)
    }
    
    private func clearRefreshToken() {
        keychainService.clearAllTokens()
    }
    
    private func saveUserId(_ userId: String) {
        keychainService.saveUserId(userId)
    }
    
    func getUserId() -> String? {
        let userId = keychainService.getUserId()
        // Removed verbose logging - this method is called very frequently
        return userId
    }
    
    private func clearUserId() {
        keychainService.clearAllTokens()
    }
    
    private func clearAppUserDefaults() {
        // Clear all app-specific UserDefaults that might contain user data
        let userDefaultsKeys = [
            "pendingDeepLink",
            "pendingConnectionInvite",
            "linkedInAuthState",
            "lastSuggestionsViewedTimestamp",
            "notificationPromptLastShown",
            "hasSeenTutorial",
            "hasCompletedOnboarding"
        ]
        
        for key in userDefaultsKeys {
            UserDefaults.standard.removeObject(forKey: key)
        }

        // Clear per-user remembered add-place circles (keys are user-suffixed)
        for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix("lastUsedCircleId_") {
            UserDefaults.standard.removeObject(forKey: key)
        }

        // Clear NetworkManager's pending connection invite
        NetworkManager.clearPendingConnectionInvite()

        // Tour/onboarding progress is per-account, not per-device — clearing
        // here (logout) plus the reset at signup covers both directions of
        // account switching on one phone
        OnboardingManager.shared.resetForNewUser()

        Logger.debug("🧹 AuthService: Cleared app-specific UserDefaults")
    }
    
    func saveAuthProvider(_ provider: String) {
        keychainService.saveAuthProvider(provider)
    }
    
    func getAuthProvider() -> String? {
        return keychainService.getAuthProvider()
    }
    
    private func clearAuthProvider() {
        keychainService.clearAllTokens()
    }
    
    // MARK: - Error Mapping
    
    private enum AuthContext {
        case login
        case register
        case refreshToken
        case fetchUser
    }
    
    private func mapAPIErrorToAuthError(_ error: APIError, context: AuthContext) -> AuthError {
        switch error {
        case .httpError(let statusCode, let data):
            // A 4xx from the refresh endpoint is always a definitive rejection of
            // the token - map it to a definitive AuthError regardless of whether
            // the body decodes, so isDefinitiveAuthFailure classifies it correctly
            if context == .refreshToken && (400...404).contains(statusCode) {
                return .tokenExpired
            }

            // Registering on an email that already has an account: the server
            // answers 409 ACCOUNT_EXISTS (it no longer silently takes the
            // account over). Distinct case so the register screen can offer
            // "Welcome back — sign in" instead of a dead-end error.
            if context == .register && statusCode == 409 {
                return .accountExists
            }

            // Parse error message from response data if available — via
            // serverMessage so both {"message"} and {"error"} shapes work
            // (the auth backend uses the "error" key, which the old
            // ErrorResponse-only decode silently missed)
            if let serverMessage = error.serverMessage {
                let lowered = serverMessage.lowercased()

                // Check for email verification error
                if lowered.contains("email") && lowered.contains("verif") {
                    return .emailNotVerified
                }

                switch statusCode {
                case 400:
                    // Prefer detailed validation errors when the body decodes
                    // as the structured shape; else the plain server message
                    if let data = data, let errorResponse = try? JSONDecoder().decode(ErrorResponse.self, from: data) {
                        return .unknown(errorResponse.allErrorMessages)
                    }
                    return .unknown(serverMessage)
                case 401:
                    return .invalidCredentials
                case 403:
                    // Could be email not verified
                    if context == .login {
                        return .emailNotVerified
                    }
                    return .unknown(serverMessage)
                case 409:
                    if context == .register {
                        return .accountExists
                    }
                    return .unknown(serverMessage)
                case 404:
                    return .accountNotFound
                case 500:
                    // Check if it's a server configuration error
                    if lowered.contains("server configuration") {
                        return .unknown("Server configuration error. Please try again later.")
                    }
                    return .unknown("Server error: \(serverMessage)")
                default:
                    return .unknown(serverMessage)
                }
            }
            return .unknown(error.localizedDescription)
            
        case .unauthorized:
            return .tokenExpired
            
        case .noInternet, .requestFailed, .invalidURL, .invalidResponse, .decodingFailed, .duplicateRequest:
            return .networkError(error)
            
        case .rateLimited(let retryAfter):
            if let retryAfter = retryAfter {
                return .unknown("Too many requests. Please try again in \(Int(retryAfter)) seconds")
            }
            return .unknown("Too many requests. Please try again in a moment")
            
        case .serverError, .unknown, .processingFailed, .processingTimeout:
            return .unknown(error.localizedDescription)
        }
    }
}

// MARK: - Response Models

struct AuthResponse: Decodable {
    let success: Bool
    let token: String
    let refreshToken: String?
    let user: User
    let expiresIn: Int? // Token expiration in seconds
    let duplicateSuggestion: DuplicateSuggestion? // Possible other account of this user
    let isNewUser: Bool? // Social auth: this sign-in CREATED the account
}

// The backend's sign-in-time hint that this person may have another account
// (same display name, or their email appears on another account's alternates)
struct DuplicateSuggestion: Decodable {
    let message: String
    let suggestedAction: String?
    let duplicateAccounts: [DuplicateAccountHint]
}

struct DuplicateAccountHint: Decodable {
    let id: String
    let email: String?
    let displayName: String?
    let matchType: String?
    let reason: String?
}

struct UserResponse: Decodable {
    let success: Bool
    let user: User
}

// ErrorResponse moved to Models/ErrorResponse.swift for shared use


struct VerificationStatusResponse: Decodable {
    let success: Bool
    let isVerified: Bool
}