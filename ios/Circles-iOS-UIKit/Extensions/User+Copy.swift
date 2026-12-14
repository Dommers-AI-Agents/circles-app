import Foundation

// MARK: - User Copy Extension
// This extension eliminates the need to specify all properties when updating a User instance

extension User {
    /// Creates a copy of the user with specified properties updated
    /// - Parameters: Only specify the properties you want to change
    func copy(
        id: String? = nil,
        email: String? = nil,
        displayName: String? = nil,
        firstName: String? = nil,
        lastName: String? = nil,
        phoneNumber: String? = nil,
        profilePicture: String? = nil,
        bio: String? = nil,
        location: String? = nil,
        zipcode: String? = nil,
        friends: [String]? = nil,
        friendRequests: [String]? = nil,
        circleOrder: [String]? = nil,
        preferences: UserPreferences? = nil,
        createdAt: Date? = nil,
        connectionStatus: String? = nil,
        connectionDirection: String? = nil,
        connectionId: String? = nil,
        followers: [String]? = nil,
        following: [String]? = nil,
        followersCount: Int? = nil,
        followingCount: Int? = nil,
        connectionsCount: Int? = nil,
        placesCount: Int? = nil,
        circlesCount: Int? = nil,
        pinnedPlaces: [String]? = nil,
        isFollowing: Bool? = nil,
        followsYou: Bool? = nil,
        isFakeProfile: Bool? = nil,
        notificationPreferences: NotificationPreferences? = nil,
        subscriptionStatus: String? = nil,
        subscriptionExpiryDate: Date? = nil,
        trialStartDate: Date? = nil,
        trialEndDate: Date? = nil,
        referralCode: String? = nil,
        referredBy: String? = nil,
        referralCount: Int? = nil,
        referralRewards: [ReferralReward]? = nil,
        isVerified: Bool? = nil,
        username: String? = nil,
        discoveryType: String? = nil,
        distance: Double? = nil,
        mutualConnectionsCount: Int? = nil,
        mutualConnectionNames: [String]? = nil,
        matchType: String? = nil,
        suggestionReason: String? = nil,
        isBusiness: Bool? = nil,
        storefront: UserStorefront? = nil,
        activityPrivacy: ActivityPrivacy? = nil,
        profilePrivate: Bool? = nil,
        followRequested: Bool? = nil
    ) -> User {
        var copied = User(
            id: id ?? self.id,
            email: email ?? self.email,
            displayName: displayName ?? self.displayName,
            firstName: firstName ?? self.firstName,
            lastName: lastName ?? self.lastName,
            phoneNumber: phoneNumber ?? self.phoneNumber,
            profilePicture: profilePicture ?? self.profilePicture,
            bio: bio ?? self.bio,
            location: location ?? self.location,
            zipcode: zipcode ?? self.zipcode,
            friends: friends ?? self.friends,
            friendRequests: friendRequests ?? self.friendRequests,
            circleOrder: circleOrder ?? self.circleOrder,
            preferences: preferences ?? self.preferences,
            createdAt: createdAt ?? self.createdAt,
            connectionStatus: connectionStatus ?? self.connectionStatus,
            connectionDirection: connectionDirection ?? self.connectionDirection,
            connectionId: connectionId ?? self.connectionId,
            followers: followers ?? self.followers,
            following: following ?? self.following,
            followersCount: followersCount ?? self.followersCount,
            followingCount: followingCount ?? self.followingCount,
            connectionsCount: connectionsCount ?? self.connectionsCount,
            placesCount: placesCount ?? self.placesCount,
            circlesCount: circlesCount ?? self.circlesCount,
            pinnedPlaces: pinnedPlaces ?? self.pinnedPlaces,
            isFollowing: isFollowing ?? self.isFollowing,
            isFakeProfile: isFakeProfile ?? self.isFakeProfile,
            notificationPreferences: notificationPreferences ?? self.notificationPreferences,
            subscriptionStatus: subscriptionStatus ?? self.subscriptionStatus,
            subscriptionExpiryDate: subscriptionExpiryDate ?? self.subscriptionExpiryDate,
            trialStartDate: trialStartDate ?? self.trialStartDate,
            trialEndDate: trialEndDate ?? self.trialEndDate,
            referralCode: referralCode ?? self.referralCode,
            referredBy: referredBy ?? self.referredBy,
            referralCount: referralCount ?? self.referralCount,
            referralRewards: referralRewards ?? self.referralRewards,
            isVerified: isVerified ?? self.isVerified,
            username: username ?? self.username,
            discoveryType: discoveryType ?? self.discoveryType,
            distance: distance ?? self.distance,
            mutualConnectionsCount: mutualConnectionsCount ?? self.mutualConnectionsCount,
            mutualConnectionNames: mutualConnectionNames ?? self.mutualConnectionNames,
            matchType: matchType ?? self.matchType,
            followsYou: followsYou ?? self.followsYou,
            suggestionReason: suggestionReason ?? self.suggestionReason,
            isBusiness: isBusiness ?? self.isBusiness,
            storefront: storefront ?? self.storefront,
            activityPrivacy: activityPrivacy ?? self.activityPrivacy,
            profilePrivate: profilePrivate ?? self.profilePrivate,
            followRequested: followRequested ?? self.followRequested
        )
        // Not in the initializer: carried so a tap on Follow doesn't drop them
        copied.knownBy = knownBy
        copied.knownByCount = knownByCount
        copied.lastKnownLocation = lastKnownLocation
        copied.assumedLocation = assumedLocation
        copied.lastActive = lastActive
        copied.followRank = followRank
        copied.connectedAt = connectedAt
        return copied
    }
    
    /// Convenience method for updating connection status
    func withConnectionStatus(_ status: String?, direction: String? = nil) -> User {
        return self.copy(connectionStatus: status, connectionDirection: direction)
    }
    
    /// Convenience method for updating following status
    func withFollowingStatus(_ isFollowing: Bool) -> User {
        return self.copy(isFollowing: isFollowing)
    }
    
    /// Convenience method for updating follower counts
    func withFollowerCounts(followers: Int? = nil, following: Int? = nil) -> User {
        return self.copy(
            followersCount: followers,
            followingCount: following
        )
    }
}

// Example usage:
// Instead of:
// self.user = User(id: user.id, email: user.email, ... 20+ more properties ..., connectionDirection: "outgoing")
//
// Now you can write:
// self.user = user.copy(connectionDirection: "outgoing")
// or
// self.user = user.withConnectionStatus("pending", direction: "outgoing")