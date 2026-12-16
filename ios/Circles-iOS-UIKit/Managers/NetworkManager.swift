import Foundation

/// Why an invite link couldn't be acted on. Typed so callers can phrase the
/// message themselves — the previous NSErrors forced `SceneDelegate` to
/// pattern-match `localizedDescription`, which recognised exactly one case and
/// reported every other one as "Failed to send connection request" even though
/// nothing was ever sent.
enum ConnectionInviteError: LocalizedError {
    /// The link belongs to the signed-in user — they tapped their own invite.
    case ownInviteLink
    case alreadyConnected
    case requestPending

    var errorDescription: String? {
        switch self {
        case .ownInviteLink: return "Cannot connect to yourself"
        case .alreadyConnected: return "Already connected to this user"
        case .requestPending: return "Connection request already pending"
        }
    }
}

class NetworkManager {
    static let shared = NetworkManager()
    
    private(set) var connections: [Connection] = []
    private(set) var pendingConnections: [Connection] = []
    private(set) var sharedCircles: [CircleShare] = []
    private(set) var editableCirclesFromOthers: [Circle] = []
    private(set) var isLoading = false

    /// Cold start from the launch cache: hands the cached connections over
    /// before home is built, so the people row paints them at once instead
    /// of a spinner until the network answers (it read only this, and only
    /// the second, rebuilt home used to find it filled). Never overwrites a
    /// fresher list.
    func seedConnectionsFromLaunchCache(_ cached: [Connection]) {
        guard connections.isEmpty, !cached.isEmpty else { return }
        connections = cached
    }
    private(set) var error: String?

    /// Everyone the current user FOLLOWS (superset of connections in practice
    /// — accepting a connection auto-follows both ways). Feeds the map's
    /// people filter so followed non-connections are pickable too.
    private(set) var followingUsers: [User] = []
    private var isLoadingFollowing = false

    private let apiService = APIService.shared
    private var authObserverId = "NetworkManager"

    /// Refreshes the followed-users cache. Completion always fires on main;
    /// on failure the previous cache is kept.
    func loadFollowingUsers(completion: (() -> Void)? = nil) {
        guard !isLoadingFollowing else {
            DispatchQueue.main.async { completion?() }
            return
        }
        isLoadingFollowing = true
        UserService.shared.getFollowing { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoadingFollowing = false
                if case .success(let users) = result {
                    self?.followingUsers = users
                }
                completion?()
            }
        }
    }
    
    // MARK: - Helper Methods
    
    /// Helper function to create a type-safe completion handler for API requests
    private func createAPICompletion<T>(_ completion: @escaping (Result<T, Error>) -> Void) -> (Result<T, APIError>) -> Void {
        return { [weak self] result in
            guard let self = self else { return }
            
            switch result {
            case .success(let response):
                completion(.success(response))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    private init() {
        // Defer setup until Firebase is configured
    }
    
    func configure() {
        setupAuthListener()
    }
    
    private func setupAuthListener() {
        // Listen for authentication changes
        AuthService.shared.addAuthStateListener(id: authObserverId) { [weak self] isAuthenticated in
            if isAuthenticated {
                // Add a small delay to avoid duplicate request blocking
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    // A launch iOS made in the background loads nothing
                    // until someone opens the app
                    guard AppPresence.shared.isOnScreen else {
                        self?.loadPendingOnScreen = true
                        return
                    }
                    self?.loadNetworkData()
                }
            } else {
                self?.loadPendingOnScreen = false
                self?.clearData()
            }
        }
        // A connection was made, accepted or removed: the kept answer is
        // old. Registered at launch, before any screen listens for the same
        // notification and reloads.
        NotificationCenter.default.addObserver(forName: .connectionsChanged, object: nil, queue: nil) { [weak self] _ in
            // In the poster's own turn when that is the main thread, so it
            // lands before the screens' reloads
            if Thread.isMainThread { self?.connectionsLoad.invalidate() }
            else { DispatchQueue.main.async { self?.connectionsLoad.invalidate() } }
        }
        NotificationCenter.default.addObserver(forName: .appCameOnScreen, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.loadPendingOnScreen else { return }
            self.loadPendingOnScreen = false
            self.loadNetworkData()
        }
    }

    /// Signed in while off screen: `loadNetworkData` waits for the arrival
    private var loadPendingOnScreen = false

    /// A push said the connections changed. On screen: reload now. Off
    /// screen (iOS woke the app in the background): on the next arrival.
    func loadConnectionsWhenOnScreen() {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.loadConnectionsWhenOnScreen() }
            return
        }
        connectionsLoad.invalidate()
        if AppPresence.shared.isOnScreen { loadConnections() } else { loadPendingOnScreen = true }
    }

    /// `GET connections`. A launch asked 3-4 times in a row (sign-in, the
    /// preload, Home, the people row; capacity audit 2026-12-16): callers
    /// that pass `mayReuse` share one answer for `RefreshPacing.launchReuse`.
    private let connectionsLoad = RecentLoad<ConnectionsResponse>()

    private func requestConnections(mayReuse: Bool, completion: @escaping (Result<ConnectionsResponse, Error>) -> Void) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.requestConnections(mayReuse: mayReuse, completion: completion) }
            return
        }
        connectionsLoad.load(mayReuse: mayReuse, fetch: { [apiService] done in
            apiService.request(endpoint: "connections", method: .get, requiresAuth: true) { (result: Result<ConnectionsResponse, APIError>) in
                done(result.mapError { $0 as Error })
            }
        }, completion: completion)
    }
    
    // MARK: - Data Loading
    
    func loadNetworkData() {
        loadConnections(reuseRecent: true)
        loadSharedCircles()
    }
    
    // MARK: - Get Connections as Users
    
    /// Every person you have a connection record with — accepted *and* pending,
    /// in both directions — flattened into `User`s that carry their own
    /// connection state.
    ///
    /// `getConnections` below returns accepted connections only and hands back
    /// the bare nested user, losing `connectionId` and which way a pending
    /// request points. Callers then had to go hunting for that id afterwards.
    /// Stamping it here means a row can accept, decline or cancel immediately.
    func fetchConnectionUsers(completion: @escaping (Result<[User], Error>) -> Void) {
        let currentUserId = AuthService.shared.getUserId() ?? ""

        requestConnections(mayReuse: false) { [weak self] (result: Result<ConnectionsResponse, Error>) in
            switch result {
            case .success(let response):
                let users: [User] = response.connections.compactMap { connection in
                    guard let user = connection.connectedUser else { return nil }
                    // Skip self-connections, which legacy data still contains.
                    guard user.id != currentUserId else { return nil }

                    let status: String
                    switch connection.status {
                    case .accepted: status = "accepted"
                    case .pending: status = "pending"
                    default: return nil
                    }

                    // A pending request is incoming when someone else
                    // initiated it — i.e. we are the connected-to party.
                    let direction = connection.connectedUserId == currentUserId ? "incoming" : "outgoing"

                    var copied = user.copy(
                        connectionStatus: status,
                        connectionDirection: status == "pending" ? direction : nil,
                        connectionId: connection.id
                    )
                    // For "Newest" in My People: when you two connected
                    copied.connectedAt = connection.acceptedAt ?? connection.createdAt
                    return copied
                }

                self?.connections = response.connections.filter { $0.status == .accepted }
                completion(.success(users))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    func getConnections(completion: @escaping (Result<[User], Error>) -> Void) {
        // If connections are already loaded, return them
        if !connections.isEmpty {
            let users = connections.compactMap { $0.connectedUser }
            completion(.success(users))
            return
        }
        
        // Otherwise, load connections first
        requestConnections(mayReuse: false) { (result: Result<ConnectionsResponse, Error>) in
            switch result {
            case .success(let response):
                let acceptedConnections = response.connections.filter { $0.status == .accepted }
                let users = acceptedConnections.compactMap { $0.connectedUser }
                self.connections = acceptedConnections
                completion(.success(users))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    /// completion fires on the main queue after connections state is updated,
    /// on BOTH outcomes — the first-session onboarding chain uses it to know
    /// when pendingConnections is trustworthy.
    ///
    /// `reuseRecent`: a launch caller (sign-in, Home's first load) that
    /// takes the answer another launch caller just got instead of asking
    /// again. Anything the person did asks the server.
    func loadConnections(reuseRecent: Bool = false, completion: (() -> Void)? = nil) {
        isLoading = true
        // Have the signed invite ready before anyone taps Share / shows a QR
        if myInviteToken == nil { refreshInviteToken() }

        requestConnections(mayReuse: reuseRecent) { (result: Result<ConnectionsResponse, Error>) in
            DispatchQueue.main.async(flags: .barrier) {
                self.isLoading = false
                
                switch result {
                case .success(let response):
                    let connections = response.connections
                    
                    // Filter out invalid self-connections (where current user is connected to themselves)
                    let currentUserId = AuthService.shared.getUserId() ?? ""
                    let validConnections = connections.filter { connection in
                        // A self-connection is when both userId and connectedUserId are the current user
                        let isSelfConnection = (connection.userId == currentUserId && connection.connectedUserId == currentUserId)
                        
                        if isSelfConnection {
                            Logger.debug("⚠️ NetworkManager.loadConnections: Filtering out invalid self-connection: \(connection.id)")
                            Logger.debug("   userId: \(connection.userId)")
                            Logger.debug("   connectedUserId: \(connection.connectedUserId)")
                            Logger.debug("   currentUserId: \(currentUserId)")
                            Logger.debug("   connectedUser: \(connection.connectedUser?.displayName ?? "nil") (\(connection.connectedUser?.email ?? "nil"))")
                        } else {
                            // Log valid connections for debugging
                            let otherUserId = connection.otherUserId(currentUserId: currentUserId)
                            Logger.debug("✅ NetworkManager.loadConnections: Valid connection \(connection.id) to user \(otherUserId)")
                            Logger.debug("   connectedUser: \(connection.connectedUser?.displayName ?? "nil") (\(connection.connectedUser?.email ?? "nil"))")
                            Logger.debug("   status: \(connection.status.rawValue)")
                        }
                        return !isSelfConnection
                    }
                    
                    self.connections = validConnections.filter { $0.status == .accepted }
                    self.pendingConnections = validConnections.filter { $0.status == .pending }
                    // Someone asked to connect, and they only hear from
                    // stores: ask once whether friends count too
                    if let incoming = self.pendingConnections.first(where: { $0.connectedUserId == currentUserId }) {
                        NotificationScopeStore.shared.consider(.friendRequest, name: incoming.connectedUser?.displayName)
                    }
                    
                    Logger.debug("🔍 NetworkManager: Loaded connections - accepted: \(self.connections.count), pending: \(self.pendingConnections.count)")
                    
                    // Post notification after data is loaded
                    NotificationCenter.default.post(
                        name: .pendingConnectionsCountChanged,
                        object: nil
                    )
                    
                    // Post notification for all connections loaded
                    NotificationCenter.default.post(
                        name: .connectionsLoaded,
                        object: nil
                    )
                case .failure(let error):
                    Logger.debug("❌ NetworkManager: Failed to load connections: \(error)")
                    self.error = error.localizedDescription
                    // Clear pending connections on error to reset badge
                    self.pendingConnections = []
                    NotificationCenter.default.post(
                        name: .pendingConnectionsCountChanged,
                        object: nil
                    )
                }
                completion?()
            }
        }
    }
    
    func loadSharedCircles() {
        apiService.request(
            endpoint: "network/shared-circles",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<CircleSharesResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        // Handle both old format (shares) and new format (data)
                        if !response.shares.isEmpty {
                            self.sharedCircles = response.shares
                        } else if let circlesData = response.data {
                            // Convert circles to shares if needed
                            Logger.debug("✅ Loaded \(circlesData.count) shared circles")
                        }
                    case .failure(let error):
                        self.error = error.localizedDescription
                    }
                }
            }
        )
        
        // Also load editable circles from others
        loadEditableCirclesFromOthers()
    }
    
    func loadEditableCirclesFromOthers() {
        struct EditableCirclesResponse: Codable {
            let success: Bool
            let data: [Circle]
        }
        
        apiService.request(
            endpoint: "network/circles-shared-with-me",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EditableCirclesResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        self.editableCirclesFromOthers = response.data
                        Logger.debug("✅ Loaded \(response.data.count) editable circles from others")
                    case .failure(let error):
                        self.error = error.localizedDescription
                        Logger.debug("❌ Failed to load editable circles from others: \(error)")
                    }
                }
            }
        )
    }
    
    // MARK: - Connection Management
    
    func generateConnectionInviteLink() -> String {
        guard let userId = AuthService.shared.getUserId() else {
            Logger.debug("🔗 NetworkManager: No user ID available for invite link")
            return ""
        }
        
        Logger.debug("🔗 NetworkManager: Generating connection invite link")
        Logger.debug("🔗 NetworkManager: Current user ID from AuthService: \(userId)")
        Logger.debug("🔗 NetworkManager: Current user from AuthService: \(AuthService.shared.currentUser?.id ?? "nil")")
        
        // Parse the user ID to ensure we use simple format in the link
        var simpleUserId = userId
        if userId.contains(".") {
            let components = userId.components(separatedBy: ".")
            if components.count >= 2 {
                simpleUserId = components[1] // Extract the Firebase UID part
                Logger.debug("🔗 NetworkManager: Extracted simple ID \(simpleUserId) from complex ID \(userId)")
            }
        }
        
        // Create the deep link URL with the simple user ID
        let inviteLink = "circles://connect/\(simpleUserId)"
        Logger.debug("🔗 NetworkManager: Generated invite link: \(inviteLink)")
        
        return inviteLink
    }
    
    /// The current user's shareable connect link. With the app installed the
    /// link opens Circles directly (Universal Link) and auto-connects the two
    /// users; without it, the backend page redirects to the App Store.
    func connectionInviteLink() -> String? {
        guard let currentUser = AuthService.shared.currentUser else { return nil }

        // Parse the user ID to ensure we use simple format in the link
        var simpleUserId = currentUser.id
        if simpleUserId.contains(".") {
            let components = simpleUserId.components(separatedBy: ".")
            if components.count >= 2 {
                simpleUserId = components[1] // Extract the Firebase UID part
            }
        }

        // Branded domain (Cloud Run domain mapping to the same backend) - reads
        // far better in messages than the raw run.app URL
        guard var components = URLComponents(string: "https://api.favcircles.com/connect/\(simpleUserId)") else { return nil }
        var items: [URLQueryItem] = []
        // Carry the sharer's referral code so a recipient who installs the app
        // gets it prefilled on the Register screen (SceneDelegate stashes it as
        // the pending referral code when the link opens the app)
        if let code = ReferralService.shared.myReferralCode {
            items.append(URLQueryItem(name: "code", value: code))
        }
        // The signed invite that lets the opener connect in one tap; fetched
        // ahead of time (refreshInviteToken) so sharing stays instant
        if let token = myInviteToken {
            items.append(URLQueryItem(name: "t", value: token))
        } else {
            refreshInviteToken()
        }
        components.queryItems = items.isEmpty ? nil : items
        return components.string
    }

    /// This account's server-signed invite token (GET connections/invite-token),
    /// cached for the session. Share links and QR codes carry it as `?t=`.
    private(set) var myInviteToken: String?

    func refreshInviteToken(completion: ((String?) -> Void)? = nil) {
        guard AuthService.shared.isLoggedIn else { completion?(nil); return }
        apiService.request(endpoint: "connections/invite-token", method: .get, requiresAuth: true) { [weak self] (result: Result<InviteTokenResponse, APIError>) in
            DispatchQueue.main.async {
                if case .success(let response) = result, let token = response.token {
                    self?.myInviteToken = token
                }
                completion?(self?.myInviteToken)
            }
        }
    }

    func shareConnectionInvite() -> [Any] {
        guard let currentUser = AuthService.shared.currentUser,
              let inviteLink = connectionInviteLink(),
              let inviteURL = URL(string: inviteLink) else {
            return ["Join me on FavCircles!"]
        }

        // If the code isn't cached yet, fetch it now so the next share has it
        ReferralService.shared.prefetchMyReferralCode()

        // Share the URL as its own item (not embedded in the text) so Messages
        // renders a tappable rich-link preview instead of plain text. One link
        // does everything: opens the app and auto-connects when installed,
        // otherwise redirects to the App Store.
        var shareText = "\(currentUser.displayName) wants to connect with you on FavCircles! Tap the link to connect and share favorite places."
        // Spell the referral code out in the text too: link attribution doesn't
        // survive the App Store install round-trip, but a code the recipient can
        // read and type into the Register screen does.
        if let code = ReferralService.shared.myReferralCode {
            // No hardcoded benefit promise — what codes grant is backend-controlled
            shareText += " New to FavCircles? Sign up with my referral code \(code)."
        }

        return [shareText, inviteURL]
    }
    
    func sendConnectionRequest(to userId: String, message: String? = nil, autoAccept: Bool = false, inviteToken: String? = nil, completion: @escaping (Result<Connection, Error>) -> Void) {
        Logger.debug("📤 NetworkManager: Sending connection request to userId: \(userId)")
        var body: [String: Any] = ["targetUserId": userId]
        if let message = message {
            body["message"] = message
        }
        if autoAccept {
            body["autoAccept"] = true
        }
        // The sharer's signed invite: the server connects in one tap only with
        // it (a bare autoAccept became a request — security audit 2026-10-01)
        if let inviteToken, !inviteToken.isEmpty {
            body["inviteToken"] = inviteToken
        }
        Logger.debug("📤 NetworkManager: Request body: \(body)")
        
        apiService.request(
            endpoint: "connections/invite",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ConnectionResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        if let connection = response.data {
                            // Add to the right list once: a repeat tap gets
                            // the same request back (the server is idempotent)
                            if connection.status == .accepted {
                                // An invite can accept a request that was waiting
                                self.pendingConnections.removeAll { $0.id == connection.id }
                                if !self.connections.contains(where: { $0.id == connection.id }) {
                                    self.connections.append(connection)
                                }
                                NotificationCenter.default.post(name: .pendingConnectionsCountChanged, object: nil)
                                NotificationCenter.default.post(name: .connectionsChanged, object: nil)
                            } else if !self.pendingConnections.contains(where: { $0.id == connection.id }) {
                                self.pendingConnections.append(connection)
                            }
                            completion(.success(connection))
                        } else {
                            completion(.failure(APIError.invalidResponse))
                        }
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func handleConnectionInvite(from inviteUserId: String,
                                message: String = "Connected via invite link",
                                inviteToken: String? = nil,
                                completion: @escaping (Result<Connection, Error>) -> Void) {
        Logger.debug("🔗 NetworkManager: handleConnectionInvite called with userId: \(inviteUserId)")
        
        // Parse userId from deep link format
        // Format could be: "userId" or "prefix.userId.suffix" or "userId_timestamp"
        var cleanUserId = inviteUserId
        
        // First check if it contains dots (new format)
        if inviteUserId.contains(".") {
            let components = inviteUserId.components(separatedBy: ".")
            // The actual Firebase UID is likely the middle component in format like "000454.9b5eeac93282416c9bc6dcecbc49b40f.2127"
            if components.count >= 2 {
                // Use the second component which should be the Firebase UID
                cleanUserId = components[1]
            }
        } else if inviteUserId.contains("_") {
            // Fallback to old format with underscore
            cleanUserId = inviteUserId.components(separatedBy: "_").first ?? inviteUserId
        }
        
        Logger.debug("🔗 NetworkManager: Cleaned userId: \(cleanUserId) from original: \(inviteUserId)")
        
        // Check if it's the current user
        if IDNormalizer.isSameUser(cleanUserId, AuthService.shared.getUserId()) {
            Logger.debug("🔗 NetworkManager: Cannot connect to yourself")
            completion(.failure(ConnectionInviteError.ownInviteLink))
            return
        }

        // Check if already connected
        if connections.contains(where: { $0.connectedUserId == cleanUserId || $0.userId == cleanUserId }) {
            Logger.debug("🔗 NetworkManager: Already connected to user \(cleanUserId)")
            completion(.failure(ConnectionInviteError.alreadyConnected))
            return
        }

        // Check if there's already a pending request. With their signed
        // invite the server settles it either way round (theirs or ours), so
        // only a tokenless invite stops here.
        if inviteToken?.isEmpty ?? true,
           pendingConnections.contains(where: { $0.connectedUserId == cleanUserId || $0.userId == cleanUserId }) {
            Logger.debug("🔗 NetworkManager: Connection request already pending for user \(cleanUserId)")
            completion(.failure(ConnectionInviteError.requestPending))
            return
        }
        
        Logger.debug("🔗 NetworkManager: Sending connection request to user \(cleanUserId)")
        
        // Send connection request with autoAccept = true for invite links
        sendConnectionRequest(to: cleanUserId, message: message, autoAccept: true, inviteToken: inviteToken) { result in
            switch result {
            case .success(let connection):
                Logger.debug("🔗 NetworkManager: Connection created successfully: \(connection.id), status: \(connection.status)")
            case .failure(let error):
                Logger.debug("🔗 NetworkManager: Failed to create connection: \(error)")
            }
            completion(result)
        }
    }
    
    func acceptConnection(_ connectionId: String, completion: @escaping (Result<Connection, Error>) -> Void) {
        acceptConnectionWithCredit(connectionId) { result in
            completion(result.map { $0.0 })
        }
    }

    /// Accept variant that surfaces the FavCoin credit riding the response,
    /// for surfaces that play the deposit animation.
    func acceptConnectionWithCredit(_ connectionId: String, completion: @escaping (Result<(Connection, PiggyBankCredit?), Error>) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/accept",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ConnectionResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        if let connection = response.data {
                            // Move from pending to accepted
                            self.pendingConnections.removeAll { $0.id == connectionId }
                            self.connections.append(connection)
                            
                            // Post notification to update badge count
                            NotificationCenter.default.post(name: .pendingConnectionsCountChanged, object: nil)
                            
                            // Post notification for UI updates
                            NotificationCenter.default.post(
                                name: .connectionsChanged,
                                object: nil
                            )
                            // Whoever they are to me: NewConnectionWalk tours their profile
                            let me = AuthService.shared.getUserId()
                            let other = connection.userId == me ? connection.connectedUserId : connection.userId
                            NotificationCenter.default.post(name: .connectionAcceptedByMe, object: nil, userInfo: ["userId": other])

                            completion(.success((connection, response.piggyBank)))
                        } else {
                            completion(.failure(APIError.invalidResponse))
                        }
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func declineConnection(_ connectionId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/decline",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        self.pendingConnections.removeAll { $0.id == connectionId }
                        
                        // Post notification to update badge count
                        NotificationCenter.default.post(name: .pendingConnectionsCountChanged, object: nil)
                        
                        completion(.success(()))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func getConnectionStatus(connectionId: String, completion: @escaping (String) -> Void) {
        // First check local connections
        if let connection = getConnectionById(connectionId) {
            completion(connection.status.rawValue)
            return
        }
        
        // If not found locally, make API call
        apiService.request(
            endpoint: "connections/\(connectionId)",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ConnectionResponse, Error>) in
                switch result {
                case .success(let response):
                    completion(response.data?.status.rawValue ?? "unknown")
                case .failure:
                    // If API call fails, assume connection doesn't exist or is expired
                    completion("unknown")
                }
            }
        )
    }
    
    func acceptConnectionRequest(requestId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        // RequestId is the same as connectionId for pending connections
        acceptConnection(requestId) { result in
            switch result {
            case .success:
                completion(.success(()))
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    func declineConnectionRequest(requestId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        // RequestId is the same as connectionId for pending connections
        declineConnection(requestId, completion: completion)
    }
    
    func blockConnection(_ connectionId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/block",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        self.connections.removeAll { $0.id == connectionId }
                        
                        // Post notification for UI updates
                        NotificationCenter.default.post(
                            name: .connectionsChanged,
                            object: nil
                        )
                        
                        completion(.success(()))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    // MARK: - Circle Sharing
    
    func shareCircle(
        _ circleId: String,
        with userId: String?,
        email: String? = nil,
        accessLevel: AccessLevel = .viewOnly,
        expiresIn: Int? = nil,
        completion: @escaping (Result<CircleShare, Error>) -> Void
    ) {
        var body: [String: Any] = [
            "accessLevel": accessLevel.rawValue
        ]
        
        if let userId = userId {
            body["userId"] = userId
            body["shareType"] = ShareType.registeredUser.rawValue
        } else if let email = email {
            body["email"] = email
            body["shareType"] = ShareType.email.rawValue
        } else {
            body["shareType"] = ShareType.link.rawValue
        }
        
        if let expiresIn = expiresIn {
            body["expiresIn"] = expiresIn
        }
        
        apiService.request(
            endpoint: "circles/\(circleId)/share",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ShareResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        let share = response.data
                        self.sharedCircles.append(share)
                        completion(.success(share))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func revokeShare(_ shareId: String, circleId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        apiService.request(
            endpoint: "circles/\(circleId)/share/\(shareId)",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        self.sharedCircles.removeAll { $0.id == shareId }
                        completion(.success(()))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func getCircleShares(for circleId: String, completion: @escaping (Result<[CircleShare], Error>) -> Void) {
        apiService.request(
            endpoint: "circles/\(circleId)/shares",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<CircleSharesResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        completion(.success(response.shares))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    func getSharedCirclesWithConnection(_ connectionId: String, completion: @escaping (Result<[Circle], Error>) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/shared-circles",
            method: .get,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<CirclesResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        completion(.success(response.circles))
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    // MARK: - Helper Methods
    
    func isCircleSharedWith(circleId: String, userId: String) -> Bool {
        return sharedCircles.contains { share in
            share.circleId == circleId && 
            share.sharedWith == userId && 
            share.shareType == .registeredUser &&
            !share.isExpired
        }
    }
    
    func getSharesForCircle(_ circleId: String) -> [CircleShare] {
        return sharedCircles.filter { $0.circleId == circleId }
    }
    
    func getConnectionById(_ id: String) -> Connection? {
        return connections.first { $0.id == id }
    }
    
    func acceptSharedCircle(shareId: String, completion: @escaping (Result<CircleShare, Error>) -> Void) {
        apiService.request(
            endpoint: "circles/share/\(shareId)/accept",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ShareResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        let share = response.data
                        completion(.success(share))
                        // Note: Circle refresh removed - UI should handle updates
                    case .failure(let error):
                        completion(.failure(error))
                    }
                }
            }
        )
    }
    
    // MARK: - Connection Fetching (for UIKit compatibility)
    
    /// `reuseRecent`: see `loadConnections`.
    func fetchConnections(reuseRecent: Bool = false, completion: @escaping ([Connection]?, Error?) -> Void) {
        Logger.debug("🔍 NetworkManager.fetchConnections: Starting to fetch connections...")
        
        // Load connections from server
        requestConnections(mayReuse: reuseRecent) { (result: Result<ConnectionsResponse, Error>) in
            DispatchQueue.main.async(flags: .barrier) {
                switch result {
                case .success(let response):
                    Logger.debug("✅ NetworkManager.fetchConnections: Received response with success=\(response.success)")
                    Logger.debug("📊 NetworkManager.fetchConnections: Total connections in response: \(response.connections.count)")
                    
                    let connections = response.connections
                    
                    // Filter out invalid self-connections (where current user is connected to themselves)
                    let currentUserId = AuthService.shared.getUserId() ?? ""
                    Logger.debug("🔍 NetworkManager.fetchConnections: Current user ID: \(currentUserId)")
                    
                    let validConnections = connections.filter { connection in
                        // A self-connection is when both userId and connectedUserId are the current user
                        let isSelfConnection = (connection.userId == currentUserId && connection.connectedUserId == currentUserId)
                        
                        if isSelfConnection {
                            Logger.debug("⚠️ NetworkManager.fetchConnections: Filtering out invalid self-connection: \(connection.id)")
                            Logger.debug("   userId: \(connection.userId)")
                            Logger.debug("   connectedUserId: \(connection.connectedUserId)")
                            Logger.debug("   currentUserId: \(currentUserId)")
                            Logger.debug("   connectedUser: \(connection.connectedUser?.displayName ?? "nil") (\(connection.connectedUser?.email ?? "nil"))")
                        } else {
                            // Log valid connections for debugging
                            let otherUserId = connection.otherUserId(currentUserId: currentUserId)
                            Logger.debug("✅ NetworkManager.fetchConnections: Valid connection \(connection.id) to user \(otherUserId)")
                            Logger.debug("   connectedUser: \(connection.connectedUser?.displayName ?? "nil") (\(connection.connectedUser?.email ?? "nil"))")
                            Logger.debug("   status: \(connection.status.rawValue)")
                        }
                        return !isSelfConnection
                    }
                    
                    Logger.debug("📊 NetworkManager.fetchConnections: Valid connections after filtering: \(validConnections.count)")
                    
                    self.connections = validConnections.filter { $0.status == .accepted }
                    self.pendingConnections = validConnections.filter { $0.status == .pending }
                    
                    Logger.debug("📊 NetworkManager.fetchConnections: Accepted connections: \(self.connections.count)")
                    Logger.debug("📊 NetworkManager.fetchConnections: Pending connections: \(self.pendingConnections.count)")
                    
                    // Return only accepted connections
                    completion(self.connections, nil)
                case .failure(let error):
                    Logger.debug("❌ NetworkManager.fetchConnections: Failed with error: \(error)")
                    completion(nil, error)
                }
            }
        }
    }
    
    func fetchActiveConnections(limit: Int = 10, offset: Int = 0, completion: @escaping ([Connection]?, Error?) -> Void) {
        Logger.debug("🔍 NetworkManager: fetchActiveConnections called with limit: \(limit), offset: \(offset)")
        
        // Load active connections sorted by activity
        var queryParams = ["limit": "\(limit)"]
        if offset > 0 {
            queryParams["offset"] = "\(offset)"
        }
        
        apiService.request(
            endpoint: "connections/active",
            method: .get,
            queryParams: queryParams,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ConnectionsResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        Logger.debug("✅ NetworkManager: fetchActiveConnections received \(response.connections.count) connections")
                        // Log first few connections to verify sorting and scores
                        for (index, connection) in response.connections.prefix(3).enumerated() {
                            let messageInfo = connection.lastMessageAt != nil ? "has messages" : "no messages"
                            let activityInfo = connection.hasRecentPlace == true ? "has recent activity" : "no recent activity"
                            let scoreInfo = connection.connectionScore != nil ? ", score: \(connection.connectionScore!)" : ", no score"
                            Logger.debug("   \(index + 1). \(connection.connectedUser?.displayName ?? "Unknown") - \(messageInfo), \(activityInfo)\(scoreInfo)")
                        }
                        completion(response.connections, nil)
                    case .failure(let error):
                        Logger.debug("❌ NetworkManager: fetchActiveConnections failed: \(error)")
                        completion(nil, error)
                    }
                }
            }
        )
    }
    
    func fetchActiveRelationships(limit: Int = 10, offset: Int = 0, completion: @escaping ([Connection]?, Error?) -> Void) {
        Logger.debug("🔍 NetworkManager: fetchActiveRelationships called with limit: \(limit), offset: \(offset)")
        
        // Load active relationships (connections + following) sorted by activity
        var queryParams = ["limit": "\(limit)"]
        if offset > 0 {
            queryParams["offset"] = "\(offset)"
        }
        
        apiService.request(
            endpoint: "connections/active-relationships",
            method: .get,
            queryParams: queryParams,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<ConnectionsResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success(let response):
                        Logger.debug("✅ NetworkManager: fetchActiveRelationships successful")
                        
                        // Handle both old response format (connections) and new format (relationships)
                        let relationships = response.relationships ?? response.connections
                        
                        Logger.debug("📊 NetworkManager: Total relationships in response: \(relationships.count)")
                        let connections = relationships.filter { $0.relationshipType == "connection" || $0.relationshipType == nil }
                        let following = relationships.filter { $0.relationshipType == "following" }
                        Logger.debug("   - Connections: \(connections.count)")
                        Logger.debug("   - Following: \(following.count)")
                        
                        completion(relationships, nil)
                        
                    case .failure(let error):
                        Logger.debug("❌ NetworkManager: fetchActiveRelationships failed: \(error)")
                        completion(nil, error)
                    }
                }
            }
        )
    }
    
    func clearConnectionActivity(connectionId: String, completion: @escaping (Error?) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/clear-activity",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        completion(nil)
                    case .failure(let error):
                        completion(error)
                    }
                }
            }
        )
    }
    
    func trackConnectionView(connectionId: String, completion: @escaping (Error?) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)/track-view",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        completion(nil)
                    case .failure(let error):
                        completion(error)
                    }
                }
            }
        )
    }
    
    func markCircleActivitiesAsViewed(circleId: String, completion: @escaping (Error?) -> Void) {
        apiService.request(
            endpoint: "circles/\(circleId)/mark-activities-viewed",
            method: .post,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        completion(nil)
                    case .failure(let error):
                        completion(error)
                    }
                }
            }
        )
    }
    
    func markPlaceAsViewed(placeId: String, circleId: String, completion: @escaping (Error?) -> Void) {
        let body = ["circleId": circleId]
        apiService.request(
            endpoint: "places/\(placeId)/mark-viewed",
            method: .post,
            body: body,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        completion(nil)
                    case .failure(let error):
                        completion(error)
                    }
                }
            }
        )
    }
    
    func removeConnection(connectionId: String, completion: @escaping (Error?) -> Void) {
        apiService.request(
            endpoint: "connections/\(connectionId)",
            method: .delete,
            requiresAuth: true,
            completion: createAPICompletion { (result: Result<EmptyResponse, Error>) in
                DispatchQueue.main.async(flags: .barrier) {
                    switch result {
                    case .success:
                        // Remove from local list
                        self.connections.removeAll { $0.id == connectionId }
                        self.pendingConnections.removeAll { $0.id == connectionId }
                        
                        // Post notification for UI updates
                        NotificationCenter.default.post(
                            name: .connectionsChanged,
                            object: nil
                        )
                        
                        completion(nil)
                    case .failure(let error):
                        completion(error)
                    }
                }
            }
        )
    }
    
    private func clearData() {
        connectionsLoad.reset()
        connections = []
        pendingConnections = []
        sharedCircles = []
        followingUsers = []
    }
    
    // Public method to clear cache on logout
    func clearCache() {
        clearData()
    }
    
    // Public method to force refresh badge
    func refreshBadgeCount() {
        Logger.debug("🔄 NetworkManager: Force refreshing badge count")
        loadConnections()
    }
    
    
    // MARK: - Pending Connection Storage for New Users
    
    static func storePendingConnectionInvite(userId: String, inviteToken: String? = nil) {
        UserDefaults.standard.set(userId, forKey: "pendingConnectionInvite")
        UserDefaults.standard.set(inviteToken, forKey: "pendingConnectionInviteToken")
    }
    
    static func getPendingConnectionInvite() -> String? {
        return UserDefaults.standard.string(forKey: "pendingConnectionInvite")
    }
    
    static func clearPendingConnectionInvite() {
        UserDefaults.standard.removeObject(forKey: "pendingConnectionInvite")
        UserDefaults.standard.removeObject(forKey: "pendingConnectionInviteToken")
    }
    
    func processPendingConnectionInvite() {
        guard let pendingUserId = NetworkManager.getPendingConnectionInvite() else { return }
        let pendingToken = UserDefaults.standard.string(forKey: "pendingConnectionInviteToken")

        // Clear the pending invite
        NetworkManager.clearPendingConnectionInvite()
        
        // Parse userId from deep link format using same logic as handleConnectionInvite
        var cleanUserId = pendingUserId
        
        // First check if it contains dots (new format)
        if pendingUserId.contains(".") {
            let components = pendingUserId.components(separatedBy: ".")
            // The actual Firebase UID is likely the middle component
            if components.count >= 2 {
                cleanUserId = components[1]
            }
        } else if pendingUserId.contains("_") {
            // Fallback to old format with underscore
            cleanUserId = pendingUserId.components(separatedBy: "_").first ?? pendingUserId
        }
        
        Logger.debug("🔗 NetworkManager: Processing pending connection - cleaned userId: \(cleanUserId) from original: \(pendingUserId)")
        
        // Process the connection invite
        handleConnectionInvite(from: cleanUserId, inviteToken: pendingToken) { result in
            switch result {
            case .success:
                Logger.debug("Successfully processed pending connection invite")
                // Refresh connections list
                self.loadConnections()
            case .failure(let error):
                Logger.debug("Failed to process pending connection invite: \(error)")
            }
        }
    }
    
    // MARK: - Badge Count
    
    func getPendingConnectionsCount(completion: @escaping (Int) -> Void) {
        // Return count of pending incoming connections
        let currentUserId = AuthService.shared.getUserId()
        Logger.debug("🔢 NetworkManager: Calculating pending connections count")
        Logger.debug("🔢 Current user ID: \(currentUserId ?? "nil")")
        Logger.debug("🔢 Total pending connections in array: \(pendingConnections.count)")
        
        // Log each pending connection
        pendingConnections.forEach { connection in
            Logger.debug("🔢 Pending connection: \(connection.id)")
            Logger.debug("   Status: \(connection.status)")
            Logger.debug("   UserId: \(connection.userId)")
            Logger.debug("   ConnectedUserId: \(connection.connectedUserId)")
            Logger.debug("   Is incoming: \(connection.connectedUserId == currentUserId)")
        }
        
        let pendingCount = pendingConnections.filter { connection in
            // Count only incoming pending connections
            let isIncoming = connection.status == .pending && connection.connectedUserId == currentUserId
            if isIncoming {
                Logger.debug("🔢 Counting incoming pending connection from: \(connection.userId)")
            }
            return isIncoming
        }.count
        
        Logger.debug("🔢 Final pending count: \(pendingCount)")
        completion(pendingCount)
    }
}

// Response types
struct ConnectionsResponse: Codable {
    let success: Bool
    let connections: [Connection]
    let relationships: [Connection]? // New field for combined connections and following
    
    enum CodingKeys: String, CodingKey {
        case success
        case connections
        case relationships
        case data
    }
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        success = try container.decode(Bool.self, forKey: .success)
        
        // Try to decode from 'relationships' key first (new format)
        if let relationships = try? container.decode([Connection].self, forKey: .relationships) {
            self.relationships = relationships
            self.connections = relationships // For backward compatibility
            Logger.debug("✅ NetworkManager: Successfully decoded \(relationships.count) relationships from 'relationships' key")
            return
        }
        
        // Fallback to 'connections' key
        do {
            self.connections = try container.decode([Connection].self, forKey: .connections)
            self.relationships = nil
            Logger.debug("✅ NetworkManager: Successfully decoded \(self.connections.count) connections from 'connections' key")
        } catch let connectionsError {
            Logger.debug("⚠️ NetworkManager: Failed to decode from 'connections' key: \(connectionsError)")
            
            do {
                self.connections = try container.decode([Connection].self, forKey: .data)
                self.relationships = nil
                Logger.debug("✅ NetworkManager: Successfully decoded \(self.connections.count) connections from 'data' key")
            } catch let dataError {
                Logger.debug("❌ NetworkManager: Failed to decode from 'data' key: \(dataError)")
                
                // Check if keys exist
                let allKeys = container.allKeys.map { $0.rawValue }.joined(separator: ", ")
                Logger.debug("❌ NetworkManager: Available keys in response: \(allKeys)")
                
                // Try to get raw value to see what's there
                if let rawConnections = try? container.decodeIfPresent(String.self, forKey: .connections) {
                    Logger.debug("❌ NetworkManager: Raw 'connections' value (as string): \(rawConnections)")
                }
                
                // If neither key exists or both fail to decode, use empty array
                self.connections = []
                self.relationships = nil
                Logger.debug("⚠️ NetworkManager: Using empty connections array as fallback")
            }
        }
    }
    
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(success, forKey: .success)
        try container.encode(connections, forKey: .connections)
    }
}

struct ConnectionResponse: Codable {
    let success: Bool
    let data: Connection?
    let message: String?
    // Accepting a connection earns FavCoins — rides the accept response so
    // the deposit animation can play (nil on other connection endpoints)
    let piggyBank: PiggyBankCredit?
}

struct CircleSharesResponse: Codable {
    let success: Bool
    let shares: [CircleShare]
    let data: [Circle]?
    
    enum CodingKeys: String, CodingKey {
        case success
        case shares
        case data
    }
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        success = try container.decode(Bool.self, forKey: .success)
        
        // Try to decode shares if present (old format)
        if let shares = try? container.decode([CircleShare].self, forKey: .shares) {
            self.shares = shares
            self.data = nil
        } else if let data = try? container.decode([Circle].self, forKey: .data) {
            // New format with circles data
            self.data = data
            self.shares = []
        } else {
            // Default to empty arrays
            self.shares = []
            self.data = nil
        }
    }
}

struct NetworkCirclesResponse: Codable {
    let success: Bool
    let circles: [Circle]
}

// Empty response for DELETE operations
struct InviteTokenResponse: Codable {
    let success: Bool?
    let token: String?
}

struct EmptyResponse: Codable {
    let success: Bool?
}