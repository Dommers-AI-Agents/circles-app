import Foundation

/// Where a tapped push takes the person. Pure: `userInfo` in, a destination
/// out, no UIKit and no NotificationCenter. The AppDelegate performs it.
/// Each case mirrors one branch of the old 270-line switch, so a table
/// test can pin every push type the server sends.
enum NotificationDestination: Equatable {
    case conversation(id: String)
    case messages
    case homeWidget(id: String)
    /// The bedtime reminder: Sleep Sounds opened and playing (2026-11-05)
    case sleepSoundsPlay
    /// "Your postcard is printing": the postcard page opened on that card's detail.
    case postcardOrder(id: String)
    /// The quote of the day: the Quotes page opened on that quote in the reel.
    /// `text`/`author` are the push's own copy of the quote, so the reel
    /// shows it before its feed loads (absent on pushes sent before 2026-12-04).
    case dailyQuote(id: String, text: String? = nil, author: String? = nil)
    /// Coach Mane's "Send to someone": Motivation opened on that line with
    /// the send sheet up.
    case motivationSend(lineId: String)
    /// An event invite push: the Events widget's join screen.
    case eventInvite(token: String)
    /// Someone joined / added photos: that event.
    case eventOpen(id: String)
    /// FavRun: a run to watch / that you watched / your own (a cheer)
    case runOpen(id: String)
    /// How Are You?: one answer (its push, a reaction or a comment on it) —
    /// the answer, reactions, comments and that question's history.
    case careAnswer(askId: String)
    /// A How Are You health heads-up: that check-in's health dashboard.
    case careHealth(planId: String)
    /// A club invite push: the Clubs join screen.
    case clubJoin(token: String)
    /// A club push (bulletin, new event, reply, someone joined): that club,
    /// and the post's thread when it's about one.
    case clubOpen(id: String, postId: String?)
    /// Can I Pet Dat Dog: a pet milestone or comment push opens that post;
    /// the daily dog push opens that day's card.
    case dogPost(id: String)
    case dailyDog(id: String)
    /// Brew Journal: a cheer or comment push opens that rating.
    case brewsRating(id: String)
    /// A mailed Fridge Mail card ("printing / out for delivery / delivered"):
    /// that card, as printed, with its status.
    case fridgeMailCard(id: String)
    /// Order ahead: the customer's order (accepted / ready / declined …)
    case storeOrder(id: String)
    /// Order ahead: a new or cancelled order, for the store's team
    case venueOrders(venueId: String)
    /// A customer's private feedback, for the store's team (2026-11-02)
    case venueFeedback(venueId: String)
    /// A delivery receipt waiting for the store's team (2026-11-06)
    case venueReceipts(venueId: String)
    /// The host's waitlist (a party joined), 2026-11-09
    case venueWaitlist(venueId: String)
    /// Super users: a place saved without a map match waits to be approved (2026-11-06)
    case placeApprovals(placeId: String?)
    /// Super users: any other admin alert opens the dashboard, signed in
    case adminDashboard
    /// The Google Maps app, to share a list into FavCircles (the import tip, 2026-11-07)
    case googleMaps
    case suggestions(placeId: String?, suggestionId: String?)
    /// "Wesley suggested Cinergy for you": the place itself, not the list it
    /// sits in (Wes, 2026-11-25: the tap opened an empty Suggestions screen)
    case suggestedPlace(placeId: String, fromName: String?, suggestionId: String?)
    /// `showComments` nil = post without userInfo (as `new_place` always did).
    case circle(id: String, showComments: Bool?)
    case place(id: String, showComments: Bool?)
    /// nil id = the activity feed itself.
    case activity(id: String?)
    case network(showPending: Bool)
    /// "X accepted your request": remembers X, then opens the network tab on them.
    case connectionAccepted(userId: String)
    case dailySummary
    /// Post `navName` if the tab bar is up, else stash `pending` for the scene.
    case postOrStash(navName: String, pending: String, object: String?)
    /// The proximity banner: marks the place prompted today, then check-in.
    case proximityCheckIn(placeId: String)
    case piggyBank
    case userProfile(id: String)
    case video(id: String)
    case meTab
    /// "Store claim approved": the owner's welcome and tour for that store (2026-12-16)
    case ownerTour(venueId: String)
    /// A milestone / "2nd place this month" push: its celebration screen
    case milestone(PushMilestone)
    case deepLink(URL)
}

/// What a milestone push celebrates. `kind`: top_contributor, places,
/// connections, moments. `value`: the count reached; `position`: 1–3 for
/// top_contributor.
struct PushMilestone: Equatable {
    let kind: String
    let value: Int?
    let position: Int?

    /// "milestone:<kind>:<value>:<position>" for the cold-start stash (0 = none)
    var pendingLink: String { "milestone:\(kind):\(value ?? 0):\(position ?? 0)" }
}

enum NotificationTapRouter {
    /// The push type, wherever the sender put it.
    static func type(in userInfo: [AnyHashable: Any]) -> String? {
        if let type = userInfo["type"] as? String { return type }
        if let custom = userInfo["customData"] as? [String: Any], let type = custom["type"] as? String { return type }
        if let data = userInfo["data"] as? [String: Any], let type = data["type"] as? String { return type }
        return nil
    }

    static func destination(for userInfo: [AnyHashable: Any]) -> NotificationDestination? {
        guard let type = type(in: userInfo) else { return nil }
        let placeId = userInfo["placeId"] as? String
        let activityId = userInfo["activityId"] as? String
        let circleId = userInfo["circleId"] as? String
        let conversationId = userInfo["conversationId"] as? String

        switch type {
        case "new_message":
            return conversationId.map { .conversation(id: $0) } ?? .messages

        case "nextbar_round", "nextbar_result": return .homeWidget(id: "nextbar")
        case "order_update":
            if let orderId = string("orderId", in: userInfo) { return .storeOrder(id: orderId) }
            return nil
        case "order_new":
            if let venueId = string("venueId", in: userInfo) { return .venueOrders(venueId: venueId) }
            return nil
        case "store_feedback":
            if let venueId = string("venueId", in: userInfo) { return .venueFeedback(venueId: venueId) }
            return nil
        case "admin_alert":
            // "place-approval-<globalPlaceId>" → the app's Approve places screen
            let key = string("key", in: userInfo) ?? ""
            let prefix = "place-approval-"
            if key.hasPrefix(prefix) { return .placeApprovals(placeId: String(key.dropFirst(prefix.count))) }
            return .adminDashboard
        case "receipt_new":
            if let venueId = string("venueId", in: userInfo) { return .venueReceipts(venueId: venueId) }
            return nil
        case "receipt_result":
            // The store's answer → its place page (points show on the store card)
            return placeId.map { .place(id: $0, showComments: nil) }
        case "fridgemail":
            if let cardId = string("cardId", in: userInfo) { return .fridgeMailCard(id: cardId) }
            return .homeWidget(id: "fridgemail")
        case "postcard_order":
            // Fridge Mail cards (fm_…) went out as postcard_order until
            // 2026-10-18; those bell rows still open the Fridge Mail card
            if let orderId = string("orderId", in: userInfo), orderId.hasPrefix("fm_") { return .fridgeMailCard(id: orderId) }
            if let orderId = string("orderId", in: userInfo) { return .postcardOrder(id: orderId) }
            return .homeWidget(id: "postcard")
        case "water_reminder": return .homeWidget(id: "water")
        case "sleep_bedtime": return .sleepSoundsPlay
        case "motivation_reminder": return .homeWidget(id: "motivation")
        case "club_invite":
            if let token = string("clubToken", in: userInfo) { return .clubJoin(token: token) }
            if let id = string("clubId", in: userInfo) { return .clubOpen(id: id, postId: nil) }
            return .homeWidget(id: "clubs")
        case "club_joined", "club_event", "club_bulletin", "club_reply":
            if let id = string("clubId", in: userInfo) { return .clubOpen(id: id, postId: string("postId", in: userInfo)) }
            return .homeWidget(id: "clubs")
        case "dog_pet", "dog_comment":
            if let id = string("postId", in: userInfo) { return .dogPost(id: id) }
            return .homeWidget(id: "dogs")
        case "brews_cheer", "brews_comment":
            if let id = string("ratingId", in: userInfo) { return .brewsRating(id: id) }
            return .homeWidget(id: "brews")
        case "dog_reminder": return .homeWidget(id: "dogs")   // local: vaccine due, birthday
        case "daily_dog":
            if let id = string("dailyId", in: userInfo) { return .dailyDog(id: id) }
            return .homeWidget(id: "dogs")
        case "event_invite":
            if let token = string("eventToken", in: userInfo) { return .eventInvite(token: token) }
            return .homeWidget(id: "events")
        // event_rsvp / event_message / event_reminder: replies, the coordinator's
        // message and the day-before reminder (email invites, 2026-11-02)
        case "event_joined", "event_photos", "event_challenge", "event_rollcall", "event_rollcall_ping",
             "event_rsvp", "event_message", "event_reminder":
            if let id = string("eventId", in: userInfo) { return .eventOpen(id: id) }
            return .homeWidget(id: "events")
        case "run_live_invite", "run_live_split", "run_live_finished", "run_cheer", "run_watcher_joined":
            if let id = string("runId", in: userInfo) { return .runOpen(id: id) }
            return .homeWidget(id: "run")
        // Local reminders from the Medications, Parking, Packages, Last Time and Return Window widgets
        case "med_reminder": return .homeWidget(id: "meds")
        case "parking_meter": return .homeWidget(id: "parking")
        case "package_expected": return .homeWidget(id: "packages")
        case "lasttime_due": return .homeWidget(id: "lasttime")
        case "return_window": return .homeWidget(id: "returnwindow")
        case "motivation_send":
            if let lineId = string("lineId", in: userInfo) { return .motivationSend(lineId: lineId) }
            return .homeWidget(id: "motivation")
        case "daily_quote":
            if let quoteId = string("quoteId", in: userInfo) {
                return .dailyQuote(id: quoteId, text: string("text", in: userInfo), author: string("author", in: userInfo))
            }
            return .homeWidget(id: "quotes")
        // An answer, or something said about one: open that answer (Wes,
        // 2026-10-08: "Sal: Sleep 6/10" opened the front page)
        // Health & Body: a note about your own numbers opens the widget (its Today tab)
        case "health_note": return .homeWidget(id: "health")
        case "care_health_alert":
            if let planId = string("planId", in: userInfo) { return .careHealth(planId: planId) }
            return .homeWidget(id: "howareyou")
        case "care_answer", "care_reaction", "care_comment", "care_alert_response", "care_alert_handled":
            if let askId = string("askId", in: userInfo) { return .careAnswer(askId: askId) }
            return .homeWidget(id: "howareyou")
        case "care_invite", "care_ask", "care_ask_done", "care_ask_yesno", "care_ask_scale", "care_ask_text",
             "care_accepted", "care_silence",
             "care_watcher_request", "care_watcher_invite", "care_watcher_accepted", "care_watcher_declined",
             "care_watcher_joined", "care_watcher_removed": return .homeWidget(id: "howareyou")

        case "new_suggestion":
            if let placeId, !placeId.isEmpty {
                return .suggestedPlace(placeId: placeId, fromName: string("fromUserName", in: userInfo),
                                       suggestionId: userInfo["suggestionId"] as? String)
            }
            return .suggestions(placeId: nil, suggestionId: userInfo["suggestionId"] as? String)

        case "new_place":
            return circleId.map { .circle(id: $0, showComments: nil) }

        case "waitlist_joined":
            // A party joined the store's line → the host's Waitlist screen
            if let venueId = string("venueId", in: userInfo) { return .venueWaitlist(venueId: venueId) }
            return nil

        case "waitlist_ready", "waitlist_update":
            // Your table is ready / your spot changed → the store's page, where your spot shows
            return placeId.map { .place(id: $0, showComments: nil) }

        case "store_alert", "store_nudge":
            // A followed store's new special, event or news, or a store's
            // automatic nudge (win-back, birthday, almost there) → its place page
            return placeId.map { .place(id: $0, showComments: nil) }

        case "place_liked", "place_commented":
            if let placeId { return .place(id: placeId, showComments: type == "place_commented") }
            return activityId.map { .activity(id: $0) }

        case "circle_liked", "circle_commented":
            if let circleId { return .circle(id: circleId, showComments: type == "circle_commented") }
            return activityId.map { .activity(id: $0) }

        case "connection_request":
            return .network(showPending: true)

        case "connection_accepted":
            if let by = userInfo["acceptedByUserId"] as? String { return .connectionAccepted(userId: by) }
            return .network(showPending: false)

        case "daily_summary":
            return .dailySummary

        case "check_in", "checkin":
            // The old switch had this label twice; the first arm (place, else
            // activity) is the one that ever ran. Kept exactly.
            if let placeId { return .place(id: placeId, showComments: nil) }
            return activityId.map { .activity(id: $0) }

        case "check_in_response":
            return placeId.map { .place(id: $0, showComments: nil) }

        case "activity_reaction":
            // Opens what the activity was about (the server names it:
            // services/activity/describe, 2026-11-10). Older reactions carry
            // only the activity id → the feed.
            if let videoId = videoId(userInfo) { return .video(id: videoId) }
            if let placeId { return .place(id: placeId, showComments: nil) }
            if let circleId { return .circle(id: circleId, showComments: nil) }
            return .activity(id: activityId)

        case "activity_update", "activity_like", "activity_comment":
            return .activity(id: activityId)

        // First-week pushes (backend starterPushService): following → the
        // people tab; starting the map → Home, where the Start-your-map card waits
        case "starter_follow":
            return .network(showPending: false)
        case "starter_map":
            return nil   // just open the app (Home shows the card)

        case "all_places_map":
            return .postOrStash(navName: "NavigateToAllPlacesMap", pending: "all-places-map", object: nil)

        // "Did you know": share a Google Maps list to FavCircles
        case "open_google_maps":
            return .googleMaps

        case "create_wallet":
            return .postOrStash(navName: "NavigateToCreateWallet", pending: "create-wallet", object: nil)

        case ProximityNotificationScheduler.notificationType:
            guard let placeId, !placeId.isEmpty else { return nil }
            return .proximityCheckIn(placeId: placeId)

        case "favcoin_claim_settled":
            return .piggyBank

        case "new_follower", "user_followed", "follow_request_accepted":
            return actorId(userInfo).map { .userProfile(id: $0) }

        // Someone asked to follow your private profile: the requests list
        case "follow_request":
            return URL(string: "circles://settings/follow-requests").map { .deepLink($0) }

        case "video_uploaded", "video_liked", "moment_uploaded", "moment_liked", "moment_tag":
            if let videoId = videoId(userInfo) { return .video(id: videoId) }
            return placeId.map { .place(id: $0, showComments: nil) }

        case "store_claim_approved":
            // Wes, 2026-12-16: "start the tour when I approve a claim"
            return string("venueId", in: userInfo).map { .ownerTour(venueId: $0) } ?? .meTab
        case "store_claim":
            return .meTab

        case "milestone":
            let kind = string("milestoneType", in: userInfo) ?? "places"
            let value = (string("milestoneValue", in: userInfo) ?? string("placeCount", in: userInfo)).flatMap { Int($0) }
            let position = string("position", in: userInfo).flatMap { Int($0) }
            return .milestone(PushMilestone(kind: kind, value: value, position: position))

        default:
            // Unknown type: route on whatever data is present, in the old order.
            if let activityId { return .activity(id: activityId) }
            if let circleId { return .circle(id: circleId, showComments: nil) }
            if let placeId { return .place(id: placeId, showComments: nil) }
            if let conversationId { return .conversation(id: conversationId) }
            if let videoId = videoId(userInfo) { return .video(id: videoId) }
            if let actor = actorId(userInfo) { return .userProfile(id: actor) }
            if let deepLink = userInfo["deepLink"] as? String, let url = URL(string: deepLink), url.scheme == "circles" {
                return .deepLink(url)
            }
            return nil
        }
    }

    /// A data field, wherever the sender put it (same shapes as `type(in:)`).
    static func string(_ key: String, in userInfo: [AnyHashable: Any]) -> String? {
        if let value = userInfo[key] as? String, !value.isEmpty { return value }
        if let custom = userInfo["customData"] as? [String: Any], let value = custom[key] as? String, !value.isEmpty { return value }
        if let data = userInfo["data"] as? [String: Any], let value = data[key] as? String, !value.isEmpty { return value }
        return nil
    }

    private static func actorId(_ userInfo: [AnyHashable: Any]) -> String? {
        (userInfo["fromUserId"] as? String) ?? (userInfo["actorId"] as? String)
    }

    private static func videoId(_ userInfo: [AnyHashable: Any]) -> String? {
        (userInfo["videoId"] as? String) ?? (userInfo["momentId"] as? String)
    }
}
