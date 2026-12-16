import Testing
import Foundation
@testable import Circles_iOS

struct RealtimePolicyTests {

    @Test func streamIsOnUnlessTheServerTurnsItOff() {
        #expect(RealtimePolicy.streamEnabled(nil) == true)
        #expect(RealtimePolicy.streamEnabled(ClientConfig.Realtime(stream: nil)) == true)
        #expect(RealtimePolicy.streamEnabled(ClientConfig.Realtime(stream: true)) == true)
        #expect(RealtimePolicy.streamEnabled(ClientConfig.Realtime(stream: false)) == false)
    }

    @Test func nothingLiveRunsUntilTheAppHasReachedTheForeground() {
        // A launch iOS made in the background: never came forward
        #expect(RealtimePolicy.liveWorkAllowed(hasReachedForeground: false, inBackground: false) == false)
        #expect(RealtimePolicy.liveWorkAllowed(hasReachedForeground: true, inBackground: false) == true)
        #expect(RealtimePolicy.liveWorkAllowed(hasReachedForeground: true, inBackground: true) == false)
        #expect(RealtimePolicy.liveWorkAllowed(hasReachedForeground: false, inBackground: true) == false)
    }

    @Test func reconnectBacksOffAndSpreads() {
        #expect(RealtimePolicy.reconnectDelay(attempt: 1, random: 0.5) == 10)
        #expect(RealtimePolicy.reconnectDelay(attempt: 2, random: 0.5) == 20)
        #expect(RealtimePolicy.reconnectDelay(attempt: 5, random: 0.5) == 160)
        #expect(RealtimePolicy.reconnectDelay(attempt: 6, random: 0.5) == 200)
        #expect(RealtimePolicy.reconnectDelay(attempt: 40, random: 0.5) == 200)
        // First try 5-15 s, never past 5 minutes
        #expect(RealtimePolicy.reconnectDelay(attempt: 1, random: 0) == 5)
        #expect(RealtimePolicy.reconnectDelay(attempt: 1, random: 1) == 15)
        #expect(RealtimePolicy.reconnectDelay(attempt: 40, random: 1) == 300)
        #expect(RealtimePolicy.reconnectDelay(attempt: 0, random: 0.5) == 10)
    }

    @Test func aRefusedSignInStopsRetrying() {
        #expect(RealtimePolicy.streamRetry(status: 401, retryAfter: nil, attempt: 1, random: 0.5) == .waitForNewToken)
        #expect(RealtimePolicy.streamRetry(status: 403, retryAfter: 30, attempt: 9, random: 0.5) == .waitForNewToken)
    }

    @Test func otherFailuresBackOff() {
        #expect(RealtimePolicy.streamRetry(status: nil, retryAfter: nil, attempt: 1, random: 0.5) == .after(10))
        #expect(RealtimePolicy.streamRetry(status: 500, retryAfter: nil, attempt: 3, random: 0.5) == .after(40))
        #expect(RealtimePolicy.streamRetry(status: 404, retryAfter: nil, attempt: 9, random: 1) == .after(300))
    }

    @Test func retryAfterIsObeyedAndNeverUndercut() {
        // Longer than the backoff: wait what was asked, spread upward only
        #expect(RealtimePolicy.streamRetry(status: 429, retryAfter: 60, attempt: 1, random: 0) == .after(60))
        #expect(RealtimePolicy.streamRetry(status: 503, retryAfter: 60, attempt: 1, random: 1) == .after(90))
        // Shorter than the backoff: the backoff stands
        #expect(RealtimePolicy.streamRetry(status: 503, retryAfter: 2, attempt: 4, random: 0.5) == .after(80))
        // Not a status that carries one; and a silly one is bounded
        #expect(RealtimePolicy.streamRetry(status: 500, retryAfter: 600, attempt: 1, random: 0.5) == .after(10))
        #expect(RealtimePolicy.streamRetry(status: 429, retryAfter: 86_400, attempt: 1, random: 0) == .after(900))
    }

    @Test func backoffResetsOnlyAfterAStreamStayedHealthy() {
        #expect(RealtimePolicy.nextReconnectAttempt(previous: 4, healthyFor: nil) == 5)
        // Connected, said hello, died: still backing off
        #expect(RealtimePolicy.nextReconnectAttempt(previous: 4, healthyFor: 2) == 5)
        #expect(RealtimePolicy.nextReconnectAttempt(previous: 4, healthyFor: 60) == 1)
        #expect(RealtimePolicy.nextReconnectAttempt(previous: 0, healthyFor: nil) == 1)
    }

    @Test func aHealthyStreamTickAsksOnlyForTheCountUnlessTheListIsShowing() {
        let quiet = RealtimePolicy.MessageRefresh()
        #expect(RealtimePolicy.messageTick(streamHealthy: true, conversationsVisible: false, chatOpen: false) == quiet)
        // The chat on screen is still refreshed: edits and read receipts
        // don't come on the stream
        #expect(RealtimePolicy.messageTick(streamHealthy: true, conversationsVisible: false, chatOpen: true)
                == RealtimePolicy.MessageRefresh(list: false, openChat: true))
        #expect(RealtimePolicy.messageTick(streamHealthy: true, conversationsVisible: true, chatOpen: false)
                == RealtimePolicy.MessageRefresh(list: true, openChat: false))
    }

    @Test func withoutAStreamTheTickRefreshesWhatIsOnScreen() {
        #expect(RealtimePolicy.messageTick(streamHealthy: false, conversationsVisible: false, chatOpen: true)
                == RealtimePolicy.MessageRefresh(list: false, openChat: true))
        #expect(RealtimePolicy.messageTick(streamHealthy: false, conversationsVisible: true, chatOpen: false)
                == RealtimePolicy.MessageRefresh(list: true, openChat: false))
        #expect(RealtimePolicy.messageTick(streamHealthy: false, conversationsVisible: false, chatOpen: false)
                == RealtimePolicy.MessageRefresh())
    }

    @Test func aChangedCountFetchesWhatTheTickDidNot() {
        let quiet = RealtimePolicy.MessageRefresh()
        #expect(RealtimePolicy.afterUnreadCount(changed: false, chatOpen: true, tick: quiet) == quiet)
        #expect(RealtimePolicy.afterUnreadCount(changed: true, chatOpen: true, tick: quiet)
                == RealtimePolicy.MessageRefresh(list: true, openChat: true))
        #expect(RealtimePolicy.afterUnreadCount(changed: true, chatOpen: false, tick: quiet)
                == RealtimePolicy.MessageRefresh(list: true, openChat: false))
        // Already fetched by a no-stream tick: not fetched twice
        let both = RealtimePolicy.MessageRefresh(list: true, openChat: true)
        #expect(RealtimePolicy.afterUnreadCount(changed: true, chatOpen: true, tick: both) == quiet)
    }

    @Test func theBellPollIsAFallbackWhileTheStreamIsHealthy() {
        #expect(RealtimePolicy.bellPollInterval(streamHealthy: true) == 300)
        #expect(RealtimePolicy.bellPollInterval(streamHealthy: false) == 30)
    }

    @Test func activityEventsDoNotFetchTheBellWhileTheStreamIsHealthy() {
        // The stream sends new_notification / notification_count itself
        #expect(!RealtimePolicy.bellFetchOnActivityEvent(streamHealthy: true))
        #expect(RealtimePolicy.bellFetchOnActivityEvent(streamHealthy: false))
    }

    @Test func aPlannedEndingComesBackQuicklyButSpread() {
        #expect(RealtimePolicy.resumeDelay(random: 0) == 0.5)
        #expect(RealtimePolicy.resumeDelay(random: 1) == 3)
    }

    @Test func pollingSlowsWhenTheStreamIsHealthy() {
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: true, config: nil) == 60)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: true, streamHealthy: true, config: nil) == 20)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: false, config: nil) == 10)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: true, streamHealthy: false, config: nil) == 5)
    }

    @Test func theServerCanSetBothIntervalsWithinFloors() {
        let config = ClientConfig.Realtime(stream: true, messagePollSeconds: 120, messagePollSecondsNoStream: 30)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: true, config: config) == 120)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: true, streamHealthy: true, config: config) == 20)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: false, config: config) == 30)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: true, streamHealthy: false, config: config) == 5)
        let tooFast = ClientConfig.Realtime(stream: true, messagePollSeconds: 1, messagePollSecondsNoStream: 1)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: true, config: tooFast) == 15)
        #expect(RealtimePolicy.messagePollInterval(messagesTabActive: false, streamHealthy: false, config: tooFast) == 5)
    }

    @Test func pushRegistrationRetriesThreeTimesThenStops() {
        #expect(RealtimePolicy.deviceTokenRetryDelay(attempt: 1) == 5)
        #expect(RealtimePolicy.deviceTokenRetryDelay(attempt: 2) == 30)
        #expect(RealtimePolicy.deviceTokenRetryDelay(attempt: 3) == 120)
        #expect(RealtimePolicy.deviceTokenRetryDelay(attempt: 4) == nil)
    }
}
