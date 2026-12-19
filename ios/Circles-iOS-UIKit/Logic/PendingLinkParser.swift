import Foundation

/// A navigation stashed in UserDefaults ("pendingDeepLink") while the app
/// wasn't ready to route it — a push tap, a share, a notification action.
enum PendingLink: Equatable {
    // Single-token links
    case network
    case dailySummary
    case allPlacesMap
    case createWallet
    /// "add-place" / "me": resolved through DeepLinkRouter's open-path table.
    case openPath(String)
    /// "quote:<id>": the Quotes page opened on that quote in the reel
    case quote(id: String)
    /// "reel:<videoId>" or "reel:<videoId>:<fromUserId>": Reels for You on a shared clip
    case reel(videoId: String, fromUserId: String?)
    /// "shared-reels": Shared by your network (the weekly email, 2026-12-19)
    case sharedReels
    /// "workout:<token>": a texted workout, opened in the Workouts widget
    case workout(token: String)
    /// "widget:<id>": the Widgets segment with one widget's page open
    /// (the "Send a Postcard" quick action).
    case widget(id: String)
    /// "postcard-order:<orderId>": the postcard page open on one printed
    /// card's status (its "printing" push tapped on a cold start).
    case postcardOrder(id: String)
    /// "motivation-send:<lineId>": Coach Mane's "Send to someone" tapped on
    /// a cold start — Motivation on that line with the send sheet up.
    case motivationSend(lineId: String)
    /// "postcard-share:<token>": a received postcard link opened before the
    /// app was ready (cold start, or signed out until login).
    case postcardShare(token: String)
    /// "event:<token>": an event invite opened before the app was ready.
    case eventInvite(token: String)
    /// "event-id:<id>": an event push (joined / new photos) on a cold start.
    case eventOpen(id: String)
    /// "club-token:<token>": a club invite link opened before the app was ready.
    case clubJoin(token: String)
    /// "club-id:<id>" or "club-id:<id>/<postId>": a club push on a cold start.
    case clubOpen(id: String, postId: String?)
    /// "dog-post:<id>" / "daily-dog:<id>": a dog post or daily dog (link or push) on a cold start.
    case dogPost(id: String)
    /// "brews-rating:<id>": a Brew Journal cheer/comment push on a cold start.
    case brewsRating(id: String)
    /// "care-health:<planId>": a How Are You health heads-up on a cold start.
    case careHealth(planId: String)
    case dailyDog(id: String)
    /// "motivation-video:<id>": Coach Mane's shared gym video on a cold start.
    case motivationVideo(id: String)
    /// "run-id:<id>": a run to watch (push or feed row) on a cold start.
    case runOpen(id: String)
    /// "run-token:<token>": a "watch my run" link opened before the app was ready.
    case runJoin(token: String)
    /// "care-ask:<askId>": a How Are You? answer push on a cold start.
    case careAnswer(askId: String)
    /// "fridgemail-card:<id>": a Fridge Mail card push on a cold start.
    case fridgeMailCard(id: String)
    /// "order:<id>": an order-ahead order's push on a cold start (customer)
    case storeOrder(id: String)
    /// "venue-orders:<venueId>": a new-order push on a cold start (store)
    case venueOrders(venueId: String)
    /// "manage-store:<venueId>": the app icon's "Manage <store>" (2026-12-14)
    case manageStore(venueId: String)
    /// "owner-tour:<venueId>": a "claim approved" push tapped (2026-12-16)
    case ownerTour(venueId: String)
    /// "venue-feedback:<venueId>": a private-feedback push on a cold start (store)
    case venueFeedback(venueId: String)
    /// "venue-receipts:<venueId>": a delivery-receipt push on a cold start (store)
    case venueReceipts(venueId: String)
    /// "venue-waitlist:<venueId>": a party joined the store's waitlist, on a cold start (2026-11-09)
    case venueWaitlist(venueId: String)
    /// "place-approvals:<globalPlaceId>" / "admin-dashboard:open": admin alerts on a cold start
    case placeApprovals(placeId: String)
    case adminDashboard
    /// "conversation:<id>" / "messages": the unread-message email opened on a cold start
    case conversation(id: String)
    case messages
    /// "tab:<local|widgets>": a shared home tab opened before the app was ready.
    case homeTab(HomeContentSegment)

    // "type:payload" links
    case shareToken(circleId: String, shareToken: String)
    case circle(id: String)
    /// "place:<id>" or "place:<id>:<refUserId>": the sharer rides along so
    /// they still earn the points after a sign-in (it used to be dropped)
    case place(id: String, refUserId: String? = nil)
    /// "scan:<code>": a Scan Action QR opened before the app was ready
    case scanAction(code: String)
    /// "rewards:<placeId>": a store's Get Rewards, from its Wallet card, before the app was ready
    case storeRewards(placeId: String)
    case user(id: String)
    case share(id: String)
    case connect(fromUserId: String)
    case video(id: String)
    case notificationSettings
    /// Settings → Follow Requests (a `follow_request` push on a cold start)
    case followRequests
    /// "check-in:<placeId>": the "you're near <saved place>" banner tapped on a cold start,
    /// or a "Check in at <place>" Home Screen quick action.
    case checkIn(placeId: String)
    /// "check-in": the static "Check In" Home Screen quick action; the sheet
    /// opens with its place picker.
    case quickCheckIn
    /// A milestone push tapped on a cold start (see PushMilestone.pendingLink)
    case milestone(PushMilestone)
}

/// Turns the stored string into a `PendingLink`. Pure; SceneDelegate keeps
/// the stash/clear and the navigation. Same rules the inline parse had:
/// single tokens first, then `split(":")` (empty segments dropped) needing
/// at least two parts, `shareToken` needing three, `settings` only for
/// `settings:notifications` and `settings:follow-requests`; anything else is
/// nil (no navigation).
extension PendingLink {
    /// A place inside the tab bar (a widget page, an item in a widget, a home
    /// tab): once the tab bar is the root there is nothing to wait for, so a
    /// cold-launch push or link opens it at once instead of after the fixed
    /// 1 s settle (Wes, 2026-12-04: a quote push and a How Are You push
    /// "took a long time"). Every case DeepLinkCoordinator sends to
    /// navigateToWidget belongs here.
    var opensInTabBar: Bool {
        switch self {
        case .widget, .homeTab, .quote, .reel, .workout, .postcardOrder, .motivationSend, .postcardShare,
             .eventInvite, .eventOpen, .clubJoin, .clubOpen, .dogPost, .dailyDog, .brewsRating, .careHealth, .motivationVideo,
             .runOpen, .runJoin, .careAnswer, .fridgeMailCard:
            return true
        default:
            return false
        }
    }
}

enum PendingLinkParser {
    static func parse(_ link: String) -> PendingLink? {
        switch link {
        case "network": return .network
        case "daily-summary": return .dailySummary
        case "all-places-map": return .allPlacesMap
        case "create-wallet": return .createWallet
        case "add-place", "me": return .openPath(link)
        case "check-in": return .quickCheckIn
        case "messages": return .messages
        case "shared-reels": return .sharedReels
        default: break
        }

        let components = link.split(separator: ":")
        guard components.count >= 2 else { return nil }
        let type = String(components[0])
        let payload = String(components[1])

        switch type {
        case "shareToken":
            // Format: shareToken:circleId:shareToken
            guard components.count >= 3 else { return nil }
            return .shareToken(circleId: payload, shareToken: String(components[2]))
        case "circle": return .circle(id: payload)
        case "place": return .place(id: payload, refUserId: components.count >= 3 ? String(components[2]) : nil)
        case "scan": return ScanActionLink.code(payload).map(PendingLink.scanAction)
        case "rewards": return .storeRewards(placeId: payload)
        case "user": return .user(id: payload)
        case "share": return .share(id: payload)
        case "connect": return .connect(fromUserId: payload)
        case "widget": return .widget(id: payload)
        case "quote": return .quote(id: payload)
        case "reel": return .reel(videoId: payload, fromUserId: components.count >= 3 ? String(components[2]) : nil)
        case "workout": return .workout(token: payload)
        case "postcard-order": return .postcardOrder(id: payload)
        case "motivation-send": return .motivationSend(lineId: payload)
        case "postcard-share": return .postcardShare(token: payload)
        case "event": return .eventInvite(token: payload)
        case "event-id": return .eventOpen(id: payload)
        case "club-token": return .clubJoin(token: payload)
        case "club-id":
            let bits = payload.split(separator: "/", maxSplits: 1).map(String.init)
            return bits.first.map { .clubOpen(id: $0, postId: bits.count > 1 ? bits[1] : nil) }
        case "dog-post": return .dogPost(id: payload)
        case "brews-rating": return .brewsRating(id: payload)
        case "care-health": return .careHealth(planId: payload)
        case "daily-dog": return .dailyDog(id: payload)
        case "motivation-video": return .motivationVideo(id: payload)
        case "run-id": return .runOpen(id: payload)
        case "run-token": return .runJoin(token: payload)
        case "care-ask": return .careAnswer(askId: payload)
        case "fridgemail-card": return .fridgeMailCard(id: payload)
        case "order": return .storeOrder(id: payload)
        case "venue-orders": return .venueOrders(venueId: payload)
        case "manage-store": return .manageStore(venueId: payload)
        case "owner-tour": return .ownerTour(venueId: payload)
        case "venue-feedback": return .venueFeedback(venueId: payload)
        case "venue-receipts": return .venueReceipts(venueId: payload)
        case "venue-waitlist": return .venueWaitlist(venueId: payload)
        case "place-approvals": return .placeApprovals(placeId: payload)
        case "admin-dashboard": return .adminDashboard
        case "conversation": return .conversation(id: payload)
        case "tab": return HomeContentSegment(shareSlug: payload).map(PendingLink.homeTab)
        case "video": return .video(id: payload)
        case "daily-summary": return .dailySummary
        case "check-in": return .checkIn(placeId: payload)
        case "settings":
            switch payload {
            case "notifications": return .notificationSettings
            case "follow-requests": return .followRequests
            default: return nil
            }
        case "milestone":
            let number = { (i: Int) -> Int? in components.count > i ? Int(components[i]).flatMap { $0 > 0 ? $0 : nil } : nil }
            return .milestone(PushMilestone(kind: payload, value: number(2), position: number(3)))
        default: return nil
        }
    }
}
