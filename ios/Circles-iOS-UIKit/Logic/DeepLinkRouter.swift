import Foundation

/// Where an incoming URL wants the app to go. Pure data: presentation lives in
/// SceneDelegate's `route(_:)`, which switches over this.
enum DeepLinkDestination: Equatable {
    case dailySummary
    /// `promptsLogin`: the `circles://video/<id>` scheme form shows a "Login
    /// Required" alert when signed out; universal links just stash the target.
    case video(id: String, promptsLogin: Bool)
    /// `shareToken` grants view access to a private circle (`?share=`).
    case circle(id: String, shareToken: String?)
    case sharedCircle(shareId: String)
    case place(id: String, refUserId: String?)
    /// A store's Get Rewards page, from its Apple Wallet card (2026-11-02):
    /// `/app/rewards/<placeId>` on the card's back, `circles://rewards/<placeId>`
    /// when Wallet opens the app
    case storeRewards(placeId: String)
    /// `circles://place/<id>` from the widget / share extension — the receiver
    /// also consumes the pending-open mailbox so a cold launch doesn't
    /// navigate a second time.
    case placeFromExtension(id: String)
    case userProfile(id: String)
    /// /user/<id>?walk=accepted: their profile with the new-connection walk
    /// (the "accepted your request" email, 2026-12-14)
    case newConnection(userId: String)
    /// `referralCode` rides along on invite links (`?code=`); whether it is
    /// stashed depends on auth state, which the receiver checks.
    /// `inviteToken` (?t=) is the sharer's server-signed invite: with it the
    /// opener connects in one tap; without it, opening the link sends a request.
    case connectionInvite(userId: String, referralCode: String?, inviteToken: String? = nil)
    case importFlow
    /// The unread-message email's "Open chat" (`/app/messages/<id>`); bare `/app/messages` = the Messages tab
    case conversation(id: String)
    case messages
    case allPlacesMap(focusCategory: String?)
    case notificationSettings
    /// Settings → Follow Requests (private profiles)
    case followRequests
    case network
    case addPlace
    /// The Check In picker (`/app/open?path=check-in`)
    case checkIn
    case meTab
    /// Rewards hub on the Piggy Bank tab (weekly summary email "See my FavCoins").
    case piggyBank
    case referral(code: String)
    /// `tag` (?t=) names the store's NFC sticker that was tapped (2026-11-01)
    case sticker(code: String, tag: String? = nil)
    case upgradePaywall
    /// A shared widget link — `/app/widget/<id>` or `circles://widget/<id>`.
    /// Opens the Widgets tab on that widget's page, turning it on if the
    /// recipient had it switched off; a link to something they can't see is
    /// the one way this share is worth nothing.
    case widget(id: String)
    /// A shared quote — `/app/quote/<id>` or `circles://quote/<id>`. Opens the
    /// Quotes reel on that quote, with more like it a swipe away.
    case quote(id: String)
    /// A shared reel — `/app/reel/<videoId>?from=<uid>` or
    /// `circles://reel/<videoId>`. Opens Reels for You on that clip first
    /// (Wes, 2026-12-15: "bring the user back to circles to watch it").
    case reel(videoId: String, fromUserId: String?)
    /// Reels the network shared this week — `/app/reels/shared` (the weekly
    /// email) or `circles://reels/shared`. Opens Shared by your network.
    case sharedReels
    /// A texted workout — `/app/workout/<token>` or `circles://workout/<token>`.
    /// Opens it in the Workouts widget (view, copy as a routine, try the widget).
    case workout(token: String)
    /// A received postcard — `/app/postcard/<token>` (the printed card's QR)
    /// or `circles://postcard/<token>` (the web page's "Open it in the app").
    /// Opens the Postcard widget showing that card, with "Send one back".
    case postcardShare(token: String)
    /// An event invite — `/app/event/<token>` (the link in a group text) or
    /// `circles://event/<token>` (the page's button). Opens the Events
    /// widget on the join screen.
    case eventInvite(token: String)
    /// One event, opened in the Events widget — `/app/widget/events?event=<id>`
    /// (the event's lock-screen display).
    case eventOpen(id: String)
    /// A club invite — `/app/club/<token>` (the link a club shares) or
    /// `circles://club/<token>` (the page's button). Opens Clubs on the join screen.
    case clubJoin(token: String)
    /// One club, opened in the Clubs widget — `/app/widget/clubs?club=<id>`.
    case clubOpen(id: String)
    /// Can I Pet Dat Dog — `/app/widget/dogs?post=<id>` (a shared post) or
    /// `?daily=<id>` (a shared daily dog).
    case dogPost(id: String)
    case dailyDog(id: String)
    /// Coach Mane's gym video, playing — `/app/widget/motivation?video=gym`
    /// (the player's Share link, 2026-11-27).
    case motivationVideo(id: String)
    /// A "watch my run" link — `/app/run/<token>`. Opens FavRun on it.
    case runJoin(token: String)
    /// A shared home tab — `/app/tab/<local|widgets>` or `circles://tab/<slug>`
    /// (the header's Share button). Lands on that tab of the home screen.
    case homeTab(HomeContentSegment)
    /// A Scan Action QR — `/q/<code>` or `circles://q/<code>` (2026-11-11):
    /// save a place or a set of places, a "show me how" guide, or a store
    /// owner's setup. ScanActionCoordinator asks the server what the code does.
    case scanAction(code: String)
}

/// Interprets universal links (https://api.favcircles.com/…) and the custom
/// `circles://` scheme into a `DeepLinkDestination`. Extracted from
/// SceneDelegate so every link shape the emails, QR codes, widget, share
/// extension and App Clip produce is covered by unit tests.
struct DeepLinkRouter {
    static let customScheme = "circles"
    /// Branded domain plus the legacy run.app host — old shared links must
    /// keep working.
    static let universalLinkHosts: Set<String> = Set([
        "api.favcircles.com",
        "circles-backend-196924649787.us-central1.run.app"
        // plus the addresses shared links carry (places., circles., friends.,
        // moments., reels., widgets.favcircles.com; 2026-12-17)
    ] + ShareAddress.hosts)

    func destination(for url: URL) -> DeepLinkDestination? {
        if url.scheme == Self.customScheme {
            return customSchemeDestination(url)
        }
        if let host = url.host, Self.universalLinkHosts.contains(host) {
            return universalLinkDestination(url)
        }
        return nil
    }

    // MARK: - Universal links

    func universalLinkDestination(_ url: URL) -> DeepLinkDestination? {
        let parts = url.pathComponents.filter { $0 != "/" }
        guard let first = parts.first else { return nil }

        if first == "app", parts.count >= 2 {
            switch parts[1] {
            case "daily-summary":
                return .dailySummary
            case "open":
                return query(url, "path").flatMap(openPathDestination)
            case "video":
                return parts.count >= 3 ? .video(id: parts[2], promptsLogin: false) : nil
            case "rewards":
                return parts.count >= 3 ? .storeRewards(placeId: parts[2]) : nil
            case "widget":
                return parts.count >= 3 ? widgetDestination(id: parts[2], url: url) : nil
            case "quote":
                return parts.count >= 3 ? .quote(id: parts[2]) : nil
            case "reel":
                return parts.count >= 3 ? .reel(videoId: parts[2], fromUserId: query(url, "from")) : nil
            case "reels":
                return parts.count >= 3 && parts[2] == "shared" ? .sharedReels : nil
            case "workout":
                return parts.count >= 3 ? .workout(token: parts[2]) : nil
            case "postcard":
                return parts.count >= 3 ? .postcardShare(token: parts[2]) : nil
            case "event":
                return parts.count >= 3 ? .eventInvite(token: parts[2]) : nil
            case "club":
                return parts.count >= 3 ? .clubJoin(token: parts[2]) : nil
            case "run":
                return parts.count >= 3 ? .runJoin(token: parts[2]) : nil
            case "tab":
                return parts.count >= 3 ? HomeContentSegment(shareSlug: parts[2]).map(DeepLinkDestination.homeTab) : nil
            case "circle":
                return parts.count >= 3 ? .circle(id: parts[2], shareToken: query(url, "share")) : nil
            case "connect":
                return parts.count >= 3 ? .connectionInvite(userId: parts[2], referralCode: query(url, "code"), inviteToken: query(url, "t")) : nil
            case "import":
                return .importFlow
            case "messages":
                return parts.count >= 3 ? .conversation(id: parts[2]) : .messages
            case "map":
                return .allPlacesMap(focusCategory: query(url, "focus"))
            default:
                return nil
            }
        }

        switch first {
        case "daily-summary":
            return .dailySummary
        case "video":
            return parts.count >= 2 ? .video(id: parts[1], promptsLogin: false) : nil
        case "share":
            // https://<backend>/share/video/<id>
            return (parts.count >= 3 && parts[1] == "video") ? .video(id: parts[2], promptsLogin: false) : nil
        case "circle":
            return parts.count >= 2 ? .circle(id: parts[1], shareToken: query(url, "share")) : nil
        case "place":
            return parts.count >= 2 ? .place(id: parts[1], refUserId: query(url, "ref")) : nil
        case "user":
            guard parts.count >= 2 else { return nil }
            return query(url, "walk") == "accepted" ? .newConnection(userId: parts[1]) : .userProfile(id: parts[1])
        case "connect":
            return parts.count >= 2 ? .connectionInvite(userId: parts[1], referralCode: query(url, "code"), inviteToken: query(url, "t")) : nil
        case "q":
            return parts.count >= 2 ? ScanActionLink.code(parts[1]).map(DeepLinkDestination.scanAction) : nil
        case "s":
            // Physical sticker QR code: https://<backend>/s/<code>, or an
            // NFC sticker's tagged link /s/<code>?t=<tag>
            return parts.count >= 2 ? .sticker(code: parts[1], tag: query(url, "t")) : nil
        default:
            return nil
        }
    }

    /// `/app/open?path=…` targets used by email CTAs.
    func openPathDestination(_ path: String) -> DeepLinkDestination? {
        switch path {
        case "settings/notifications": return .notificationSettings
        case "settings/follow-requests": return .followRequests
        case "network", "network/find-friends": return .network
        case "add-place": return .addPlace
        case "check-in": return .checkIn
        case "me": return .meTab
        // Weekly summary email "See my FavCoins" — the Piggy Bank tab
        case "create-wallet", "rewards/piggy-bank": return .piggyBank
        case "reels/shared": return .sharedReels
        default: return nil
        }
    }

    // MARK: - circles:// scheme

    func customSchemeDestination(_ url: URL) -> DeepLinkDestination? {
        // Host-based forms first (circles://connect/<id>), then the
        // path-based twins (circles:///connect/<id>).
        let hostPathId = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        switch url.host {
        case "connect" where !hostPathId.isEmpty:
            return .connectionInvite(userId: hostPathId, referralCode: query(url, "code"), inviteToken: query(url, "t"))
        case "video" where !hostPathId.isEmpty:
            return .video(id: hostPathId, promptsLogin: true)
        case "referral":
            if let code = query(url, "code") { return .referral(code: code) }
        case "sticker":
            if let code = query(url, "code") { return .sticker(code: code) }
        case "daily-summary":
            return .dailySummary
        case "rewards" where !hostPathId.isEmpty:
            return .storeRewards(placeId: hostPathId)
        case "place" where !hostPathId.isEmpty:
            // The share page's open-in-app link carries the sharer (?ref=);
            // the widget / share extension's link never does
            if let ref = query(url, "ref"), !ref.isEmpty { return .place(id: hostPathId, refUserId: ref) }
            return .placeFromExtension(id: hostPathId)
        case "upgrade":
            return .upgradePaywall
        case "widget" where !hostPathId.isEmpty:
            return widgetDestination(id: hostPathId, url: url)
        case "quote" where !hostPathId.isEmpty:
            return .quote(id: hostPathId)
        case "reel" where !hostPathId.isEmpty:
            return .reel(videoId: hostPathId, fromUserId: query(url, "from"))
        case "reels" where hostPathId == "shared":
            return .sharedReels
        case "workout" where !hostPathId.isEmpty:
            return .workout(token: hostPathId)
        case "postcard" where !hostPathId.isEmpty:
            return .postcardShare(token: hostPathId)
        case "event" where !hostPathId.isEmpty:
            return .eventInvite(token: hostPathId)
        case "club" where !hostPathId.isEmpty:
            return .clubJoin(token: hostPathId)
        case "tab" where !hostPathId.isEmpty:
            return HomeContentSegment(shareSlug: hostPathId).map(DeepLinkDestination.homeTab)
        case "q" where !hostPathId.isEmpty:
            return ScanActionLink.code(hostPathId).map(DeepLinkDestination.scanAction)
        case "network":
            return .network
        case "settings" where url.path == "/notifications":
            return .notificationSettings
        case "settings" where url.path == "/follow-requests":
            return .followRequests
        case "circle":
            if let token = query(url, "share") { return .circle(id: hostPathId, shareToken: token) }
            if !hostPathId.isEmpty { return .circle(id: hostPathId, shareToken: nil) }
        default:
            break
        }

        let parts = url.pathComponents   // ["/", "circle", "<id>"] for circles:///circle/<id>
        guard parts.count >= 2 else { return nil }
        switch parts[1] {
        case "circle" where parts.count >= 3:
            return .circle(id: parts[2], shareToken: query(url, "share"))
        case "share" where parts.count >= 4 && parts[2] == "circle":
            return .sharedCircle(shareId: parts[3])
        case "place" where parts.count >= 3:
            return .place(id: parts[2], refUserId: query(url, "ref"))
        case "user" where parts.count >= 3:
            return .userProfile(id: parts[2])
        case "widget" where parts.count >= 3:
            return widgetDestination(id: parts[2], url: url)
        case "quote" where parts.count >= 3:
            return .quote(id: parts[2])
        case "reel" where parts.count >= 3:
            return .reel(videoId: parts[2], fromUserId: query(url, "from"))
        case "workout" where parts.count >= 3:
            return .workout(token: parts[2])
        case "postcard" where parts.count >= 3:
            return .postcardShare(token: parts[2])
        case "event" where parts.count >= 3:
            return .eventInvite(token: parts[2])
        case "club" where parts.count >= 3:
            return .clubJoin(token: parts[2])
        case "tab" where parts.count >= 3:
            return HomeContentSegment(shareSlug: parts[2]).map(DeepLinkDestination.homeTab)
        case "connect" where parts.count >= 3:
            return .connectionInvite(userId: parts[2], referralCode: query(url, "code"), inviteToken: query(url, "t"))
        case "q" where parts.count >= 3:
            return ScanActionLink.code(parts[2]).map(DeepLinkDestination.scanAction)
        default:
            return nil
        }
    }

    /// A widget link in any form (https `/app/widget/<id>`, `circles://widget/<id>`,
    /// `circles:///widget/<id>`): the item its query names, else the widget.
    private func widgetDestination(id: String, url: URL) -> DeepLinkDestination {
        let named = { (key: String) -> String? in self.query(url, key).flatMap { $0.isEmpty ? nil : $0 } }
        switch id {
        case "events": if let eventId = named("event") { return .eventOpen(id: eventId) }
        case "clubs": if let clubId = named("club") { return .clubOpen(id: clubId) }
        case "dogs":
            if let postId = named("post") { return .dogPost(id: postId) }
            if let dailyId = named("daily") { return .dailyDog(id: dailyId) }
        case "motivation": if let videoId = named("video") { return .motivationVideo(id: videoId) }
        default: break
        }
        return .widget(id: id)
    }

    private func query(_ url: URL, _ name: String) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == name })?.value
    }
}
