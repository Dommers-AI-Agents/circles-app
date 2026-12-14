import Foundation
import CoreLocation

struct UserPreferences: Codable {
    let defaultHomeView: String? // "list" or "map"
    let showLocation: Bool?      // others see my city on profile/cards (default true)
    let checkInAudience: String? // check-in "Who's it for?" default (CheckInAudienceChoice)

    init(defaultHomeView: String? = nil, showLocation: Bool? = nil, checkInAudience: String? = nil) {
        self.defaultHomeView = defaultHomeView
        self.showLocation = showLocation
        self.checkInAudience = checkInAudience
    }
}

struct NotificationPreferences: Codable {
    var newMessages: Bool = true
    var newSuggestions: Bool = true
    var newPlaces: Bool = true
    var connectionRequests: Bool = true
    var circleInvites: Bool = true
    var newFollowers: Bool = true
    var dailyDigest: Bool = false
    
    // Weekly summary settings (key kept as dailySummary for server compatibility;
    // the recap has been weekly since 2026-09)
    var dailySummary: Bool = true
    var summaryTime: String = "12:00"
    var timezone: String = "America/New_York"
    
    // Additional notification types
    var socialActivity: Bool = true
    var discoveryPrompts: Bool = true
    var milestones: Bool = true
    var weekendRecommendations: Bool = true
    /// New specials, events and news from stores whose bell you turned on
    var storeAlerts: Bool = true
    var reengagement: Bool = true
    var frequency: String = "normal" // "minimal", "normal", "all"
    /// Location-triggered "you're near <saved place>, check in?" banners
    /// (scheduled on-device; this is the account-level record of the toggle)
    var locationPrompts: Bool = true
    /// "all" or "storesOnly" (Stores I follow only, 2026-11-26): an account
    /// made by scanning a store hears only from its stores until it asks for more
    var mode: String = "all"
    /// Which "Get notified about friends too?" questions were already asked
    var moreAsked: [String: Bool] = [:]
    
    // Quiet hours
    var quietHoursEnabled: Bool = false
    var quietHoursStart: String = "22:00"
    var quietHoursEnd: String = "08:00"
    
    // Default initializer
    init() {
        // All properties already have default values assigned above
    }
    
    // Custom decoder to handle missing fields with default values
    enum CodingKeys: String, CodingKey {
        case newMessages, newSuggestions, newPlaces, connectionRequests, circleInvites, newFollowers, dailyDigest
        case dailySummary, summaryTime, timezone
        case socialActivity, discoveryPrompts, milestones, weekendRecommendations, reengagement, frequency, locationPrompts
        case storeAlerts
        case mode, moreAsked
        case quietHoursEnabled, quietHoursStart, quietHoursEnd
    }
    
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        
        // Use decodeIfPresent with fallback to default values
        newMessages = try container.decodeIfPresent(Bool.self, forKey: .newMessages) ?? true
        newSuggestions = try container.decodeIfPresent(Bool.self, forKey: .newSuggestions) ?? true
        newPlaces = try container.decodeIfPresent(Bool.self, forKey: .newPlaces) ?? true
        connectionRequests = try container.decodeIfPresent(Bool.self, forKey: .connectionRequests) ?? true
        circleInvites = try container.decodeIfPresent(Bool.self, forKey: .circleInvites) ?? true
        newFollowers = try container.decodeIfPresent(Bool.self, forKey: .newFollowers) ?? true
        dailyDigest = try container.decodeIfPresent(Bool.self, forKey: .dailyDigest) ?? false
        
        // Daily summary settings
        dailySummary = try container.decodeIfPresent(Bool.self, forKey: .dailySummary) ?? true
        summaryTime = try container.decodeIfPresent(String.self, forKey: .summaryTime) ?? "12:00"
        timezone = try container.decodeIfPresent(String.self, forKey: .timezone) ?? "America/New_York"
        
        // Additional notification types
        socialActivity = try container.decodeIfPresent(Bool.self, forKey: .socialActivity) ?? true
        discoveryPrompts = try container.decodeIfPresent(Bool.self, forKey: .discoveryPrompts) ?? true
        milestones = try container.decodeIfPresent(Bool.self, forKey: .milestones) ?? true
        weekendRecommendations = try container.decodeIfPresent(Bool.self, forKey: .weekendRecommendations) ?? true
        storeAlerts = try container.decodeIfPresent(Bool.self, forKey: .storeAlerts) ?? true
        reengagement = try container.decodeIfPresent(Bool.self, forKey: .reengagement) ?? true
        frequency = try container.decodeIfPresent(String.self, forKey: .frequency) ?? "normal"
        locationPrompts = try container.decodeIfPresent(Bool.self, forKey: .locationPrompts) ?? true
        mode = try container.decodeIfPresent(String.self, forKey: .mode) ?? "all"
        moreAsked = (try? container.decodeIfPresent([String: Bool].self, forKey: .moreAsked)) ?? [:]
        
        // Quiet hours
        quietHoursEnabled = try container.decodeIfPresent(Bool.self, forKey: .quietHoursEnabled) ?? false
        quietHoursStart = try container.decodeIfPresent(String.self, forKey: .quietHoursStart) ?? "22:00"
        quietHoursEnd = try container.decodeIfPresent(String.self, forKey: .quietHoursEnd) ?? "08:00"
    }
}

struct User: Codable, Identifiable {
    let id: String
    let email: String?
    let displayName: String
    let firstName: String?
    let lastName: String?
    let phoneNumber: String?
    let profilePicture: String?
    let bio: String?
    let location: String?
    let zipcode: String?
    let friends: [String]?
    let friendRequests: [String]?
    let circleOrder: [String]?
    let preferences: UserPreferences?
    let createdAt: Date?
    let connectionStatus: String? // "connected", "pending", or nil
    let connectionDirection: String? // "incoming" or "outgoing" for pending connections
    let connectionId: String? // ID of the connection document
    
    // Instagram-style follower system
    let followers: [String]?
    let following: [String]?
    let followersCount: Int?
    let followingCount: Int?
    
    // Connections count (LinkedIn-style professional network)
    let connectionsCount: Int?
    
    // Places count (total places across all circles)
    let placesCount: Int?
    
    // Circles count (total circles created by user)
    let circlesCount: Int?
    
    // Pinned places (max 6)
    let pinnedPlaces: [String]?
    
    // Whether the current user is following this user (for other user profiles)
    let isFollowing: Bool?

    // Whether this user follows the current user. Combined with isFollowing
    // this gives the relationship tier: neither = stranger, isFollowing only =
    // one-way, both = mutual (which is when we offer Connect).
    let followsYou: Bool?

    // Flag to identify fake profiles for onboarding
    let isFakeProfile: Bool?

    /// A private profile (Wes, 2026-11-02): only followers and connections
    /// see its circles, and following takes the owner's yes.
    let profilePrivate: Bool?
    /// The viewer asked to follow this private profile and is still waiting.
    let followRequested: Bool?
    
    // Notification preferences
    let notificationPreferences: NotificationPreferences?
    
    // Subscription fields
    let subscriptionStatus: String?
    let subscriptionExpiryDate: Date?
    let trialStartDate: Date?
    let trialEndDate: Date?
    
    // Referral fields
    let referralCode: String?
    let referredBy: String?
    let referralCount: Int
    let referralRewards: [ReferralReward]?
    
    // Discovery fields
    let isVerified: Bool?
    let username: String?
    let discoveryType: String? // "popular", "nearby", "friendsOfFriends"
    let distance: Double? // Distance in km for nearby users
    let mutualConnectionsCount: Int?
    let mutualConnectionNames: [String]?
    let matchType: String? // "name", "email", "username" for search results
    /// Why the server is suggesting this person, already phrased for display
    /// (e.g. "Also saved Café Mogador + 5 more"). Built by suggestionEngine, so
    /// the client never has to guess a reason from a bare discovery type.
    let suggestionReason: String?

    /// Brand storefront: set when this account is a business (KnightATV-style
    /// virtual store or a venue owner with a storefront). Drives the store
    /// card on profiles and the STORE chip in people lists.
    let isBusiness: Bool?
    let storefront: UserStorefront?
    /// Where the phone last said it was (posted on app open), and where the
    /// saves cluster. Own profile only; the home search's last resorts.
    var lastKnownLocation: UserCoordinate? = nil
    var assumedLocation: UserCoordinate? = nil
    /// People the viewer knows (connections first) who follow this person,
    /// up to three, and how many in all: "Followed by Ann, Bob + 2 you know"
    var knownBy: [KnownPerson]? = nil
    var knownByCount: Int? = nil
    /// When they last used the app (public card field), for "Recently active"
    var lastActive: Date? = nil
    /// Following list only: position in the follow order, higher = followed
    /// more recently (the server's `following` array is in follow order)
    var followRank: Int? = nil
    /// Connections only, set on this phone: when the connection was accepted
    var connectedAt: Date? = nil
    /// Account-level "who can see my activity" grid. Own profile only (the
    /// server strips it from everyone else's view); nil means all allowed.
    let activityPrivacy: ActivityPrivacy?
    
    enum CodingKeys: String, CodingKey {
        case id = "_id"
        case email, displayName, firstName, lastName, phoneNumber, profilePicture, bio, location, zipcode, friends, friendRequests, circleOrder, preferences, createdAt, connectionStatus, connectionDirection, connectionId, followers, following, followersCount, followingCount, connectionsCount, placesCount, circlesCount, pinnedPlaces, isFollowing, isFakeProfile, notificationPreferences
        case subscriptionStatus, subscriptionExpiryDate, trialStartDate, trialEndDate
        case referralCode, referredBy, referralCount, referralRewards
        case isVerified, username, discoveryType, distance, mutualConnectionsCount, mutualConnectionNames, matchType
        case followsYou, suggestionReason
        case profilePrivate, followRequested
        case isBusiness, storefront
        case lastKnownLocation, assumedLocation
        case knownBy, knownByCount
        case lastActive, followRank
        case activityPrivacy
    }
    
    // Convenience initializer for creating User objects directly
    public init(id: String, email: String? = nil, displayName: String, firstName: String? = nil, lastName: String? = nil, phoneNumber: String? = nil, profilePicture: String?, bio: String?, location: String?, zipcode: String? = nil, friends: [String]?, friendRequests: [String]?, circleOrder: [String]? = nil, preferences: UserPreferences? = nil, createdAt: Date? = nil, connectionStatus: String? = nil, connectionDirection: String? = nil, connectionId: String? = nil, followers: [String]? = nil, following: [String]? = nil, followersCount: Int? = nil, followingCount: Int? = nil, connectionsCount: Int? = nil, placesCount: Int? = nil, circlesCount: Int? = nil, pinnedPlaces: [String]? = nil, isFollowing: Bool? = nil, isFakeProfile: Bool? = nil, notificationPreferences: NotificationPreferences? = nil, subscriptionStatus: String? = nil, subscriptionExpiryDate: Date? = nil, trialStartDate: Date? = nil, trialEndDate: Date? = nil, referralCode: String? = nil, referredBy: String? = nil, referralCount: Int = 0, referralRewards: [ReferralReward]? = nil, isVerified: Bool? = nil, username: String? = nil, discoveryType: String? = nil, distance: Double? = nil, mutualConnectionsCount: Int? = nil, mutualConnectionNames: [String]? = nil, matchType: String? = nil, followsYou: Bool? = nil, suggestionReason: String? = nil, isBusiness: Bool? = nil, storefront: UserStorefront? = nil, activityPrivacy: ActivityPrivacy? = nil, profilePrivate: Bool? = nil, followRequested: Bool? = nil) {
        self.id = id
        self.email = email
        self.displayName = displayName
        self.firstName = firstName
        self.lastName = lastName
        self.phoneNumber = phoneNumber
        self.profilePicture = profilePicture
        self.bio = bio
        self.location = location
        self.zipcode = zipcode
        self.friends = friends
        self.friendRequests = friendRequests
        self.circleOrder = circleOrder
        self.preferences = preferences
        self.createdAt = createdAt
        self.connectionStatus = connectionStatus
        self.connectionDirection = connectionDirection
        self.connectionId = connectionId
        self.followers = followers
        self.following = following
        self.followersCount = followersCount
        self.followingCount = followingCount
        self.connectionsCount = connectionsCount
        self.placesCount = placesCount
        self.circlesCount = circlesCount
        self.pinnedPlaces = pinnedPlaces
        self.isFollowing = isFollowing
        self.isFakeProfile = isFakeProfile
        self.notificationPreferences = notificationPreferences
        self.subscriptionStatus = subscriptionStatus
        self.subscriptionExpiryDate = subscriptionExpiryDate
        self.trialStartDate = trialStartDate
        self.trialEndDate = trialEndDate
        self.referralCode = referralCode
        self.referredBy = referredBy
        self.referralCount = referralCount
        self.referralRewards = referralRewards
        self.isVerified = isVerified
        self.username = username
        self.discoveryType = discoveryType
        self.distance = distance
        self.mutualConnectionsCount = mutualConnectionsCount
        self.mutualConnectionNames = mutualConnectionNames
        self.matchType = matchType
        self.followsYou = followsYou
        self.suggestionReason = suggestionReason
        self.isBusiness = isBusiness
        self.storefront = storefront
        self.activityPrivacy = activityPrivacy
        self.profilePrivate = profilePrivate
        self.followRequested = followRequested
    }
    
    // Custom decoder for JSON decoding
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        
        // Try to decode id with flexible field names (_id or id)
        if let id = try? container.decode(String.self, forKey: .id) {
            self.id = id
        } else {
            // Try to decode with dynamic key "id" (without underscore)
            struct DynamicCodingKeys: CodingKey {
                var stringValue: String
                var intValue: Int? { nil }
                
                init(stringValue: String) {
                    self.stringValue = stringValue
                }
                
                init?(intValue: Int) {
                    return nil
                }
            }
            
            let dynamicContainer = try decoder.container(keyedBy: DynamicCodingKeys.self)
            if let id = try? dynamicContainer.decode(String.self, forKey: DynamicCodingKeys(stringValue: "id")) {
                self.id = id
            } else {
                throw DecodingError.keyNotFound(CodingKeys.id, 
                    DecodingError.Context(codingPath: decoder.codingPath, 
                                        debugDescription: "No value found for key '_id' or 'id'"))
            }
        }
        
        email = try container.decodeIfPresent(String.self, forKey: .email)
        displayName = try container.decode(String.self, forKey: .displayName)
        firstName = try container.decodeIfPresent(String.self, forKey: .firstName)
        lastName = try container.decodeIfPresent(String.self, forKey: .lastName)
        phoneNumber = try container.decodeIfPresent(String.self, forKey: .phoneNumber)
        profilePicture = try container.decodeIfPresent(String.self, forKey: .profilePicture)
        bio = try container.decodeIfPresent(String.self, forKey: .bio)
        location = try container.decodeIfPresent(String.self, forKey: .location)
        zipcode = try container.decodeIfPresent(String.self, forKey: .zipcode)
        friends = try container.decodeIfPresent([String].self, forKey: .friends)
        friendRequests = try container.decodeIfPresent([String].self, forKey: .friendRequests)
        circleOrder = try container.decodeIfPresent([String].self, forKey: .circleOrder)
        preferences = try container.decodeIfPresent(UserPreferences.self, forKey: .preferences)
        connectionStatus = try container.decodeIfPresent(String.self, forKey: .connectionStatus)
        connectionDirection = try container.decodeIfPresent(String.self, forKey: .connectionDirection)
        connectionId = try container.decodeIfPresent(String.self, forKey: .connectionId)
        
        // Instagram-style follower system
        followers = try container.decodeIfPresent([String].self, forKey: .followers)
        following = try container.decodeIfPresent([String].self, forKey: .following)
        followersCount = try container.decodeIfPresent(Int.self, forKey: .followersCount)
        followingCount = try container.decodeIfPresent(Int.self, forKey: .followingCount)
        
        // Connections count (LinkedIn-style professional network)
        connectionsCount = try container.decodeIfPresent(Int.self, forKey: .connectionsCount)
        
        // Places count
        placesCount = try container.decodeIfPresent(Int.self, forKey: .placesCount)
        
        // Circles count
        circlesCount = try container.decodeIfPresent(Int.self, forKey: .circlesCount)
        
        // Pinned places
        pinnedPlaces = try container.decodeIfPresent([String].self, forKey: .pinnedPlaces)
        
        // Follow status (for other user profiles)
        isFollowing = try container.decodeIfPresent(Bool.self, forKey: .isFollowing)
        followsYou = try container.decodeIfPresent(Bool.self, forKey: .followsYou)
        profilePrivate = try container.decodeIfPresent(Bool.self, forKey: .profilePrivate)
        followRequested = try container.decodeIfPresent(Bool.self, forKey: .followRequested)
        suggestionReason = try container.decodeIfPresent(String.self, forKey: .suggestionReason)
        isBusiness = try container.decodeIfPresent(Bool.self, forKey: .isBusiness)
        storefront = try container.decodeIfPresent(UserStorefront.self, forKey: .storefront)
        lastKnownLocation = try? container.decodeIfPresent(UserCoordinate.self, forKey: .lastKnownLocation)
        assumedLocation = try? container.decodeIfPresent(UserCoordinate.self, forKey: .assumedLocation)
        // Tolerant: a social-proof line must never sink the whole list
        knownBy = try? container.decodeIfPresent([KnownPerson].self, forKey: .knownBy)
        knownByCount = try? container.decodeIfPresent(Int.self, forKey: .knownByCount)
        lastActive = container.flexibleDate(forKey: .lastActive)
        followRank = try? container.decodeIfPresent(Int.self, forKey: .followRank)
        
        // Fake profile flag
        isFakeProfile = try container.decodeIfPresent(Bool.self, forKey: .isFakeProfile)
        
        // Notification preferences
        notificationPreferences = try container.decodeIfPresent(NotificationPreferences.self, forKey: .notificationPreferences)
        // Activity privacy grid (own profile only). Tolerant: a grid this build
        // can't read must never sink the whole user.
        activityPrivacy = try? container.decodeIfPresent(ActivityPrivacy.self, forKey: .activityPrivacy)
        
        // Subscription fields
        subscriptionStatus = try container.decodeIfPresent(String.self, forKey: .subscriptionStatus)
        
        // Decode subscription dates (text from the server, numbers from our caches)
        subscriptionExpiryDate = container.flexibleDate(forKey: .subscriptionExpiryDate)
        trialStartDate = container.flexibleDate(forKey: .trialStartDate)
        trialEndDate = container.flexibleDate(forKey: .trialEndDate)
        
        // Referral fields
        referralCode = try container.decodeIfPresent(String.self, forKey: .referralCode)
        referredBy = try container.decodeIfPresent(String.self, forKey: .referredBy)
        referralCount = try container.decodeIfPresent(Int.self, forKey: .referralCount) ?? 0
        referralRewards = try container.decodeIfPresent([ReferralReward].self, forKey: .referralRewards)
        
        // Discovery fields
        isVerified = try container.decodeIfPresent(Bool.self, forKey: .isVerified)
        username = try container.decodeIfPresent(String.self, forKey: .username)
        discoveryType = try container.decodeIfPresent(String.self, forKey: .discoveryType)
        distance = try container.decodeIfPresent(Double.self, forKey: .distance)
        mutualConnectionsCount = try container.decodeIfPresent(Int.self, forKey: .mutualConnectionsCount)
        mutualConnectionNames = try container.decodeIfPresent([String].self, forKey: .mutualConnectionNames)
        matchType = try container.decodeIfPresent(String.self, forKey: .matchType)
        
        // ISO text from the server, a number from the launch cache
        createdAt = container.flexibleDate(forKey: .createdAt)
    }
    
    // NOTE: the lossy `copy(isFollowing: Bool)` that used to live here has been
    // removed. It rebuilt the User by hand and silently dropped every field it
    // forgot to list — including `distance` and `mutualConnectionsCount`, so
    // tapping Follow in Discover erased the row's own reason line. Swift
    // preferred it over the complete `copy(...)` in User+Copy.swift because the
    // non-optional Bool was the better overload match. All callers now resolve
    // to that one, which passes every property through.
}


/// Public presentation of a business account's storefront (see the backend's
/// users.storefront object). All fields optional — the card renders what it has.
/// Someone the viewer knows, named on another person's card
struct KnownPerson: Codable, Equatable {
    let id: String
    let displayName: String
    let profilePicture: String?
}

struct UserStorefront: Codable {
    let businessName: String?
    let about: String?
    let website: String?
    let catalogUrl: String?
    let contactEmail: String?
    let findUsAtCircleId: String?
}

/// A coordinate the server keeps for the account, with what it knows about it.
struct UserCoordinate: Codable, Equatable {
    let latitude: Double
    let longitude: Double
    let city: String?
    let updatedAt: Date?

    private enum CodingKeys: String, CodingKey { case latitude, longitude, city, updatedAt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        latitude = try c.decode(Double.self, forKey: .latitude)
        longitude = try c.decode(Double.self, forKey: .longitude)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        // ISO text from the server, a number from our caches; unreadable = unknown
        updatedAt = c.flexibleDate(forKey: .updatedAt)
    }

    var location: CLLocation {
        CLLocation(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: longitude),
                   altitude: 0, horizontalAccuracy: 1000, verticalAccuracy: -1, timestamp: updatedAt ?? .distantPast)
    }
}
