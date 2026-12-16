import Testing
import Foundation
@testable import Circles_iOS

/// Every push type the server sends, pinned to where a tap lands. This is
/// the table the 270-line AppDelegate switch never had.
struct NotificationTapRouterTests {
    private func route(_ info: [AnyHashable: Any]) -> NotificationDestination? {
        NotificationTapRouter.destination(for: info)
    }

    @Test func typeIsFoundWhereverTheSenderPutIt() {
        #expect(NotificationTapRouter.type(in: ["type": "x"]) == "x")
        #expect(NotificationTapRouter.type(in: ["customData": ["type": "y"]]) == "y")
        #expect(NotificationTapRouter.type(in: ["data": ["type": "z"]]) == "z")
        #expect(NotificationTapRouter.type(in: ["placeId": "p"]) == nil)
        #expect(route(["placeId": "p"]) == nil)
    }

    @Test func messagesAndWidgets() {
        #expect(route(["type": "new_message", "conversationId": "c1"]) == .conversation(id: "c1"))
        #expect(route(["type": "new_message"]) == .messages)
        #expect(route(["type": "nextbar_round"]) == .homeWidget(id: "nextbar"))
        #expect(route(["type": "fridgemail"]) == .homeWidget(id: "fridgemail"))
        #expect(route(["type": "postcard_order"]) == .homeWidget(id: "postcard"))
        #expect(route(["type": "postcard_order", "orderId": "o1"]) == .postcardOrder(id: "o1"))
        #expect(route(["type": "postcard_order", "data": ["orderId": "o2"]]) == .postcardOrder(id: "o2"))
        #expect(route(["type": "postcard_order", "orderId": ""]) == .homeWidget(id: "postcard"))
        #expect(route(["type": "water_reminder"]) == .homeWidget(id: "water"))
        #expect(route(["type": "sleep_bedtime"]) == .sleepSoundsPlay)
        #expect(route(["type": "motivation_reminder"]) == .homeWidget(id: "motivation"))
        #expect(route(["type": "event_invite", "eventToken": "tok"]) == .eventInvite(token: "tok"))
        #expect(route(["type": "event_photos", "eventId": "e1"]) == .eventOpen(id: "e1"))
        // 2026-10-06: challenges and roll call open the event too
        for type in ["event_challenge", "event_rollcall", "event_rollcall_ping", "event_rsvp", "event_message", "event_reminder"] {
            #expect(route(["type": type, "eventId": "e1"]) == .eventOpen(id: "e1"))
        }
        // FavRun: invites, miles, finish, cheers all open the run
        for type in ["run_live_invite", "run_live_split", "run_live_finished", "run_cheer", "run_watcher_joined"] {
            #expect(route(["type": type, "runId": "r1"]) == .runOpen(id: "r1"))
        }
        #expect(route(["type": "run_cheer"]) == .homeWidget(id: "run"))
        #expect(route(["type": "event_joined"]) == .homeWidget(id: "events"))
        // The notification's "Send to someone" action, re-routed by NotificationActionHandler
        #expect(route(["type": "motivation_send", "lineId": "0a1b2c3d"]) == .motivationSend(lineId: "0a1b2c3d"))
        #expect(route(["type": "motivation_send"]) == .homeWidget(id: "motivation"))
        #expect(route(["type": "med_reminder", "medId": "m", "slot": 480]) == .homeWidget(id: "meds"))
        #expect(route(["type": "parking_meter"]) == .homeWidget(id: "parking"))
        #expect(route(["type": "package_expected"]) == .homeWidget(id: "packages"))
        #expect(route(["type": "lasttime_due"]) == .homeWidget(id: "lasttime"))
        #expect(route(["type": "return_window"]) == .homeWidget(id: "returnwindow"))
        #expect(route(["type": "starter_follow"]) == .network(showPending: false))
        #expect(route(["type": "starter_map"]) == nil)
        // One push type per question kind (the Lock Screen buttons differ); all open the widget.
        for t in ["care_invite", "care_ask", "care_ask_done", "care_ask_yesno", "care_ask_scale", "care_ask_text", "care_answer", "care_accepted", "care_silence",
                  "care_watcher_request", "care_watcher_invite", "care_watcher_accepted", "care_watcher_declined", "care_watcher_joined", "care_watcher_removed",
                  "care_reaction", "care_alert_response", "care_alert_handled"] {
            #expect(route(["type": t]) == .homeWidget(id: "howareyou"))
        }
        // An answer or something said about it opens that answer (Wes, 2026-10-08)
        for t in ["care_answer", "care_reaction", "care_comment", "care_alert_response", "care_alert_handled"] {
            #expect(route(["type": t, "askId": "a1"]) == .careAnswer(askId: "a1"))
        }
    }

    @Test func clubPushesOpenTheClub() {
        #expect(route(["type": "club_invite", "clubToken": "t1", "clubId": "c1"]) == .clubJoin(token: "t1"))
        #expect(route(["type": "club_invite", "clubId": "c1"]) == .clubOpen(id: "c1", postId: nil))
        for t in ["club_joined", "club_event", "club_bulletin"] {
            #expect(route(["type": t, "clubId": "c1"]) == .clubOpen(id: "c1", postId: nil))
        }
        #expect(route(["type": "club_reply", "clubId": "c1", "postId": "p1"]) == .clubOpen(id: "c1", postId: "p1"))
        #expect(route(["type": "club_bulletin"]) == .homeWidget(id: "clubs"))
    }

    @Test func dogPushesOpenThePostOrDailyCard() {
        #expect(route(["type": "dog_pet", "postId": "p1"]) == .dogPost(id: "p1"))
        #expect(route(["type": "dog_comment", "postId": "p1"]) == .dogPost(id: "p1"))
        #expect(route(["type": "daily_dog", "dailyId": "d1"]) == .dailyDog(id: "d1"))
        #expect(route(["type": "daily_dog"]) == .homeWidget(id: "dogs"))
        #expect(route(["type": "dog_pet"]) == .homeWidget(id: "dogs"))
        #expect(route(["type": "dog_reminder"]) == .homeWidget(id: "dogs"))
    }

    /// Brew Journal: a cheer or a comment opens that rating; without an id, the widget.
    @Test func brewsPushesOpenTheRating() {
        #expect(route(["type": "brews_cheer", "ratingId": "u_e1"]) == .brewsRating(id: "u_e1"))
        #expect(route(["type": "brews_comment", "ratingId": "u_e1"]) == .brewsRating(id: "u_e1"))
        #expect(route(["type": "brews_cheer"]) == .homeWidget(id: "brews"))
    }

    /// How Are You health heads-up: the check-in's health dashboard.
    @Test func careHealthAlertOpensTheDashboard() {
        #expect(route(["type": "care_health_alert", "planId": "owner_parent"]) == .careHealth(planId: "owner_parent"))
        #expect(route(["type": "care_health_alert"]) == .homeWidget(id: "howareyou"))
        #expect(route(["type": "health_note"]) == .homeWidget(id: "health"))
    }

    @Test func fridgeMailCardsOpenTheirCard() {
        // Pushes from 2026-10-18 on
        #expect(route(["type": "fridgemail", "cardId": "fm_abc"]) == .fridgeMailCard(id: "fm_abc"))
        #expect(route(["type": "fridgemail"]) == .homeWidget(id: "fridgemail"))
        // Older bell rows: Fridge Mail cards went out as postcard_order
        #expect(route(["type": "postcard_order", "orderId": "fm_abc"]) == .fridgeMailCard(id: "fm_abc"))
        #expect(route(["type": "postcard_order", "orderId": "5EC184CC"]) == .postcardOrder(id: "5EC184CC"))
    }

    @Test func placesCirclesAndActivity() {
        // A suggested place opens the place, not the list it sits in (Wes, 2026-11-25)
        #expect(route(["type": "new_suggestion", "placeId": "p", "suggestionId": "s", "fromUserName": "Wesley"])
                == .suggestedPlace(placeId: "p", fromName: "Wesley", suggestionId: "s"))
        #expect(route(["type": "new_suggestion", "placeId": "p"]) == .suggestedPlace(placeId: "p", fromName: nil, suggestionId: nil))
        #expect(route(["type": "new_suggestion", "placeId": "", "suggestionId": "s"]) == .suggestions(placeId: nil, suggestionId: "s"))
        #expect(route(["type": "new_suggestion"]) == .suggestions(placeId: nil, suggestionId: nil))
        #expect(route(["type": "new_place", "circleId": "c"]) == .circle(id: "c", showComments: nil))
        #expect(route(["type": "new_place"]) == nil)
        #expect(route(["type": "place_commented", "placeId": "p"]) == .place(id: "p", showComments: true))
        #expect(route(["type": "place_liked", "placeId": "p"]) == .place(id: "p", showComments: false))
        #expect(route(["type": "store_alert", "placeId": "g"]) == .place(id: "g", showComments: nil))
        #expect(route(["type": "store_alert"]) == nil)
        #expect(route(["type": "store_nudge", "placeId": "g", "venueId": "v"]) == .place(id: "g", showComments: nil))
        #expect(route(["type": "store_nudge"]) == nil)
        #expect(route(["type": "waitlist_joined", "venueId": "v"]) == .venueWaitlist(venueId: "v"))
        #expect(route(["type": "waitlist_ready", "placeId": "g", "venueId": "v"]) == .place(id: "g", showComments: nil))
        #expect(route(["type": "waitlist_update"]) == nil)
        #expect(route(["type": "place_liked", "activityId": "a"]) == .activity(id: "a"))
        #expect(route(["type": "circle_commented", "circleId": "c"]) == .circle(id: "c", showComments: true))
        #expect(route(["type": "circle_liked", "activityId": "a"]) == .activity(id: "a"))
        #expect(route(["type": "activity_like", "activityId": "a"]) == .activity(id: "a"))
        // A reaction opens what the activity was about (Wes, 2026-11-10)
        #expect(route(["type": "activity_reaction", "activityId": "a", "placeId": "p"]) == .place(id: "p", showComments: nil))
        #expect(route(["type": "activity_reaction", "activityId": "a", "videoId": "v"]) == .video(id: "v"))
        #expect(route(["type": "activity_reaction", "activityId": "a", "circleId": "c"]) == .circle(id: "c", showComments: nil))
        #expect(route(["type": "activity_reaction", "activityId": "a"]) == .activity(id: "a"))
        #expect(route(["type": "activity_update"]) == .activity(id: nil))
    }

    @Test func checkInsKeepTheArmThatActuallyRan() {
        // The old switch listed "check_in"/"checkin" twice; only the first arm
        // (place, else activity) was reachable. check_in_response never had
        // the activity fallback.
        #expect(route(["type": "check_in", "placeId": "p"]) == .place(id: "p", showComments: nil))
        #expect(route(["type": "checkin", "activityId": "a"]) == .activity(id: "a"))
        #expect(route(["type": "check_in_response", "placeId": "p"]) == .place(id: "p", showComments: nil))
        #expect(route(["type": "check_in_response", "activityId": "a"]) == nil)
    }

    @Test func networkSummaryAndStashedLinks() {
        #expect(route(["type": "connection_request"]) == .network(showPending: true))
        #expect(route(["type": "connection_accepted", "acceptedByUserId": "u"]) == .connectionAccepted(userId: "u"))
        #expect(route(["type": "connection_accepted"]) == .network(showPending: false))
        #expect(route(["type": "daily_summary"]) == .dailySummary)
        #expect(route(["type": "all_places_map"]) == .postOrStash(navName: "NavigateToAllPlacesMap", pending: "all-places-map", object: nil))
        #expect(route(["type": "create_wallet"]) == .postOrStash(navName: "NavigateToCreateWallet", pending: "create-wallet", object: nil))
        #expect(route(["type": ProximityNotificationScheduler.notificationType, "placeId": "p"]) == .proximityCheckIn(placeId: "p"))
        #expect(route(["type": ProximityNotificationScheduler.notificationType, "placeId": ""]) == nil)
        // The opt-out banner is the same notification with one more button.
        #expect(route(["type": ProximityNotificationScheduler.notificationType, "placeId": "p",
                       "category": ProximityNotificationScheduler.optOutCategoryIdentifier]) == .proximityCheckIn(placeId: "p"))
        #expect(route(["type": "favcoin_claim_settled"]) == .piggyBank)
    }

    @Test func peopleMomentsAndStores() {
        #expect(route(["type": "new_follower", "fromUserId": "u"]) == .userProfile(id: "u"))
        #expect(route(["type": "user_followed", "actorId": "u"]) == .userProfile(id: "u"))
        #expect(route(["type": "new_follower"]) == nil)
        // Private profiles (2026-11-02): the ask opens the requests list, the yes opens who said it
        #expect(route(["type": "follow_request", "fromUserId": "u"]) == .deepLink(URL(string: "circles://settings/follow-requests")!))
        #expect(route(["type": "follow_request_accepted", "fromUserId": "u"]) == .userProfile(id: "u"))
        #expect(route(["type": "moment_tag", "momentId": "m"]) == .video(id: "m"))
        #expect(route(["type": "video_liked", "placeId": "p"]) == .place(id: "p", showComments: nil))
        #expect(route(["type": "store_claim"]) == .meTab)
        // An approved claim opens that store's welcome and owner tour (2026-12-16)
        #expect(route(["type": "store_claim_approved", "venueId": "v1"]) == .ownerTour(venueId: "v1"))
        #expect(route(["type": "store_claim_approved"]) == .meTab)
        #expect(PendingLinkParser.parse("owner-tour:v1") == .ownerTour(venueId: "v1"))
    }

    @Test func unknownTypesRouteOnTheDataTheyCarryInTheOldOrder() {
        #expect(route(["type": "mystery", "activityId": "a", "placeId": "p"]) == .activity(id: "a"))
        #expect(route(["type": "mystery", "circleId": "c", "placeId": "p"]) == .circle(id: "c", showComments: nil))
        #expect(route(["type": "mystery", "placeId": "p", "conversationId": "c"]) == .place(id: "p", showComments: nil))
        #expect(route(["type": "mystery", "conversationId": "c"]) == .conversation(id: "c"))
        #expect(route(["type": "mystery", "videoId": "v"]) == .video(id: "v"))
        #expect(route(["type": "mystery", "actorId": "u"]) == .userProfile(id: "u"))
        #expect(route(["type": "mystery", "deepLink": "circles://place/1"]) == .deepLink(URL(string: "circles://place/1")!))
        #expect(route(["type": "mystery", "deepLink": "https://x"]) == nil)
        #expect(route(["type": "mystery"]) == nil)
    }
}

/// The quote of the day. The push has carried `quoteId` since it shipped and
/// nothing on the client read it — a tap went nowhere.
@Suite("Daily quote taps")
struct DailyQuoteTapTests {
    @Test func aQuoteTapOpensThatQuote() {
        #expect(NotificationTapRouter.destination(for: ["type": "daily_quote", "quoteId": "rumi-wound"])
                == .dailyQuote(id: "rumi-wound"))
    }

    @Test func nestedPayloadsAreReadTheSameWay() {
        #expect(NotificationTapRouter.destination(for: ["data": ["type": "daily_quote", "quoteId": "ashe-start"]])
                == .dailyQuote(id: "ashe-start"))
    }

    @Test func theQuoteTextRidesAlongForTheReel() {
        let info: [AnyHashable: Any] = ["type": "daily_quote", "quoteId": "ashe-start",
                                        "text": "Start where you are.", "author": "Arthur Ashe"]
        #expect(NotificationTapRouter.destination(for: info)
                == .dailyQuote(id: "ashe-start", text: "Start where you are.", author: "Arthur Ashe"))
    }

    @Test func withoutAnIdItStillOpensTheWidget() {
        // An older server, or a quote retired since — the page is better than
        // nowhere, which is where these taps used to go.
        #expect(NotificationTapRouter.destination(for: ["type": "daily_quote"]) == .homeWidget(id: "quotes"))
    }

    @Test func theColdStartShapeRoundTrips() {
        // A push tap is the cold-start case: killed app, no tab bar yet, so
        // the id rides through UserDefaults as "quote:<id>".
        #expect(PendingLinkParser.parse("quote:rumi-wound") == .quote(id: "rumi-wound"))
    }
}
