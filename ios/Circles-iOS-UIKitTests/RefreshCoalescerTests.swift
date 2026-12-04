import Testing
@testable import Circles_iOS

struct RefreshCoalescerTests {
    @Test func aBurstCostsOneRefreshAndOneFollowUp() {
        var c = RefreshCoalescer()
        let first = c.request()
        #expect(first)                                  // starts
        var started = 0
        for _ in 0..<20 where c.request() { started += 1 }
        #expect(started == 0)                           // all fold into one follow-up
        let followUp = c.finish()
        #expect(followUp)                               // the follow-up runs
        let again = c.finish()
        #expect(!again)                                 // then idle
        #expect(!c.isRunning)
    }

    @Test func aLoneRequestRunsOnce() {
        var c = RefreshCoalescer()
        _ = c.request()
        let followUp = c.finish()
        #expect(!followUp)
        let next = c.request()
        #expect(next)                                   // idle again: starts at once
    }

    @Test func aRequestDuringTheFollowUpQueuesAnother() {
        var c = RefreshCoalescer()
        _ = c.request(); _ = c.request()
        let followUp = c.finish()
        #expect(followUp)
        let during = c.request()
        #expect(!during)                                // arrives during it: queued
        let second = c.finish()
        #expect(second)
        let idle = c.finish()
        #expect(!idle)
    }
}
