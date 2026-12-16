import Foundation

class MessagingManager {
    static let shared = MessagingManager()
    
    private(set) var conversations: [Conversation] = []
    private(set) var activeMessages: [String: [Message]] = [:] // conversationId: messages
    private(set) var unreadCount: Int = 0
    private(set) var isLoadingConversations = false
    /// True once a conversation list has arrived (cache or server), even an empty one
    private(set) var hasLoadedConversations = false
    private(set) var isLoadingMessages = false
    private(set) var error: String?
    
    private let messagingService = MessagingService.shared
    private var authObserverId = "MessagingManager"
    private var messagePollingTimer: Timer?
    private var isMessagesTabActive = false
    /// The poll should run whenever the app is on screen. The timer itself
    /// is nil in the background, so it can't be what says this.
    private var pollingWanted = false
    /// Signed in while the app was off screen (a launch iOS made in the
    /// background): the first load waits until someone is looking
    private var startPending = false
    /// The chats on screen now: the only ones a check refreshes
    private var openChats: Set<String> = []
    
    // Cache properties
    private var conversationsCache: [Conversation]?
    private var conversationsCacheTime: Date?
    private let cacheValidityDuration: TimeInterval = 30 // 30 seconds cache
    
    // Track conversations marked as read locally to prevent server overwrite
    private var locallyMarkedAsRead: Set<String> = []
    
    private init() {
        setupAuthListener()
        // The stream started or stopped delivering: poll slower or faster
        NotificationCenter.default.addObserver(forName: .liveStreamHealthChanged, object: nil, queue: .main) { [weak self] _ in
            self?.updatePollingInterval()
        }
        // Off screen nothing polls (with audio or location running the
        // timer used to keep firing in the background); back on screen it
        // restarts with one refresh of everything
        NotificationCenter.default.addObserver(forName: .appLeftScreen, object: nil, queue: .main) { [weak self] _ in
            self?.messagePollingTimer?.invalidate()
            self?.messagePollingTimer = nil
        }
        NotificationCenter.default.addObserver(forName: .appCameOnScreen, object: nil, queue: .main) { [weak self] _ in
            guard let self, AuthService.shared.getToken() != nil else { return }
            let firstLoad = self.startPending
            self.startPending = false
            self.updatePollingInterval()
            guard firstLoad || self.pollingWanted else { return }
            self.loadConversations(forceRefresh: !firstLoad)
            self.refreshOpenChats()
            self.updateUnreadCount()
        }
        // A message arrived on the stream: show it now, not at the next check
        SSEService.shared.addDelegate(self)
    }
    
    private func setupAuthListener() {
        // Listen for authentication changes
        // Logger.debug("🔍 MessagingManager: Setting up auth listener")
        AuthService.shared.addAuthStateListener(id: authObserverId) { [weak self] isAuthenticated in
            // Logger.debug("🔍 MessagingManager: Auth state changed to: \(isAuthenticated)")
            if isAuthenticated {
                self?.startMessaging()
            } else {
                self?.stopMessaging()
            }
        }
    }
    
    // MARK: - Messaging Lifecycle
    
    private func startMessaging() {
        // Logger.debug("🔍 MessagingManager: startMessaging called")
        guard AppPresence.shared.isOnScreen else {
            startPending = true
            return
        }
        loadConversations()
        // Message polling disabled - using SSE for real-time updates
        // startMessagePolling()
        updateUnreadCount(reuseRecent: true)
    }
    
    // Public method to force initialization when we know we're authenticated
    func ensureInitialized() {
        // Logger.debug("🔍 MessagingManager: ensureInitialized called")
        // Logger.debug("🔍 MessagingManager: Has token = \(AuthService.shared.getToken() != nil)")
        
        // If we have a token but messaging hasn't started, start it now
        if AuthService.shared.getToken() != nil && !pollingWanted {
            // Logger.debug("🔍 MessagingManager: Token exists but messaging not started, starting now")
            startMessaging()
        }
    }
    
    private func stopMessaging() {
        unreadCountLoad.reset()
        pollingWanted = false
        startPending = false
        openChats = []
        stopMessagePolling()
        clearData()
    }
    
    private func clearData() {
        conversations = []
        hasLoadedConversations = false
        activeMessages = [:]
        unreadCount = 0
        conversationsCache = nil
        conversationsCacheTime = nil
        locallyMarkedAsRead = []
    }
    
    // Public method to clear cache on logout
    func clearCache() {
        clearData()
    }
    
    // MARK: - Tab Management
    
    func setMessagesTabActive(_ isActive: Bool) {
        // Logger.debug("🔍 MessagingManager: Messages tab active: \(isActive)")
        isMessagesTabActive = isActive
        pollingWanted = true
        updatePollingInterval()
        
        // Force refresh when tab becomes active
        if isActive {
            loadConversations(forceRefresh: true)
            updateUnreadCount()
        }
    }
    
    // MARK: - Polling (temporary until real-time is implemented)
    
    private func startMessagePolling() {
        updatePollingInterval()
    }
    
    private func updatePollingInterval() {
        // Stop existing timer
        messagePollingTimer?.invalidate()
        messagePollingTimer = nil
        guard pollingWanted, AppPresence.shared.isOnScreen else { return }
        
        // With a healthy live stream new messages arrive on it and this is
        // only a safety net; without one it is the only way they arrive
        // (capacity audit, 2026-12-09: every open app asked every 10 s).
        let interval = RealtimePolicy.messagePollInterval(
            messagesTabActive: isMessagesTabActive,
            streamHealthy: SSEService.shared.isHealthy,
            config: ClientConfigService.shared.config.realtime)
        
        // Start new timer with appropriate interval
        messagePollingTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
            self?.pollTick()
        }
    }

    /// One periodic check: the unread count, and the list or the open chat
    /// only when the count moved or there is no stream to bring them
    /// (`RealtimePolicy.messageTick`). It used to reload all three each time.
    private func pollTick() {
        let chatOpen = !openChats.isEmpty
        let tick = RealtimePolicy.messageTick(streamHealthy: SSEService.shared.isHealthy,
                                              conversationsVisible: isMessagesTabActive,
                                              chatOpen: chatOpen)
        if tick.list { loadConversations() }
        if tick.openChat { refreshOpenChats() }
        updateUnreadCount { [weak self] changed in
            guard let self else { return }
            let more = RealtimePolicy.afterUnreadCount(changed: changed, chatOpen: !self.openChats.isEmpty, tick: tick)
            if more.list { self.loadConversations(forceRefresh: true) }
            if more.openChat { self.refreshOpenChats() }
        }
    }

    // MARK: - Open chats

    /// A chat came on screen / left it (`ChatViewController`)
    func chatDidAppear(_ conversationId: String) {
        openChats.insert(conversationId)
    }

    func chatDidDisappear(_ conversationId: String) {
        openChats.remove(conversationId)
    }
    
    private func stopMessagePolling() {
        messagePollingTimer?.invalidate()
        messagePollingTimer = nil
    }
    
    /// Fetches the chats on screen. It used to fetch every chat opened
    /// since launch, on every check.
    private func refreshOpenChats() {
        for conversationId in openChats {
            messagingService.fetchMessages(conversationId: conversationId, limit: 50, before: nil) { [weak self] result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let messages):
                        // Check if there are new messages
                        let oldCount = self?.activeMessages[conversationId]?.count ?? 0
                        let newCount = messages.count
                        
                        // Update messages
                        self?.activeMessages[conversationId] = messages
                        
                        // Post notification if there are new messages
                        if newCount > oldCount {
                            // Invalidate conversation cache when new messages arrive
                            self?.conversationsCache = nil
                            self?.conversationsCacheTime = nil
                            
                            NotificationCenter.default.post(
                                name: .newMessagesReceived,
                                object: nil,
                                userInfo: ["conversationId": conversationId]
                            )
                        }
                    case .failure(let error):
                        // Logger.debug("⚠️ MessagingManager: Failed to refresh messages for conversation \(conversationId): \(error)")
                        break
                    }
                }
            }
        }
    }
    
    // MARK: - Conversations
    
    func loadConversations(forceRefresh: Bool = false) {
        // Logger.debug("🔍 MessagingManager: loadConversations called (forceRefresh: \(forceRefresh))")
        // Logger.debug("🔍 MessagingManager: Has auth token = \(AuthService.shared.getToken() != nil)")
        
        // Skip auth check if we have a token - this is a workaround for auth state detection issues
        guard AuthService.shared.getToken() != nil else {
            // Logger.debug("⚠️ MessagingManager: No auth token, skipping conversation load")
            return
        }
        
        // Check cache validity unless force refresh is requested
        if !forceRefresh, let cachedConversations = conversationsCache, let cacheTime = conversationsCacheTime {
            let cacheAge = Date().timeIntervalSince(cacheTime)
            if cacheAge < cacheValidityDuration {
                // Using cached conversations
                self.conversations = cachedConversations
                didLoadConversations()
                return
            }
        }
        
        // Don't load if already loading
        guard !isLoadingConversations else {
            // Logger.debug("🔍 MessagingManager: Already loading conversations, skipping duplicate request")
            return
        }
        
        isLoadingConversations = true
        
        messagingService.fetchConversations { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoadingConversations = false
                
                switch result {
                case .success(let fetchedConversations):
                    // Logger.debug("🔍 MessagingManager: Fetched \(fetchedConversations.count) conversations successfully")
                    
                    // Preserve locally marked as read status
                    var updatedConversations = fetchedConversations
                    if let currentUserId = AuthService.shared.getUserId() {
                        for i in 0..<updatedConversations.count {
                            let conversationId = updatedConversations[i].id
                            if self?.locallyMarkedAsRead.contains(conversationId) == true {
                                // Preserve the local read status
                                updatedConversations[i].unreadCounts?[currentUserId] = 0
                                Logger.debug("🔍 MessagingManager: Preserving local read status for conversation \(conversationId)")
                            }
                        }
                    }
                    
                    let sortedConversations = updatedConversations.sorted { conv1, conv2 in
                        // Sort by last message time, most recent first
                        let time1 = conv1.lastMessageTime ?? conv1.createdAt
                        let time2 = conv2.lastMessageTime ?? conv2.createdAt
                        return time1 > time2
                    }
                    
                    // Update cache
                    self?.conversationsCache = sortedConversations
                    self?.conversationsCacheTime = Date()
                    
                    self?.conversations = sortedConversations
                    self?.didLoadConversations()
                case .failure(let error):
                    // Logger.debug("⚠️ MessagingManager: Failed to fetch conversations: \(error.localizedDescription)")
                    self?.error = error.localizedDescription
                }
            }
        }
    }
    
    
    /// The list is known (even when it's empty): the Messages tab can stop
    /// loading and show the conversations, or what to do without any. Before
    /// this the tab only found out from its 5-second poll, which stopped for
    /// good once you left the tab, so a new user saw a blank screen.
    private func didLoadConversations() {
        hasLoadedConversations = true
        NotificationCenter.default.post(name: .conversationsUpdated, object: nil)
    }

    // MARK: - Messages
    
    func loadMessages(for conversationId: String, limit: Int = 50, before: String? = nil, showLoading: Bool = true) {
        Logger.debug("🔍 MessagingManager: loadMessages called for conversationId: \(conversationId)")
        Logger.debug("🔍 MessagingManager: limit: \(limit), before: \(before ?? "nil"), showLoading: \(showLoading)")
        
        if showLoading {
            isLoadingMessages = true
        }
        
        Logger.debug("🔍 MessagingManager: Calling messagingService.fetchMessages...")
        messagingService.fetchMessages(conversationId: conversationId, limit: limit, before: before) { [weak self] result in
            DispatchQueue.main.async {
                if showLoading {
                    self?.isLoadingMessages = false
                }
                
                switch result {
                case .success(let messages):
                    Logger.debug("✅ MessagingManager: Successfully fetched \(messages.count) messages for conversationId: \(conversationId)")
                    
                    if before == nil {
                        // Initial load or refresh
                        Logger.debug("🔍 MessagingManager: Initial load - storing \(messages.count) messages")
                        self?.activeMessages[conversationId] = messages
                    } else {
                        // Pagination - append older messages
                        var existingMessages = self?.activeMessages[conversationId] ?? []
                        Logger.debug("🔍 MessagingManager: Pagination - appending \(messages.count) messages to existing \(existingMessages.count)")
                        existingMessages.append(contentsOf: messages)
                        self?.activeMessages[conversationId] = existingMessages
                    }
                    
                    // Post notification that new messages were received
                    Logger.debug("🔍 MessagingManager: Posting NewMessagesReceived notification")
                    NotificationCenter.default.post(
                        name: .newMessagesReceived,
                        object: nil,
                        userInfo: ["conversationId": conversationId]
                    )
                    
                case .failure(let error):
                    Logger.debug("❌ MessagingManager: Failed to fetch messages: \(error.localizedDescription)")
                    self?.error = error.localizedDescription
                }
            }
        }
    }
    
    func sendMessage(
        conversationId: String,
        type: MessageType,
        content: String? = nil,
        mediaUrl: String? = nil,
        metadata: [String: Any]? = nil,
        completion: @escaping (Result<Message, Error>) -> Void
    ) {
        messagingService.sendMessage(
            conversationId: conversationId,
            type: type,
            content: content,
            mediaUrl: mediaUrl,
            metadata: metadata
        ) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let message):
                    // Add message to active messages
                    var messages = self?.activeMessages[conversationId] ?? []
                    messages.append(message)
                    self?.activeMessages[conversationId] = messages
                    
                    // Update conversation's last message
                    if let index = self?.conversations.firstIndex(where: { $0.id == conversationId }) {
                        var conversation = self?.conversations[index]
                        conversation?.lastMessage = message.displayContent
                        conversation?.lastMessageTime = message.createdAt
                        conversation?.lastMessageSenderId = message.senderId
                        conversation?.lastMessageSenderName = message.senderDetails?.displayName
                        
                        if let updatedConversation = conversation {
                            self?.conversations[index] = updatedConversation
                            
                            // Move to top of list
                            self?.conversations.remove(at: index)
                            self?.conversations.insert(updatedConversation, at: 0)
                            
                            // Update cache with the reordered conversations
                            self?.conversationsCache = self?.conversations
                        }
                    }
                    
                    completion(.success(message))
                case .failure(let error):
                    self?.error = error.localizedDescription
                    completion(.failure(error))
                }
            }
        }
    }
    
    func markMessagesAsRead(conversationId: String, messageIds: [String]) {
        messagingService.markMessagesAsRead(conversationId: conversationId, messageIds: messageIds) { [weak self] result in
            DispatchQueue.main.async {
                if case .success = result {
                    // Update local unread count
                    if let index = self?.conversations.firstIndex(where: { $0.id == conversationId }) {
                        var conversation = self?.conversations[index]
                        if let currentUserId = AuthService.shared.getUserId() {
                            conversation?.unreadCounts?[currentUserId] = 0
                        }
                        
                        if let updatedConversation = conversation {
                            self?.conversations[index] = updatedConversation
                            // Update cache with the modified conversation
                            self?.conversationsCache = self?.conversations
                            
                            // Remove from locally marked set since it's now synced with server
                            self?.locallyMarkedAsRead.remove(conversationId)
                            
                            // Post notification that conversations have been updated
                            NotificationCenter.default.post(
                                name: .conversationsUpdated,
                                object: nil,
                                userInfo: ["conversationId": conversationId]
                            )
                        }
                    }
                    
                    // Update global unread count
                    self?.updateUnreadCount()
                }
            }
        }
    }
    
    // MARK: - Unread Count
    
    /// `then`: whether the count differs from the one held (false when the
    /// request failed).
    /// `messages/unread-count`. Sign-in and the launch preload asked one
    /// after the other (capacity audit, 2026-12-16): a caller that passes
    /// `reuseRecent` takes the answer that just came back.
    private let unreadCountLoad = RecentLoad<UnreadCountResponse>()

    /// `reuseRecent`: a launch caller only. The poll, a stream message and
    /// anything the person did always ask.
    func updateUnreadCount(reuseRecent: Bool = false, then: ((_ changed: Bool) -> Void)? = nil) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.updateUnreadCount(reuseRecent: reuseRecent, then: then) }
            return
        }
        unreadCountLoad.load(mayReuse: reuseRecent, fetch: { [messagingService] done in
            messagingService.getUnreadCount(completion: done)
        }) { [weak self] result in
            DispatchQueue.main.async {
                var changed = false
                defer { then?(changed) }
                if case .success(let response) = result {
                    let oldCount = self?.unreadCount ?? 0
                    self?.unreadCount = response.totalUnread
                    changed = oldCount != response.totalUnread
                    
                    // Post notification if count changed
                    if oldCount != response.totalUnread {
                        // Invalidate cache when unread count changes
                        self?.conversationsCache = nil
                        self?.conversationsCacheTime = nil
                        
                        NotificationCenter.default.post(
                            name: .unreadMessagesCountChanged,
                            object: nil
                        )
                    }
                }
            }
        }
    }
    
    // MARK: - Helper Methods
    
    func getMessages(for conversationId: String) -> [Message] {
        return activeMessages[conversationId] ?? []
    }
    
    func getConversation(by id: String) -> Conversation? {
        return conversations.first { $0.id == id }
    }
    
    // Mark conversation as read locally (optimistic update)
    func markConversationAsReadLocally(_ conversationId: String) {
        guard let currentUserId = AuthService.shared.getUserId(),
              let index = conversations.firstIndex(where: { $0.id == conversationId }) else { 
            Logger.debug("⚠️ MessagingManager: Could not find conversation or user ID")
            return 
        }
        
        var conversation = conversations[index]
        let previousUnreadCount = conversation.unreadCounts?[currentUserId] ?? 0
        
        Logger.debug("🔍 MessagingManager: Marking conversation \(conversationId) as read locally. Previous unread count: \(previousUnreadCount)")
        
        // Only update if there were unread messages
        if previousUnreadCount > 0 {
            // Update the conversation's unread count
            conversation.unreadCounts?[currentUserId] = 0
            conversations[index] = conversation
            
            // Track this conversation as locally marked read
            locallyMarkedAsRead.insert(conversationId)
            
            // Update cache with new data
            conversationsCache = conversations
            conversationsCacheTime = Date() // Reset cache time
            
            Logger.debug("✅ MessagingManager: Updated conversation unread count to 0 and cache")
            
            // Update global unread count
            unreadCount = max(0, unreadCount - previousUnreadCount)
            
            // Post notifications
            NotificationCenter.default.post(
                name: .unreadMessagesCountChanged,
                object: nil
            )
            
            NotificationCenter.default.post(
                name: .conversationsUpdated,
                object: nil,
                userInfo: ["conversationId": conversationId]
            )
        }
    }
    
    func deleteMessage(messageId: String, conversationId: String) {
        messagingService.deleteMessage(messageId: messageId) { [weak self] result in
            DispatchQueue.main.async {
                if case .success = result {
                    // Update local messages
                    if var messages = self?.activeMessages[conversationId] {
                        // Remove the deleted message from the array
                        messages.removeAll { $0.id == messageId }
                        self?.activeMessages[conversationId] = messages
                    }
                }
            }
        }
    }
    
    func editMessage(messageId: String, conversationId: String, newContent: String, completion: @escaping (Result<Message, Error>) -> Void) {
        messagingService.editMessage(messageId: messageId, content: newContent) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let updatedMessage):
                    // Update local messages
                    if var messages = self?.activeMessages[conversationId] {
                        if let index = messages.firstIndex(where: { $0.id == messageId }) {
                            messages[index] = updatedMessage
                            self?.activeMessages[conversationId] = messages
                        }
                    }
                    completion(.success(updatedMessage))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        }
    }
    
    func deleteConversation(_ conversationId: String, completion: @escaping (Result<Void, Error>) -> Void) {
        messagingService.deleteConversation(conversationId: conversationId) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    // Remove conversation from local array
                    self?.conversations.removeAll { $0.id == conversationId }
                    
                    // Remove messages for this conversation
                    self?.activeMessages.removeValue(forKey: conversationId)
                    
                    // Update cache to reflect deletion
                    self?.conversationsCache = self?.conversations
                    self?.conversationsCacheTime = Date()
                    
                    // Update unread count
                    self?.updateUnreadCount()
                    
                    // Post notification that conversation was deleted
                    NotificationCenter.default.post(
                        name: .conversationDeleted,
                        object: nil,
                        userInfo: ["conversationId": conversationId]
                    )
                    
                    completion(.success(()))
                    
                case .failure(let error):
                    self?.error = error.localizedDescription
                    completion(.failure(error))
                }
            }
        }
    }
    
    func updateConversation(
        conversationId: String,
        name: String? = nil,
        avatar: String? = nil,
        completion: @escaping (Result<Conversation, Error>) -> Void
    ) {
        messagingService.updateConversation(
            conversationId: conversationId,
            name: name,
            avatar: avatar
        ) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let updatedConversation):
                    // Update conversation in local array
                    if let index = self?.conversations.firstIndex(where: { $0.id == conversationId }) {
                        self?.conversations[index] = updatedConversation
                    }
                    
                    completion(.success(updatedConversation))
                    
                case .failure(let error):
                    self?.error = error.localizedDescription
                    completion(.failure(error))
                }
            }
        }
    }
    
    // MARK: - Create or Get Direct Conversation
    
    func createOrGetDirectConversation(with userId: String, completion: @escaping (Result<Conversation, Error>) -> Void) {
        Logger.debug("🔍 MessagingManager: createOrGetDirectConversation called with userId: \(userId)")
        
        messagingService.getOrCreateDirectConversation(with: userId) { [weak self] result in
            DispatchQueue.main.async {
                Logger.debug("🔍 MessagingManager: Received response from getOrCreateDirectConversation")
                
                switch result {
                case .success(let conversation):
                    Logger.debug("✅ MessagingManager: Successfully got/created conversation: \(conversation.id)")
                    
                    // Add to conversations if not already present
                    if let existingIndex = self?.conversations.firstIndex(where: { $0.id == conversation.id }) {
                        Logger.debug("🔍 MessagingManager: Updating existing conversation in list")
                        self?.conversations[existingIndex] = conversation
                    } else {
                        Logger.debug("🔍 MessagingManager: Adding new conversation to list")
                        self?.conversations.insert(conversation, at: 0)
                    }
                    
                    // Update cache to include the new/updated conversation
                    self?.conversationsCache = self?.conversations
                    self?.conversationsCacheTime = Date()
                    
                    completion(.success(conversation))
                case .failure(let error):
                    Logger.debug("❌ MessagingManager: Failed to create/get conversation: \(error)")
                    completion(.failure(error))
                }
            }
        }
    }
    
    func createGroupConversation(participantIds: [String], name: String?, completion: @escaping (Result<Conversation, Error>) -> Void) {
        Logger.debug("🔍 MessagingManager: createGroupConversation called with \(participantIds.count) participants")
        
        messagingService.createGroupConversation(participantIds: participantIds, name: name) { [weak self] result in
            DispatchQueue.main.async {
                Logger.debug("🔍 MessagingManager: Received response from createGroupConversation")
                
                switch result {
                case .success(let conversation):
                    Logger.debug("✅ MessagingManager: Successfully created group conversation: \(conversation.id)")
                    
                    // Add to conversations list at the top
                    self?.conversations.insert(conversation, at: 0)
                    
                    // Update cache to include the new conversation
                    self?.conversationsCache = self?.conversations
                    self?.conversationsCacheTime = Date()
                    
                    completion(.success(conversation))
                case .failure(let error):
                    Logger.debug("❌ MessagingManager: Failed to create group conversation: \(error)")
                    completion(.failure(error))
                }
            }
        }
    }
    
    func toggleNotifications(for conversationId: String, enabled: Bool, completion: @escaping (Result<Void, Error>) -> Void) {
        messagingService.toggleNotifications(conversationId: conversationId, enabled: enabled) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    // Update local conversation
                    if let index = self?.conversations.firstIndex(where: { $0.id == conversationId }),
                       let currentUserId = AuthService.shared.getUserId() {
                        var conversation = self?.conversations[index]
                        if conversation?.notificationSettings == nil {
                            conversation?.notificationSettings = [:]
                        }
                        conversation?.notificationSettings?[currentUserId] = enabled
                        
                        if let updatedConversation = conversation {
                            self?.conversations[index] = updatedConversation
                            self?.conversationsCache = self?.conversations
                        }
                    }
                    completion(.success(()))
                case .failure(let error):
                    completion(.failure(error))
                }
            }
        }
    }
    
}

// MARK: - Live stream
extension MessagingManager: SSEServiceDelegate {
    func sseService(_ service: SSEService, didReceiveEvent event: SSEEvent) {
        guard event.type == .newMessage, pollingWanted, AppPresence.shared.isOnScreen else { return }
        loadConversations(forceRefresh: true)
        refreshOpenChats()
        updateUnreadCount()
    }

    func sseServiceDidConnect(_ service: SSEService) {}
    func sseServiceDidDisconnect(_ service: SSEService, error: Error?) {}
}
