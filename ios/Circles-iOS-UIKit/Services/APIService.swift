import Foundation
import UIKit

// MARK: - API Errors
/**
 Enhanced API error handling that parses server error responses to provide user-friendly messages.
 
 Features:
 - Parses server error responses to extract meaningful error messages
 - Falls back to user-friendly status code messages when server response unavailable
 - Polishes error message formatting (capitalization, punctuation)
 - Provides context-appropriate error messages for different HTTP statuses
 */
enum APIError: Error, LocalizedError {
    case invalidURL
    case requestFailed(Error)
    case invalidResponse
    case httpError(Int, Data?)
    case decodingFailed(Error)
    case noInternet
    case unauthorized
    case serverError
    case duplicateRequest
    case processingFailed
    case processingTimeout
    case rateLimited(retryAfter: TimeInterval?)
    case unknown
    
    public var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "Invalid URL"
        case .requestFailed(let error):
            return "Request failed: \(error.localizedDescription)"
        case .invalidResponse:
            return "Invalid server response"
        case .httpError(let statusCode, let data):
            return parseServerErrorMessage(statusCode: statusCode, data: data)
        case .decodingFailed(let error):
            return "Failed to decode response: \(error.localizedDescription)"
        case .noInternet:
            return "Can't reach FavCircles — check your connection"
        case .unauthorized:
            return "You are not authorized to perform this action"
        case .serverError:
            return "Server error occurred"
        case .duplicateRequest:
            return "Duplicate request prevented"
        case .processingFailed:
            return "Video processing failed"
        case .processingTimeout:
            return "Video processing took too long"
        case .rateLimited(let retryAfter):
            if let retryAfter = retryAfter {
                return "Too many requests. Please try again in \(Int(retryAfter)) seconds"
            }
            return "Too many requests. Please try again in a moment"
        case .unknown:
            return "Unknown error occurred"
        }
    }
    
    // MARK: - Server Error Message Parsing  
    private func parseServerErrorMessage(statusCode: Int, data: Data?) -> String {
        // Debug logging for error parsing
        if let data = data, let rawResponse = String(data: data, encoding: .utf8) {
            Logger.debug("APIError: Parsing error response - Status: \(statusCode), Response: \(rawResponse)")
        }
        
        // Try to parse server error response
        if let data = data,
           let errorResponse = try? JSONDecoder().decode(ErrorResponse.self, from: data) {
            // Use server's error message if available
            if !errorResponse.message.isEmpty {
                Logger.debug("APIError: Using server message: \(errorResponse.message)")
                // Make the message more user-friendly
                return polishErrorMessage(errorResponse.message)
            }
            
            // If there are specific field errors, use the helper to get them
            let allErrors = errorResponse.allErrorMessages
            if allErrors != errorResponse.message {
                return polishErrorMessage(allErrors)
            }
        }
        
        // If we can't parse the response, try to extract a simple message.
        // Endpoints are split between {"message": ...} and {"error": ...}
        // response shapes (rewards uses `error`) — accept both, otherwise the
        // server's explanation is silently replaced by a generic status blurb.
        if let simpleMessage = APIError.serverMessage(from: data) {
            return polishErrorMessage(simpleMessage)
        }
        
        // Fallback to user-friendly status code messages
        return userFriendlyStatusMessage(for: statusCode)
    }
    
    private func polishErrorMessage(_ message: String) -> String {
        // Capitalize first letter and ensure proper punctuation
        var polished = message.trimmingCharacters(in: .whitespacesAndNewlines)
        if !polished.isEmpty {
            polished = polished.prefix(1).uppercased() + polished.dropFirst()
            if !polished.hasSuffix(".") && !polished.hasSuffix("!") && !polished.hasSuffix("?") {
                polished += "."
            }
        }
        return polished.isEmpty ? "An error occurred." : polished
    }
    
    private func userFriendlyStatusMessage(for statusCode: Int) -> String {
        switch statusCode {
        case 400:
            return "Invalid request. Please check your input and try again."
        case 401:
            return "You are not logged in. Please log in and try again."
        case 403:
            return "You don't have permission to perform this action."
        case 404:
            return "The requested resource could not be found."
        case 409:
            return "This action conflicts with existing data. Please try again."
        case 422:
            return "The provided data is invalid. Please check your input."
        case 429:
            return "Too many requests. Please wait a moment and try again."
        case 500...599:
            return "Server error occurred. Please try again later."
        default:
            return "An error occurred (Error \(statusCode)). Please try again."
        }
    }
}

extension APIError {
    /// The server's own explanation for a failed request, if it sent one.
    /// Reads both response shapes in use — {"message": ...} and {"error": ...}.
    /// Service error mappers MUST prefer this over canned per-status strings;
    /// substituting canned text is how "You don't have permission" ended up
    /// hiding "Free users can add up to 15 places per circle".
    var serverMessage: String? {
        guard case .httpError(_, let data) = self else { return nil }
        return Self.serverMessage(from: data)
    }

    /// The server's machine-readable reason (`{"code": "share_required"}`), if it sent one.
    var serverCode: String? {
        guard case .httpError(_, let data) = self, let data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["code"] as? String
    }

    /// The one parser for a server error body (also used where a response
    /// isn't wrapped in an APIError, like the widget API channel).
    static func serverMessage(from data: Data?) -> String? {
        guard let data = data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        if let message = json["message"] as? String, !message.isEmpty {
            return message
        }
        if let errorText = json["error"] as? String, !errorText.isEmpty {
            return errorText
        }
        return nil
    }
}

// MARK: - API Environment
enum APIEnvironment {
    case development
    case staging
    case production
    
    // Static current environment based on build configuration
    static var current: APIEnvironment {
        #if DEBUG
        // Use production environment even in DEBUG to connect to Firebase backend
        return .production
        #else
        return .production
        #endif
    }
    
    var baseURL: String {
        switch self {
        case .development:
            return "http://192.168.0.120:3001/api"
        case .staging:
            return "https://api-staging.circles-app.com/api"
        case .production:
            // Our own address, not Google's for the service (capacity audit,
            // 2026-12-09): the same server answers both today, and only an
            // address we own can later be pointed at a load balancer or a
            // second region without an app release.
            return "https://api.favcircles.com/api"
        }
    }
}

// MARK: - Request Method
enum RequestMethod: String {
    case get = "GET"
    case post = "POST"
    case put = "PUT"
    case patch = "PATCH"
    case delete = "DELETE"
}

// MARK: - API Service
class APIService {
    static let shared = APIService()
    
    // Current environment - defaults to static property but can be overridden
    private var environment: APIEnvironment = APIEnvironment.current
    
    // Session and configuration
    private let session: URLSession
    private let decoder = APIService.makeResponseDecoder()
    
    // Authentication
    private var authToken: String?
    private var refreshToken: String?
    private let keychainService = KeychainService.shared
    
    // Logging
    public enum APILogLevel: Int, Comparable {
        case none = 0
        case errors = 1
        case minimal = 2
        case verbose = 3
        
        public static func < (lhs: APILogLevel, rhs: APILogLevel) -> Bool {
            return lhs.rawValue < rhs.rawValue
        }
    }
    private var logLevel: APILogLevel = .errors  // Only log errors by default
    
    // Rate limiting
    private var rateLimitRemaining: Int = 100
    private var rateLimitReset: Date?
    private var retryQueue = [() -> Void]()
    private var rateLimitBackoffMultiplier: TimeInterval = 1.0
    private let maxBackoffMultiplier: TimeInterval = 32.0
    
    // Network status
    
    // Request deduplication (simple approach)
    // ⚠️ Shared mutable bookkeeping, touched from the main thread, URLSession
    // callback queues, and delayed-retry closures. Every access MUST go
    // through stateLock — unsynchronized dictionary writes corrupt the hash
    // table and crash with garbage-pointer unrecognized-selector aborts
    // (three launch crashes on 2026-08-25 pinned to exactly that).
    private var pendingGETRequests = Set<String>()
    private var pendingRequestTimers = [String: Timer]()
    private var lastRequestTimes = [String: Date]()
    private let stateLock = NSLock()

    /// Drop one request's dedup entry + timer (safe from any thread)
    private func clearPendingRequest(_ requestKey: String) {
        stateLock.lock()
        defer { stateLock.unlock() }
        pendingGETRequests.remove(requestKey)
        pendingRequestTimers[requestKey]?.invalidate()
        pendingRequestTimers.removeValue(forKey: requestKey)
    }
    private let minRequestInterval: TimeInterval = 0.5 // Minimum 500ms between identical requests to reduce load
    
    // Logger flags
    private var hasLoggedNoInternetOnce = false
    
    /// The decoder every response goes through (ISO 8601 dates with or
    /// without fractional seconds). Test fakes decode with it too.
    static func makeResponseDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        // Setup date decoding strategy for ISO8601 with fractional seconds
        let dateFormatter = DateFormatter()
        dateFormatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSSZ"
        dateFormatter.locale = Locale(identifier: "en_US_POSIX")
        dateFormatter.timeZone = TimeZone(secondsFromGMT: 0)
        
        let fallbackFormatter = DateFormatter()
        fallbackFormatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ssZ"
        fallbackFormatter.locale = Locale(identifier: "en_US_POSIX")
        fallbackFormatter.timeZone = TimeZone(secondsFromGMT: 0)
        
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let dateString = try container.decode(String.self)
            
            // Try with fractional seconds first
            if let date = dateFormatter.date(from: dateString) {
                return date
            }
            // Fallback to without fractional seconds
            if let date = fallbackFormatter.date(from: dateString) {
                return date
            }
            
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Expected date string to be ISO8601-formatted with or without fractional seconds")
        }
        return decoder
    }

    private init() {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 30
        // Resource timeout is the TOTAL ceiling per transfer — 30s capped even
        // requests that set a longer per-request timeoutInterval (import)
        configuration.timeoutIntervalForResource = 180
        // HTTP cache for ETag revalidation: the backend stamps API GETs with
        // Cache-Control: no-cache + a weak ETag, so cached entries are ALWAYS
        // revalidated with the server (never served stale) — an unchanged
        // response costs a ~0-byte 304 instead of a full body. Huge on weak
        // cell signal.
        configuration.urlCache = URLCache(
            memoryCapacity: 20 * 1024 * 1024,
            diskCapacity: 100 * 1024 * 1024
        )
        configuration.requestCachePolicy = .useProtocolCachePolicy
        session = URLSession(configuration: configuration)
        
        // Load saved tokens from Keychain if available
        authToken = keychainService.getAuthToken()
        refreshToken = keychainService.getRefreshToken()
        Logger.debug("APIService: Initialized with auth token: \(authToken != nil)")
        
    }
    
    deinit {
    }
    
    // MARK: - Configuration Methods
    
    func configure(environment: APIEnvironment, loggingEnabled: Bool = true) {
        self.environment = environment
        self.logLevel = loggingEnabled ? .minimal : .errors
    }
    
    func setAuthToken(_ token: String) {
        Logger.debug("APIService: Setting auth token")
        let changed = self.authToken != token
        self.authToken = token
        keychainService.saveAuthToken(token)
        // The live stream stops asking after a refused token; this restarts it
        if changed {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: .authTokenDidChange, object: nil)
            }
        }
    }
    
    func setRefreshToken(_ token: String) {
        self.refreshToken = token
        keychainService.saveRefreshToken(token)
    }
    
    func clearTokens() {
        self.authToken = nil
        self.refreshToken = nil
        keychainService.clearAllTokens()
    }
    
    func clearPendingRequests() {
        stateLock.lock()
        defer { stateLock.unlock() }

        // Clear all pending GET request tracking
        pendingGETRequests.removeAll()

        // Invalidate and clear all pending timers
        for timer in pendingRequestTimers.values {
            timer.invalidate()
        }
        pendingRequestTimers.removeAll()

        Logger.debug("APIService: Cleared all pending requests and timers")
    }

    func clearPendingRequestsForEndpoint(_ endpoint: String) {
        stateLock.lock()
        defer { stateLock.unlock() }

        // Clear pending requests that match the endpoint pattern
        let keysToRemove = pendingGETRequests.filter { $0.contains(endpoint) }
        for key in keysToRemove {
            pendingGETRequests.remove(key)
            pendingRequestTimers[key]?.invalidate()
            pendingRequestTimers.removeValue(forKey: key)
        }
        Logger.debug("APIService: Cleared \(keysToRemove.count) pending requests for endpoint: \(endpoint)")
    }
    
    // MARK: - Logging Configuration
    func setLogLevel(_ level: APILogLevel) {
        self.logLevel = level
    }
    
    // MARK: - Request Deduplication
    
    /// Identity of a request for dedupe and throttling: method, path, query
    /// AND body. Query params used to be left out, so two different searches
    /// on one endpoint ("bak" then "bakery") shared a key — the second was
    /// delayed by the throttle or refused as a duplicate.
    private func createRequestKey(endpoint: String, method: RequestMethod, body: [String: Any]?,
                                  queryParams: [String: String]? = nil) -> String {
        let bodyData = body?.compactMapValues { $0 } ?? [:]
        let bodyString = bodyData.keys.sorted().map { "\($0)=\(bodyData[$0] ?? "")" }.joined(separator: "&")
        return "\(method.rawValue):\(endpoint)?\(Self.queryKey(queryParams)):\(bodyString)"
    }

    /// Sorted "k=v&k=v" of the query params ("" when none).
    static func queryKey(_ queryParams: [String: String]?) -> String {
        guard let queryParams, !queryParams.isEmpty else { return "" }
        return queryParams.keys.sorted().map { "\($0)=\(queryParams[$0] ?? "")" }.joined(separator: "&")
    }
    
    // MARK: - Request Methods
    
    /// - Parameter replaySafe: a write the server can safely receive twice
    ///   (it carries a request id the server dedupes on, or sets a value a
    ///   repeat sets again). Only such writes are sent again after a 500/502
    ///   or a dropped connection (`RequestRetryPolicy`); GETs always may be.
    /// - Returns: a handle that cancels the request. A cancelled request
    ///   never calls `completion` — search fields use this to drop the
    ///   lookup a newer keystroke replaced. Everyone else ignores it.
    @discardableResult
    func request<T: Decodable>(
        endpoint: String,
        method: RequestMethod = .get,
        queryParams: [String: String]? = nil,
        body: [String: Any]? = nil,
        headers: [String: String]? = nil,
        requiresAuth: Bool = true,
        replaySafe: Bool = false,
        completion userCompletion: @escaping (Result<T, APIError>) -> Void
    ) -> APIRequestHandle {
        let handle = APIRequestHandle()
        let completion: (Result<T, APIError>) -> Void = { result in
            guard !handle.isCancelled else { return }
            userCompletion(result)
        }
        // Improved duplicate request prevention for GET requests
        // Only prevent duplicates for identical requests within a short time window
        if method == .get {
            let requestKey = createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
            
            // NOTE: endpoints arrive WITHOUT a leading slash ("circles/me"),
            // so these patterns only match nested paths (e.g. "users/x/y").
            // That mismatch has been live forever, which means this rejection
            // path effectively never fires on the launch endpoints — callers
            // don't handle .duplicateRequest, so widening the patterns now
            // would surface failures instead of saving requests. Rapid
            // duplicates are already smoothed by the 500ms throttle below;
            // redundant launch calls were removed at their call sites instead.
            let shouldPreventDuplicates = endpoint.contains("/users/") ||
                                         endpoint.contains("/circles/") ||
                                         endpoint.contains("/places/")
            
            if shouldPreventDuplicates {
                stateLock.lock()
                let isDuplicate = pendingGETRequests.contains(requestKey)
                if !isDuplicate {
                    pendingGETRequests.insert(requestKey)
                }
                stateLock.unlock()

                if isDuplicate {
                    Logger.debug("Preventing duplicate GET request: \(requestKey)")
                    completion(.failure(.duplicateRequest))
                    return handle
                }

                // Clean up pending request after 0.5 seconds (reduced from 1.0)
                let timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in
                    self?.clearPendingRequest(requestKey)
                    Logger.debug("Cleaned up stale pending request: \(requestKey)")
                }
                stateLock.lock()
                pendingRequestTimers[requestKey] = timer
                stateLock.unlock()
            }
        }
        
        // Check internet connection silently
        guard NetworkMonitor.shared.isConnected else {
            // Only log once per session using instance variable
            if !hasLoggedNoInternetOnce {
                Logger.error("APIService: No internet connection")
                hasLoggedNoInternetOnce = true
            }
            completion(.failure(.noInternet))
            return handle
        }
        
        // Check rate limiting
        if let resetDate = rateLimitReset, rateLimitRemaining <= 5 {
            let currentDate = Date()
            if currentDate < resetDate {
                // Wait until rate limit resets
                let delay = resetDate.timeIntervalSince(currentDate)
                if logLevel >= .minimal {
                    Logger.warning("Rate limit almost exceeded. Delaying request for \(Int(delay)) seconds.")
                }
                
                DispatchQueue.global().asyncAfter(deadline: .now() + delay) { [weak self] in
                    self?.performRequest(
                        endpoint: endpoint,
                        method: method,
                        queryParams: queryParams,
                        body: body,
                        headers: headers,
                        requiresAuth: requiresAuth,
                        replaySafe: replaySafe,
                        handle: handle,
                        completion: completion
                    )
                }
                return handle
            }
        }
        
        performRequest(
            endpoint: endpoint,
            method: method,
            queryParams: queryParams,
            body: body,
            headers: headers,
            requiresAuth: requiresAuth,
            replaySafe: replaySafe,
            retryCount: 0,
            handle: handle,
            completion: completion
        )
        return handle
    }
    
    /// A raw GET for binary responses (a print-ready PDF), with the same
    /// base URL and bearer token as `request`. Non-2xx answers come back as
    /// `.httpError` so `serverMessage` still reads the server's reason.
    func requestData(
        endpoint: String,
        queryParams: [String: String]? = nil,
        completion: @escaping (Result<Data, APIError>) -> Void
    ) {
        guard var components = URLComponents(string: "\(environment.baseURL)/\(endpoint)") else {
            completion(.failure(.invalidURL)); return
        }
        if let queryParams, !queryParams.isEmpty {
            components.queryItems = queryParams.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let url = components.url else { completion(.failure(.invalidURL)); return }
        var request = URLRequest(url: url)
        request.timeoutInterval = 60
        if authToken == nil { authToken = keychainService.getAuthToken() }
        guard let token = authToken else { completion(.failure(.unauthorized)); return }
        request.addValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        session.dataTask(with: request) { data, response, error in
            if let error {
                if let urlError = error as? URLError, NetworkErrorClassifier.isConnectivityFailure(urlError.code) {
                    completion(.failure(.noInternet))
                } else {
                    completion(.failure(.requestFailed(error)))
                }
                return
            }
            guard let http = response as? HTTPURLResponse else { completion(.failure(.invalidResponse)); return }
            switch http.statusCode {
            case 200...299: completion(.success(data ?? Data()))
            case 401: completion(.failure(.unauthorized))
            default: completion(.failure(.httpError(http.statusCode, data)))
            }
        }.resume()
    }

    private func performRequest<T: Decodable>(
        endpoint: String,
        method: RequestMethod,
        queryParams: [String: String]?,
        body: [String: Any]?,
        headers: [String: String]?,
        requiresAuth: Bool,
        replaySafe: Bool = false,
        retryCount: Int = 0,
        handle: APIRequestHandle? = nil,
        completion: @escaping (Result<T, APIError>) -> Void
    ) {
        if logLevel == .verbose {
            Logger.debug("📡 API APIService: Starting request")
            Logger.debug("📡 API APIService: Endpoint: \(endpoint)")
            Logger.debug("📡 API APIService: Method: \(method.rawValue)")
            Logger.debug("📡 API APIService: Requires Auth: \(requiresAuth)")
        }
        
        // Rate limiting check - prevent duplicate requests too close together.
        // Read-and-stamp is one critical section: performRequest re-enters
        // from delayed-retry closures on arbitrary queues, and an unlocked
        // write here is what corrupted the dictionary (2026-08-25 crashes).
        let requestKey = "\(method.rawValue):\(endpoint)?\(Self.queryKey(queryParams))"
        stateLock.lock()
        let timeSinceLastRequest = lastRequestTimes[requestKey].map { Date().timeIntervalSince($0) }
        let throttleDelay: TimeInterval? = (timeSinceLastRequest != nil && timeSinceLastRequest! < minRequestInterval)
            ? (minRequestInterval - timeSinceLastRequest!)
            : nil
        if throttleDelay == nil {
            // Claim this slot before releasing the lock so a racing caller
            // sees the fresh stamp and throttles itself
            lastRequestTimes[requestKey] = Date()
        }
        stateLock.unlock()

        if let delay = throttleDelay {
            if logLevel >= .minimal {
                Logger.debug("⏰ APIService: Throttling request to \(endpoint) (last request \(Int((timeSinceLastRequest ?? 0) * 1000))ms ago)")
            }
            // Delay the request
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                self.performRequest(
                    endpoint: endpoint,
                    method: method,
                    queryParams: queryParams,
                    body: body,
                    headers: headers,
                    requiresAuth: requiresAuth,
                    replaySafe: replaySafe,
                    retryCount: retryCount,
                    handle: handle,
                    completion: completion
                )
            }
            return
        }
        
        // Build URL with query parameters
        guard var urlComponents = URLComponents(string: "\(environment.baseURL)/\(endpoint)") else {
            if logLevel >= .errors {
                Logger.debug("❌ ERROR APIService: Invalid URL for endpoint: \(endpoint)")
            }
            completion(.failure(.invalidURL))
            return
        }
        
        // Add query parameters if provided
        if let queryParams = queryParams {
            urlComponents.queryItems = queryParams.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        
        guard let url = urlComponents.url else {
            completion(.failure(.invalidURL))
            return
        }
        
        // Create the request
        var request = URLRequest(url: url)
        request.httpMethod = method.rawValue

        // Long server work: the default 30s guillotines it mid-flight (the
        // server finishes anyway, and pays for it). Import prepare/execute
        // process hundreds of places; the circle advisor is one model call
        // (25–30 s); a menu scan reads several photos, a PDF or a whole
        // website (5–40 s).
        let isLongRunning = Self.isLongRunning(endpoint: endpoint)
        if isLongRunning {
            request.timeoutInterval = 120
        }
        
        // GETs use protocol caching: the server's Cache-Control: no-cache +
        // ETag mean every request revalidates (fresh data guaranteed) but an
        // unchanged response is a 304 with no body. Do NOT restore
        // .reloadIgnoringLocalCacheData here — it made every repeat request
        // re-download the full payload.
        
        // Add auth token if required and available
        if requiresAuth {
            if logLevel == .verbose {
                Logger.debug("🔐 AUTH APIService: Checking auth token for \(endpoint)")
            }
            
            // Try to get token from keychain if not in memory
            if authToken == nil {
                if logLevel == .verbose {
                    Logger.debug("🔐 AUTH APIService: No token in memory, checking keychain")
                }
                if let token = keychainService.getAuthToken() {
                    authToken = token
                    if logLevel == .verbose {
                        Logger.debug("🔐 AUTH APIService: Retrieved token from keychain")
                    }
                } else {
                    if logLevel >= .errors {
                        Logger.debug("❌ ERROR APIService: Failed to get token from keychain")
                    }
                }
            }
            
            if let token = authToken {
                request.addValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                if logLevel == .verbose {
                    Logger.debug("✅ SUCCESS APIService: Auth token added to request headers")
                    Logger.debug("🔐 AUTH APIService: Token length: \(token.count)")
                }
            } else {
                if logLevel >= .errors {
                    Logger.debug("❌ ERROR APIService: No auth token available for protected endpoint \(endpoint)")
                }
                Logger.warning("APIService: No auth token available for protected endpoint \(endpoint)")
                completion(.failure(.unauthorized))
                return
            }
        }
        
        // Add default headers
        request.addValue("application/json", forHTTPHeaderField: "Content-Type")
        request.addValue("application/json", forHTTPHeaderField: "Accept")

        // Advertise that this build understands the "followers" moment
        // visibility tier. Without this header the backend downgrades that
        // value to "network" on the wire so older app builds (whose
        // VideoVisibility enum lacks the case) can still decode moment feeds.
        request.addValue("1", forHTTPHeaderField: "X-FC-Moments-Followers")

        // Advertise decimal FavCoin support: without this, the piggy-bank API
        // floors every coin value to an integer so old builds (whose models
        // decode Int) keep working.
        request.addValue("1", forHTTPHeaderField: "X-FC-Decimal-Coins")

        // Advertise that this build understands the "innerCircle" privacy tier.
        // Without it the backend rewrites that value to "private" everywhere it
        // appears, because older builds decode `privacy` with a strict enum —
        // one unrecognised value threw mid-decode and dropped the circle (or
        // the whole moments response) rather than failing visibly.
        request.addValue("1", forHTTPHeaderField: "X-FC-Inner-Circle")
        // This build decides the nearby check-in banner itself (dwell-based,
        // Always users only); the server forces it off for older builds.
        request.addValue("1", forHTTPHeaderField: "X-FC-Dwell-Checkin")
        // Home cards may send this build to the App Store ("update to get it")
        request.addValue("1", forHTTPHeaderField: "X-FC-App-Store")

        Self.addAppVersionHeaders(to: &request)
        
        // Add cache control headers to prevent 304 responses
        if method == .get {
            request.addValue("no-cache", forHTTPHeaderField: "Cache-Control")
            request.addValue("no-cache", forHTTPHeaderField: "Pragma")
        }
        
        // Add custom headers if provided
        if let headers = headers {
            for (key, value) in headers {
                request.addValue(value, forHTTPHeaderField: key)
            }
        }
        
        // Add body data if provided
        if let body = body {
            do {
                request.httpBody = try JSONSerialization.data(withJSONObject: body)
            } catch {
                completion(.failure(.requestFailed(error)))
                return
            }
        }
        
        // Log request details if logging is enabled
        if logLevel == .verbose {
            logRequest(request)
        }
        
        // Execute the request
        if logLevel == .verbose {
            Logger.debug("📡 API APIService: Executing HTTP request to: \(url.absoluteString)")
        }
        // Cancelled before it started (a newer keystroke): no network at all.
        // Release its duplicate-GET slot, or the same request later would be
        // refused as "already in flight" forever.
        if handle?.isCancelled == true {
            if method == .get {
                clearPendingRequest(createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams))
            }
            return
        }
        // A long request survives the person leaving the app while it waits
        // (Wes, 2026-12-05: a 34 s menu read from a website; he switched away,
        // iOS suspended the app, and the answer the server sent was lost)
        let keepAlive = isLongRunning ? BackgroundRequestKeepAlive(name: endpoint) : nil
        let task = session.dataTask(with: request) { [weak self] data, response, error in
            defer { keepAlive?.end() }
            guard let self = self else {
                // Can't access instance properties when self is nil
                Logger.debug("❌ ERROR APIService: Self deallocated during request")
                return 
            }
            
            if self.logLevel == .verbose {
                Logger.debug("📡 API APIService: Response received for \(endpoint)")
            }
            
            // Handle network errors
            if let error = error {
                // A search cancelled by a newer keystroke is not an error
                if handle?.isCancelled == true {
                    if method == .get {
                        self.clearPendingRequest(self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams))
                    }
                    return
                }
                if self.logLevel >= .errors {
                    Logger.debug("❌ ERROR APIService: Network error for \(endpoint): \(error.localizedDescription)")
                    if self.logLevel == .verbose {
                        Logger.debug("❌ ERROR APIService: Error type: \(type(of: error))")
                        Logger.debug("❌ ERROR APIService: Error domain: \((error as NSError).domain)")
                        Logger.debug("❌ ERROR APIService: Error code: \((error as NSError).code)")
                    }
                }

                // A transient drop is tried once more after a spread wait,
                // instead of costing the UI element its data on flaky signal.
                // A write is only sent again when the server was never
                // reached (`RequestRetryPolicy`).
                if let urlError = error as? URLError,
                   let failure = RequestRetryPolicy.failure(for: urlError.code),
                   let delay = RequestRetryPolicy.retryDelay(
                       replaySafe: RequestRetryPolicy.replaySafe(method: method.rawValue, callerSaysSo: replaySafe),
                       failure: failure, attempt: retryCount + 1, random: Double.random(in: 0..<1)) {
                    Logger.debug("🔄 APIService: Transient \(urlError.code) on \(method.rawValue) \(endpoint), retrying once in \(String(format: "%.1f", delay))s")
                    DispatchQueue.global().asyncAfter(deadline: .now() + delay) {
                        self.performRequest(
                            endpoint: endpoint,
                            method: method,
                            queryParams: queryParams,
                            body: body,
                            headers: headers,
                            requiresAuth: requiresAuth,
                            replaySafe: replaySafe,
                            retryCount: retryCount + 1,
                            handle: handle,
                            completion: completion
                        )
                    }
                    return
                }

                let apiError: APIError
                
                if let urlError = error as? URLError {
                    // Timeouts and unreachable hosts are a weak or absent
                    // signal, not a broken request — same bucket as airplane mode.
                    if NetworkErrorClassifier.isConnectivityFailure(urlError.code) {
                        apiError = .noInternet
                        if self.logLevel >= .errors {
                            Logger.debug("❌ ERROR APIService: Connectivity failure: \(urlError.code)")
                        }
                    } else {
                        apiError = .requestFailed(error)
                        if self.logLevel >= .errors {
                            Logger.debug("❌ ERROR APIService: URL error: \(urlError.code)")
                        }
                    }
                } else {
                    apiError = .requestFailed(error)
                }
                
                self.logError(apiError)
                
                // Clean up pending request tracking for GET requests
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                completion(.failure(apiError))
                return
            }
            
            // Validate HTTP response
            guard let httpResponse = response as? HTTPURLResponse else {
                if self.logLevel >= .errors {
                    Logger.debug("❌ ERROR APIService: Invalid response type for \(endpoint)")
                    if self.logLevel == .verbose {
                        Logger.debug("❌ ERROR APIService: Response type: \(type(of: response))")
                    }
                }
                self.logError(APIError.invalidResponse)
                
                // Clean up pending request tracking for GET requests
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                completion(.failure(.invalidResponse))
                return
            }
            
            if self.logLevel == .verbose {
                Logger.debug("📡 API APIService: HTTP Status Code: \(httpResponse.statusCode) for \(endpoint)")
                Logger.debug("📡 API APIService: Response headers: \(httpResponse.allHeaderFields)")
            } else if self.logLevel == .minimal {
                Logger.debug("📡 API APIService: \(endpoint) - Status: \(httpResponse.statusCode)")
            }
            
            // Update rate limiting information if available
            if let remainingString = httpResponse.allHeaderFields["X-RateLimit-Remaining"] as? String,
               let remaining = Int(remainingString),
               let resetString = httpResponse.allHeaderFields["X-RateLimit-Reset"] as? String,
               let resetTimestamp = Double(resetString) {
                
                self.rateLimitRemaining = remaining
                self.rateLimitReset = Date(timeIntervalSince1970: resetTimestamp)
                
                if self.logLevel >= .minimal && remaining < 20 {
                    Logger.warning("Rate limit warning: \(remaining) requests remaining")
                }
            }
            
            // Log response details if logging is enabled
            if self.logLevel == .verbose {
                self.logResponse(httpResponse, data: data)
            }
            
            // Handle HTTP status codes
            switch httpResponse.statusCode {
            case 200..<300:
                // Success - continue to parsing
                break
                
            case 401:
                if self.logLevel >= .errors {
                    Logger.debug("❌ ERROR APIService: 401 Unauthorized for \(endpoint)")
                }
                if self.logLevel == .verbose {
                    Logger.debug("🔐 AUTH APIService: requiresAuth: \(requiresAuth), hasRefreshToken: \(self.refreshToken != nil), retryCount: \(retryCount)")
                }
                
                if self.logLevel >= .errors, let data = data, let errorString = String(data: data, encoding: .utf8) {
                    Logger.debug("❌ ERROR APIService: 401 Response body: \(errorString)")
                }
                
                // Handle unauthorized based on request type
                if requiresAuth && self.refreshToken != nil && retryCount < 1 {
                    if self.logLevel >= .minimal {
                        Logger.debug("🔐 AUTH APIService: Attempting to refresh token...")
                    }
                    // Authenticated request with refresh token - try to refresh
                    self.refreshAuthToken { result in
                        switch result {
                        case .success(let newToken):
                            if self.logLevel >= .minimal {
                                Logger.debug("✅ SUCCESS APIService: Token refreshed successfully")
                            }
                            self.setAuthToken(newToken)
                            // Retry the original request with the new token
                            self.performRequest(
                                endpoint: endpoint,
                                method: method,
                                queryParams: queryParams,
                                body: body,
                                headers: headers,
                                requiresAuth: requiresAuth,
                                replaySafe: replaySafe,
                                retryCount: retryCount + 1,
                                handle: handle,
                                completion: completion
                            )
                        case .failure(let refreshError):
                            if self.logLevel >= .errors {
                                Logger.debug("❌ ERROR APIService: Token refresh failed: \(refreshError)")
                            }
                            // Only clear tokens when the refresh endpoint definitively
                            // rejected the token. A transport/server error means the
                            // session may still be valid - keep tokens and let the
                            // caller retry. Single policy shared with SceneDelegate
                            // and PreloadManager.
                            if AuthService.isDefinitiveAuthFailure(refreshError) {
                                self.clearTokens()
                                AuthService.shared.handleTokenExpired()
                                completion(.failure(.unauthorized))
                            } else {
                                completion(.failure(.requestFailed(refreshError)))
                            }
                        }
                    }
                    return
                } else if requiresAuth {
                    if self.logLevel >= .errors {
                        Logger.debug("❌ ERROR APIService: No refresh token available, clearing tokens")
                    }
                    // Authenticated request without refresh capability
                    self.clearTokens()
                    // Notify AuthService that tokens expired
                    AuthService.shared.handleTokenExpired()
                    completion(.failure(.unauthorized))
                    return
                } else {
                    if self.logLevel >= .errors {
                        Logger.debug("❌ ERROR APIService: 401 on non-authenticated request (e.g., login)")
                    }
                    // Non-authenticated request (like login) - preserve error message
                    // Clean up any pending GET request tracking
                    if method == .get {
                        let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                        self.clearPendingRequest(requestKey)
                    }
                    completion(.failure(.httpError(401, data)))
                    return
                }
                
            case 400, 403, 404:
                // Log the error response for debugging
                if let data = data, let errorString = String(data: data, encoding: .utf8) {
                    Logger.error("HTTP \(httpResponse.statusCode) Error Response: \(errorString)")
                }
                
                // Clean up pending request tracking for GET requests
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                completion(.failure(.httpError(httpResponse.statusCode, data)))
                return
                
            case 429:
                // Rate limit exceeded - implement exponential backoff
                if self.logLevel >= .minimal {
                    Logger.warning("Rate limit exceeded (429) for \(endpoint). Implementing exponential backoff.")
                }
                
                // The server's Retry-After (seconds or a date), else its
                // rate-limit reset time, else a modest default
                var delay: TimeInterval = 2.0
                
                if let retryAfterSeconds = RequestRetryPolicy.retryAfterSeconds(
                    httpResponse.value(forHTTPHeaderField: "Retry-After")) {
                    delay = retryAfterSeconds
                } else if let resetString = httpResponse.allHeaderFields["X-RateLimit-Reset"] as? String,
                          let resetTimestamp = Double(resetString) {
                    let resetDate = Date(timeIntervalSince1970: resetTimestamp)
                    let calculatedDelay = resetDate.timeIntervalSince(Date())
                    if calculatedDelay > 0 && calculatedDelay < 30.0 { // Only use if reasonable
                        delay = calculatedDelay
                    }
                }
                
                // One more try, never sooner than the server asked and spread
                // upward so phones limited together don't return together;
                // a long wait fails instead (`RequestRetryPolicy`)
                if let wait = RequestRetryPolicy.retryDelay(
                    replaySafe: RequestRetryPolicy.replaySafe(method: method.rawValue, callerSaysSo: replaySafe),
                    failure: .http(429), attempt: retryCount + 1, retryAfter: delay, random: Double.random(in: 0..<1)) {
                    if self.logLevel >= .minimal {
                        Logger.warning("Retrying rate-limited request in \(String(format: "%.1f", wait)) seconds (attempt \(retryCount + 1)/1)")
                    }
                    
                    // Clean up pending request tracking for GET requests
                    if method == .get {
                        let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                        self.clearPendingRequest(requestKey)
                    }
                    
                    // Retry after delay using performRequest
                    DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
                        self.performRequest(
                            endpoint: endpoint,
                            method: method,
                            queryParams: queryParams,
                            body: body,
                            headers: headers,
                            requiresAuth: requiresAuth,
                            replaySafe: replaySafe,
                            retryCount: retryCount + 1,
                            handle: handle,
                            completion: completion
                        )
                    }
                    return
                } else {
                    // No retries for rate limiting or delay too long - fail immediately
                    if self.logLevel >= .minimal {
                        Logger.warning("Rate limited request not retried (retryCount: \(retryCount), delay: \(delay)s) for \(endpoint)")
                    }
                    
                    // Clean up pending request tracking for GET requests
                    if method == .get {
                        let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                        self.clearPendingRequest(requestKey)
                    }
                    
                    completion(.failure(.rateLimited(retryAfter: min(delay, 30.0))))
                    return
                }
                
            case 500..<600:
                // Log server errors with detailed information
                var errorMessage = "HTTP \(httpResponse.statusCode) Server Error"
                var isFirestoreIndexError = false
                
                if let data = data, let errorString = String(data: data, encoding: .utf8) {
                    Logger.error("\(errorMessage): \(errorString)")
                    
                    // Check if this is a Firestore index error (should not be retried automatically)
                    if errorString.contains("FAILED_PRECONDITION") || 
                       errorString.contains("requires an index") ||
                       errorString.contains("composite index") {
                        isFirestoreIndexError = true
                        if self.logLevel >= .errors {
                            Logger.error("Detected Firestore index error - will not retry automatically")
                        }
                    }
                } else {
                    Logger.error(errorMessage)
                }
                
                // Clean up pending request tracking for GET requests
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                // One more try for a read after a 500/502, or a 503 that
                // says when to come back. A write is not sent again: the
                // server may have performed it before failing. Never for a
                // missing-index error, which a retry can't fix.
                let retryAfter = RequestRetryPolicy.retryAfterSeconds(httpResponse.value(forHTTPHeaderField: "Retry-After"))
                if !isFirestoreIndexError,
                   let wait = RequestRetryPolicy.retryDelay(
                       replaySafe: RequestRetryPolicy.replaySafe(method: method.rawValue, callerSaysSo: replaySafe),
                       failure: .http(httpResponse.statusCode), attempt: retryCount + 1,
                       retryAfter: retryAfter, random: Double.random(in: 0..<1)) {
                    if self.logLevel >= .minimal {
                        Logger.warning("Retrying server error \(httpResponse.statusCode) for \(endpoint) in \(String(format: "%.1f", wait)) seconds")
                    }
                    
                    DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
                        self.performRequest(
                            endpoint: endpoint,
                            method: method,
                            queryParams: queryParams,
                            body: body,
                            headers: headers,
                            requiresAuth: requiresAuth,
                            replaySafe: replaySafe,
                            retryCount: retryCount + 1,
                            handle: handle,
                            completion: completion
                        )
                    }
                    return
                }
                
                completion(.failure(.serverError))
                return
                
            default:
                // Log any other HTTP errors
                if let data = data, let errorString = String(data: data, encoding: .utf8) {
                    Logger.error("HTTP \(httpResponse.statusCode) Unexpected Error: \(errorString)")
                }
                
                // Clean up pending request tracking for GET requests
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                completion(.failure(.httpError(httpResponse.statusCode, data)))
                return
            }
            
            // Ensure we have data
            guard let data = data else {
                if self.logLevel >= .errors {
                    Logger.debug("❌ ERROR APIService: No data in response for \(endpoint)")
                }
                completion(.failure(.invalidResponse))
                return
            }
            
            if self.logLevel == .verbose {
                Logger.debug("📡 API APIService: Response data size: \(data.count) bytes for \(endpoint)")
                
                // Log raw response for debugging
                if let jsonString = String(data: data, encoding: .utf8) {
                    Logger.debug("📡 API APIService: Raw response preview (first 500 chars): \(String(jsonString.prefix(500)))")
                }
            }
            
            // Parse the data
            do {
                if self.logLevel == .verbose {
                    Logger.debug("📡 API APIService: Attempting to decode response as \(T.self)")
                }
                
                // Special logging for connections endpoint (only in verbose mode)
                if endpoint == "connections" && self.logLevel == .verbose {
                    Logger.debug("🔍 APIService: Decoding connections response...")
                    if let jsonString = String(data: data, encoding: .utf8) {
                        Logger.debug("📡 APIService: Full connections response: \(jsonString)")
                    }
                }
                
                let result = try self.decoder.decode(T.self, from: data)
                if self.logLevel >= .minimal {
                    Logger.debug("✅ SUCCESS APIService: Successfully decoded response for \(endpoint)")
                }
                
                // Remove from pending requests if it was a GET request
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                completion(.success(result))
            } catch {
                Logger.error("Decoding error: \(error.localizedDescription)")
                
                if let decodingError = error as? DecodingError {
                    switch decodingError {
                    case .keyNotFound(let key, let context):
                        Logger.debug("Missing key: '\(key.stringValue)' at path: \(context.codingPath.map { $0.stringValue }.joined(separator: "."))")
                    case .typeMismatch(let type, let context):
                        Logger.debug("Type mismatch for \(type) at path: \(context.codingPath.map { $0.stringValue }.joined(separator: "."))")
                    case .valueNotFound(let type, let context):
                        Logger.debug("Value not found for \(type) at path: \(context.codingPath.map { $0.stringValue }.joined(separator: "."))")
                    case .dataCorrupted(let context):
                        Logger.debug("Data corrupted at path: \(context.codingPath.map { $0.stringValue }.joined(separator: "."))")
                    @unknown default:
                        Logger.debug("Unknown decoding error")
                    }
                }
                
                // Always log the raw JSON data for debugging
                if let jsonString = String(data: data, encoding: .utf8) {
                    Logger.debug("RAW JSON RESPONSE: \(jsonString)")
                } else {
                    Logger.debug("Could not convert data to string")
                }
                
                self.logError(APIError.decodingFailed(error))
                
                // Remove from pending requests if it was a GET request
                if method == .get {
                    let requestKey = self.createRequestKey(endpoint: endpoint, method: method, body: body, queryParams: queryParams)
                    self.clearPendingRequest(requestKey)
                }
                
                completion(.failure(.decodingFailed(error)))
            }
        }
        
        handle?.attach(task)
        task.resume()
    }
    
    /// Requests whose server work routinely runs past 30 s: a longer timeout,
    /// and they keep running if the app goes to the background meanwhile
    static func isLongRunning(endpoint: String) -> Bool {
        endpoint.hasPrefix("import/")
            || endpoint == "circles/advisor"
            || (endpoint.hasPrefix("rewards/venues/") && endpoint.hasSuffix("/scan"))
    }

    // MARK: - Token Refresh
    
    private func refreshAuthToken(completion: @escaping (Result<String, APIError>) -> Void) {
        guard let refreshToken = refreshToken else {
            completion(.failure(.unauthorized))
            return
        }
        
        let endpoint = "auth/refresh-token"
        let body = ["refreshToken": refreshToken]
        
        request(
            endpoint: endpoint,
            method: .post,
            body: body,
            requiresAuth: false
        ) { (result: Result<RefreshTokenResponse, APIError>) in
            switch result {
            case .success(let response):
                if let newToken = response.token {
                    completion(.success(newToken))
                } else {
                    completion(.failure(.unauthorized))
                }
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }
    
    // MARK: - Logging Utilities
    
    private func logRequest(_ request: URLRequest) {
        Logger.debug("REQUEST: \(request.httpMethod ?? "GET") \(request.url?.absoluteString ?? "no_url")")
        
        if let headers = request.allHTTPHeaderFields, !headers.isEmpty {
            Logger.debug("HEADERS: \(headers)")
        }
        
        if let body = request.httpBody, !body.isEmpty {
            logJSON(from: body, prefix: "BODY: ")
        }
    }
    
    private func logResponse(_ response: HTTPURLResponse, data: Data?) {
        let level: LogLevel = response.statusCode >= 400 ? .warning : .debug
        Logger.log(level: level, message: "RESPONSE: \(response.statusCode) - \(response.url?.absoluteString ?? "no_url")")
        
        if response.statusCode >= 400, let data = data, !data.isEmpty {
            logJSON(from: data, prefix: "ERROR BODY: ")
        }
    }
    
    private func logError(_ error: APIError) {
        Logger.error("API ERROR: \(error.localizedDescription)")
    }
    
    private func logJSON(from data: Data, prefix: String = "") {
        do {
            let json = try JSONSerialization.jsonObject(with: data)
            let prettyData = try JSONSerialization.data(withJSONObject: json, options: .prettyPrinted)
            if let prettyString = String(data: prettyData, encoding: .utf8) {
                Logger.debug("\(prefix)\(prettyString)")
            }
        } catch {
            if let string = String(data: data, encoding: .utf8) {
                Logger.debug("\(prefix)\(string)")
            }
        }
    }
}

// MARK: - Response Types

struct RefreshTokenResponse: Decodable {
    let success: Bool
    let token: String?
    let expiresIn: Int?
}

extension APIService {
    /// This build's marketing version (`X-App-Version`) and build number
    /// (`X-App-Build`). The server gates features on them: a home card about a
    /// new feature, a widget that needs this build (Can I Pet Dat Dog), push
    /// buttons that only exist in newer builds. Every channel that talks to
    /// the backend sends them — the widget channel included.
    static func addAppVersionHeaders(to request: inout URLRequest) {
        if let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String {
            request.setValue(version, forHTTPHeaderField: "X-App-Version")
        }
        if let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String {
            request.setValue(build, forHTTPHeaderField: "X-App-Build")
        }
    }
}


/// Cancels one `APIService.request`. The request may be waiting (throttle,
/// token refresh, retry) or in flight; either way it stops and its completion
/// never runs. Thread-safe.
final class APIRequestHandle {
    private let lock = NSLock()
    private var cancelled = false
    private var task: URLSessionTask?

    var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }

    func cancel() {
        lock.lock()
        cancelled = true
        let running = task
        task = nil
        lock.unlock()
        running?.cancel()
    }

    /// The task now carrying the request (retries attach a fresh one).
    func attach(_ newTask: URLSessionTask) {
        lock.lock()
        if cancelled { lock.unlock(); newTask.cancel(); return }
        task = newTask
        lock.unlock()
    }
}
