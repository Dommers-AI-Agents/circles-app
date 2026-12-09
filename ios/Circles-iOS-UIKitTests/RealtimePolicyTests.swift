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

    @Test func reconnectBacksOffAndSpreads() {
        #expect(RealtimePolicy.reconnectDelay(attempt: 1, random: 0.5) == 2)
        #expect(RealtimePolicy.reconnectDelay(attempt: 2, random: 0.5) == 4)
        #expect(RealtimePolicy.reconnectDelay(attempt: 5, random: 0.5) == 30)
        #expect(RealtimePolicy.reconnectDelay(attempt: 40, random: 0.5) == 30)
        #expect(RealtimePolicy.reconnectDelay(attempt: 3, random: 0) == 4)
        #expect(RealtimePolicy.reconnectDelay(attempt: 3, random: 1) == 12)
        #expect(RealtimePolicy.reconnectDelay(attempt: 0, random: 0.5) == 2)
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
