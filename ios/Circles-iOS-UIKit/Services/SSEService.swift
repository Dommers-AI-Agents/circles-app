import Foundation
import UIKit

// MARK: - SSE Event Types
enum SSEEventType: String {
    case connected = "connected"
    case connectionRequest = "connection_request"
    case connectionAccepted = "connection_accepted"
    case connectionDeclined = "connection_declined"
    case newMessage = "new_message"
    case newSuggestion = "new_suggestion"
    case followerAdded = "follower_added"
    case followerRemoved = "follower_removed"
    case followingAdded = "following_added"
    case followingRemoved = "following_removed"
    case newActivity = "new_activity"
    case placeAdded = "place_added"
    case circleCreated = "circle_created"
    case connectionActivity = "connection_activity"
    case onboardingCompleted = "onboarding_completed"
    case momentUploaded = "moment_uploaded"
    case reactionAdded = "reaction_added"
    case commentAdded = "comment_added"
    case checkIn = "check_in"
    case specialsUpdated = "specials_updated"
    /// A new unread notification (data = the notification)
    case newNotification = "new_notification"
    /// The unread notification count after one arrived (data = `{ count }`)
    case notificationCount = "notification_count"
}

// MARK: - SSE Event
struct SSEEvent {
    let type: SSEEventType
    let data: [String: Any]
    let timestamp: Date
}

// MARK: - SSE Service Delegate
protocol SSEServiceDelegate: AnyObject {
    func sseService(_ service: SSEService, didReceiveEvent event: SSEEvent)
    func sseServiceDidConnect(_ service: SSEService)
    func sseServiceDidDisconnect(_ service: SSEService, error: Error?)
}

// MARK: - SSE Service
class SSEService: NSObject {
    static let shared = SSEService()
    
    // MARK: - Properties
    private var eventSource: URLSessionDataTask?
    private var session: URLSession?
    private var isConnected = false
    private var reconnectTimer: Timer?
    /// Reconnect attempts since a stream last stayed healthy
    /// (`RealtimePolicy.nextReconnectAttempt`)
    private var reconnectAttempt = 0
    /// When the open stream delivered its first event
    private var healthySince: Date?
    /// The server's answer when it refused the open attempt (not a 200)
    private var refusedStatus: Int?
    private var refusedRetryAfter: TimeInterval?
    /// The token the server answered 401/403 to. No stream is tried with it
    /// again: only a new token (refresh or sign-in) can get another answer.
    private var refusedToken: String?
    /// The token the open attempt was sent with
    private var streamToken: String?
    /// False while the app is in the background or signed out: a stream that
    /// ends then is not reopened (capacity audit, 2026-12-09)
    private var wantsConnection = false
    /// The server said this stream's lifetime is up (a `stream_end` event)
    private var endedOnPurpose = false
    /// True once the open stream has delivered its first event. Polling
    /// slows down while this holds (`RealtimePolicy.messagePollInterval`).
    private(set) var isHealthy = false {
        didSet {
            guard isHealthy != oldValue else { return }
            NotificationCenter.default.post(name: .liveStreamHealthChanged, object: nil)
        }
    }
    
    // Delegates management
    private var delegates = NSHashTable<AnyObject>.weakObjects()
    
    // Buffer for incomplete data
    private var dataBuffer = ""
    
    private override init() {
        super.init()
        setupSession()
        setupAuthListener()
        setupLifecycle()
    }
    
    // MARK: - Public Methods
    
    func addDelegate(_ delegate: SSEServiceDelegate) {
        delegates.add(delegate)
    }
    
    func removeDelegate(_ delegate: SSEServiceDelegate) {
        delegates.remove(delegate)
    }
    
    func connect() {
        guard AuthService.shared.isLoggedIn,
              let token = AuthService.shared.getToken() else {
            Logger.debug("📡 SSE: Cannot connect - user not authenticated")
            return
        }

        // The server's switch: off = no stream on any phone, polling only
        guard RealtimePolicy.streamEnabled(ClientConfigService.shared.config.realtime) else {
            Logger.debug("📡 SSE: Stream is switched off by the server")
            wantsConnection = false
            return
        }

        // Off screen the stream stays closed, a launch iOS made in the
        // background included; arriving on screen opens it
        guard AppPresence.shared.isOnScreen else {
            Logger.debug("📡 SSE: Not connecting off screen")
            return
        }

        // Refused with this token already: wait for a new one
        if let refusedToken {
            guard refusedToken != token else {
                Logger.debug("📡 SSE: Not connecting, the server refused this sign-in")
                return
            }
            self.refusedToken = nil
        }

        wantsConnection = true

        if isConnected {
            Logger.debug("📡 SSE: Already connected")
            return
        }
        
        // Cancel any pending reconnect
        reconnectTimer?.invalidate()
        reconnectTimer = nil
        
        guard let url = URL(string: "\(APIEnvironment.current.baseURL)/sse/stream") else {
            Logger.debug("📡 SSE: Invalid URL")
            return
        }
        
        var request = URLRequest(url: url)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(RealtimePolicy.streamVersion, forHTTPHeaderField: "X-FC-Stream")
        request.timeoutInterval = TimeInterval.infinity
        
        Logger.debug("📡 SSE: Connecting to \(url)")
        
        // Create data task
        refusedStatus = nil
        refusedRetryAfter = nil
        streamToken = token
        eventSource = session?.dataTask(with: request)
        eventSource?.resume()
        
        isConnected = true
        notifyDelegatesDidConnect()
    }
    
    func disconnect() {
        Logger.debug("📡 SSE: Disconnecting")

        wantsConnection = false
        closeStream()
        notifyDelegatesDidDisconnect(error: nil)
    }

    /// Drop the open stream and any pending reconnect, without deciding
    /// whether a new one is wanted.
    private func closeStream() {
        let task = eventSource
        eventSource = nil
        task?.cancel()
        isConnected = false
        isHealthy = false
        healthySince = nil

        reconnectTimer?.invalidate()
        reconnectTimer = nil

        dataBuffer = ""
    }
    
    // MARK: - Private Methods
    
    private func setupSession() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = TimeInterval.infinity
        config.timeoutIntervalForResource = TimeInterval.infinity
        
        session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }
    
    private func setupAuthListener() {
        AuthService.shared.addAuthStateListener(id: "SSEService") { [weak self] isAuthenticated in
            if isAuthenticated {
                self?.connect()
            } else {
                self?.refusedToken = nil
                self?.disconnect()
            }
        }
        // A new token after the server refused the old one: try again
        NotificationCenter.default.addObserver(forName: .authTokenDidChange, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.refusedToken != nil, !self.isConnected else { return }
            self.reconnectAttempt = 0
            self.connect()
        }
    }
    
    /// The app left the screen: close the stream at once. iOS would suspend
    /// the app with the socket still up, and the server cannot tell, so it
    /// kept the stream (and its database listeners) for minutes after.
    private func setupLifecycle() {
        let center = NotificationCenter.default
        center.addObserver(forName: .appLeftScreen, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            guard self.wantsConnection || self.isConnected else { return }
            Logger.debug("📡 SSE: Background, closing the stream")
            self.wantsConnection = false
            self.closeStream()
            self.notifyDelegatesDidDisconnect(error: nil)
        }
        // On screen (the launch's first arrival or a return): open it, with
        // the backoff forgotten. `AppPresence` decides what counts: the
        // app's own state can't be asked, at willEnterForeground (and early
        // in launch) it still reads .background, which left the stream
        // closed after every return (found in the simulator, 2026-12-09).
        center.addObserver(forName: .appCameOnScreen, object: nil, queue: .main) { [weak self] _ in
            guard let self, !self.isConnected else { return }
            self.reconnectAttempt = 0
            self.connect()
        }
    }

    /// Reopen after an ending. `planned`: the server ended the stream
    /// because its lifetime was up, so nothing is wrong and there is no
    /// backoff. Anything else backs off, obeys the server's Retry-After, and
    /// stops on a refused sign-in (`RealtimePolicy.streamRetry`).
    private func handleReconnect(planned: Bool = false, status: Int? = nil,
                                 retryAfter: TimeInterval? = nil, healthyFor: TimeInterval? = nil) {
        guard wantsConnection, AuthService.shared.isLoggedIn else { return }

        let delay: TimeInterval
        if planned {
            reconnectAttempt = 0
            delay = RealtimePolicy.resumeDelay(random: Double.random(in: 0..<1))
        } else {
            reconnectAttempt = RealtimePolicy.nextReconnectAttempt(previous: reconnectAttempt, healthyFor: healthyFor)
            switch RealtimePolicy.streamRetry(status: status, retryAfter: retryAfter,
                                              attempt: reconnectAttempt, random: Double.random(in: 0..<1)) {
            case .waitForNewToken:
                Logger.debug("📡 SSE: Refused (\(status ?? 0)), waiting for a new sign-in token")
                refusedToken = streamToken
                wantsConnection = false
                reconnectTimer?.invalidate()
                reconnectTimer = nil
                return
            case .after(let seconds):
                delay = seconds
            }
        }

        Logger.debug("📡 SSE: Reconnecting in \(delay) seconds")

        reconnectTimer?.invalidate()
        reconnectTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            self?.connect()
        }
    }
    
    private func processEventData(_ data: String) {
        // Split by double newline to separate events
        let events = data.components(separatedBy: "\n\n")
        
        for eventString in events {
            guard !eventString.isEmpty else { continue }
            
            // Parse event
            var eventData: String?
            
            let lines = eventString.components(separatedBy: "\n")
            for line in lines {
                if line.hasPrefix("data: ") {
                    eventData = String(line.dropFirst(6))
                } else if line.hasPrefix(":") {
                    // Comment line (like heartbeat), ignore
                    continue
                }
            }
            
            // Process event data
            if let eventData = eventData,
               let jsonData = eventData.data(using: .utf8) {
                do {
                    let parsed = try JSONSerialization.jsonObject(with: jsonData) as? [String: Any]
                    // Anything the stream delivers proves it works
                    if parsed != nil {
                        if healthySince == nil { healthySince = Date() }
                        isHealthy = true
                    }
                    // The server ends a stream when its lifetime is up; the
                    // completion that follows reconnects without backoff
                    if (parsed?["type"] as? String) == "stream_end" {
                        endedOnPurpose = true
                        continue
                    }
                    if let json = parsed,
                       let typeString = json["type"] as? String,
                       let eventType = SSEEventType(rawValue: typeString) {
                        
                        let event = SSEEvent(
                            type: eventType,
                            data: json["data"] as? [String: Any] ?? [:],
                            timestamp: Date()
                        )
                        
                        // The event says something changed: what its
                        // listeners fetch must not be an answer sent for
                        // before it (`InFlightRequests`). "connected" says
                        // nothing changed.
                        if eventType != .connected { APIService.shared.noteServerChange() }
                        DispatchQueue.main.async { [weak self] in
                            self?.notifyDelegatesDidReceiveEvent(event)
                        }
                    }
                } catch {
                    Logger.debug("📡 SSE: Error parsing event data: \(error)")
                }
            }
        }
    }
    
    // MARK: - Delegate Notifications
    
    private func notifyDelegatesDidConnect() {
        delegates.allObjects.forEach { delegate in
            (delegate as? SSEServiceDelegate)?.sseServiceDidConnect(self)
        }
    }
    
    private func notifyDelegatesDidDisconnect(error: Error?) {
        delegates.allObjects.forEach { delegate in
            (delegate as? SSEServiceDelegate)?.sseServiceDidDisconnect(self, error: error)
        }
    }
    
    private func notifyDelegatesDidReceiveEvent(_ event: SSEEvent) {
        delegates.allObjects.forEach { delegate in
            (delegate as? SSEServiceDelegate)?.sseService(self, didReceiveEvent: event)
        }
    }
}

// MARK: - URLSessionDataDelegate
extension SSEService: URLSessionDataDelegate {
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let httpResponse = response as? HTTPURLResponse {
            Logger.debug("📡 SSE: Response received with status: \(httpResponse.statusCode)")
            
            if httpResponse.statusCode == 200 {
                completionHandler(.allow)
            } else {
                // The cancel completes this task below, which decides
                // whether and when to try again from what was said here
                if dataTask === eventSource {
                    refusedStatus = httpResponse.statusCode
                    refusedRetryAfter = RequestRetryPolicy.retryAfterSeconds(
                        httpResponse.value(forHTTPHeaderField: "Retry-After"))
                }
                completionHandler(.cancel)
            }
        } else {
            completionHandler(.allow)
        }
    }
    
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let string = String(data: data, encoding: .utf8) else { return }
        
        // Add to buffer
        dataBuffer += string
        
        // Process complete events (ending with double newline)
        while let range = dataBuffer.range(of: "\n\n") {
            let eventData = String(dataBuffer[..<range.lowerBound])
            dataBuffer.removeSubrange(..<range.upperBound)
            
            if !eventData.isEmpty {
                processEventData(eventData + "\n\n")
            }
        }
    }
    
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        Logger.debug("📡 SSE: Connection completed with error: \(error?.localizedDescription ?? "none")")

        // A stream we closed ourselves (background, sign-out, replaced) has
        // already been dealt with
        guard task === eventSource else { return }

        let planned = endedOnPurpose
        let healthyFor = healthySince.map { Date().timeIntervalSince($0) }
        let status = refusedStatus
        let retryAfter = refusedRetryAfter
        endedOnPurpose = false
        healthySince = nil
        refusedStatus = nil
        refusedRetryAfter = nil
        eventSource = nil
        isConnected = false
        isHealthy = false
        dataBuffer = ""
        
        notifyDelegatesDidDisconnect(error: error)
        
        // Reopen after any ending, clean or not, while the app is on screen.
        // A clean ending used to be left closed, so live updates stopped for
        // good when the server's 10-minute limit cut the stream.
        handleReconnect(planned: planned && error == nil && status == nil,
                        status: status, retryAfter: retryAfter, healthyFor: healthyFor)
    }
}

// MARK: - URLSessionDelegate
extension SSEService: URLSessionDelegate {
    func urlSession(_ session: URLSession, didBecomeInvalidWithError error: Error?) {
        Logger.debug("📡 SSE: Session became invalid: \(error?.localizedDescription ?? "unknown error")")
        isConnected = false
        isHealthy = false
        healthySince = nil
        handleReconnect()
    }
}