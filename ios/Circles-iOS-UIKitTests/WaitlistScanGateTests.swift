import Testing
import Foundation
@testable import Circles_iOS

/// Joining a store's line takes a scan of its window or register code (Wes,
/// 2026-12-04): right after a scan the app asks "Waiting for a table?" with
/// Join the line / No; the host adds walk-ins by name.
struct WaitlistScanGateTests {
    private func entry(_ status: String, walkIn: Bool? = nil) -> WaitlistEntry {
        var e = WaitlistEntry(entryId: "e1", venueId: "v1", venueName: "Sal's", placeId: nil, userId: nil, name: "Smith",
                              partySize: 4, status: status, joinedAt: nil, notifiedAt: nil, position: 2,
                              estimateMinutes: 30, holdMinutes: 15, alreadyInLine: nil)
        e.walkIn = walkIn
        return e
    }
    private let on = ScanWaitlist(enabled: true, quoteMinutes: 15, canJoin: true)

    @Test func asksAfterAScanAtAStoreTakingAWaitlist() {
        #expect(ScanWaitlistPrompt.shouldAsk(waitlist: on, myWaitlist: nil))
        #expect(ScanWaitlistPrompt.shouldAsk(waitlist: ScanWaitlist(enabled: true, quoteMinutes: 15, canJoin: nil), myWaitlist: nil))
        // A spot that's over doesn't stop a new one
        #expect(ScanWaitlistPrompt.shouldAsk(waitlist: on, myWaitlist: entry("seated")))
    }

    @Test func noQuestionWhenThereIsNothingToAsk() {
        #expect(!ScanWaitlistPrompt.shouldAsk(waitlist: nil, myWaitlist: nil))
        #expect(!ScanWaitlistPrompt.shouldAsk(waitlist: ScanWaitlist(enabled: false, quoteMinutes: 15, canJoin: true), myWaitlist: nil))
        // Already in line: their spot is on the page
        #expect(!ScanWaitlistPrompt.shouldAsk(waitlist: on, myWaitlist: entry("waiting")))
        #expect(!ScanWaitlistPrompt.shouldAsk(waitlist: on, myWaitlist: entry("notified")))
    }

    @Test func promptWords() {
        #expect(WaitlistCopy.scanPromptTitle(storeName: "Sal's Bakery") == "Waiting for a table at Sal's Bakery?")
        #expect(WaitlistCopy.scanPromptMessage(quoteMinutes: 15).contains("15 minutes"))
        #expect(WaitlistCopy.scanPromptNo == "No")
        #expect(WaitlistCopy.scanToJoinRow == "Scan the QR code at the store to join the line")
    }

    @Test func walkInPartySizes() {
        #expect(WaitlistCopy.walkInPartySize("4") == 4)
        #expect(WaitlistCopy.walkInPartySize(" 3 ") == 3)
        #expect(WaitlistCopy.walkInPartySize("") == 2)
        #expect(WaitlistCopy.walkInPartySize(nil) == 2)
        #expect(WaitlistCopy.walkInPartySize("lots") == 2)
        #expect(WaitlistCopy.walkInPartySize("40") == 12)
        #expect(WaitlistCopy.walkInPartySize("0") == 1)
    }

    @Test func locationThatFailedStillGetsAsked() {
        // Wes, 2026-12-04: "allow them if the location check fails"
        #expect(ScanWaitlistPrompt.shouldAsk(waitlist: ScanWaitlist(enabled: true, quoteMinutes: 15, canJoin: false), myWaitlist: nil))
    }

    @Test func hostRowFlagsAnUnconfirmedLocation() {
        var e = entry("waiting")
        e.locationUnconfirmed = true
        #expect(WaitlistCopy.hostRow(e).contains("location not confirmed"))
        #expect(!WaitlistCopy.hostRow(entry("waiting")).contains("location"))
    }

    @Test func hostRowMarksWalkIns() {
        #expect(WaitlistCopy.hostRow(entry("waiting", walkIn: true)).hasPrefix("Smith · party of 4 · walk-in"))
        #expect(!WaitlistCopy.hostRow(entry("waiting")).contains("walk-in"))
    }

    @Test func scanAnswerDecodesTheWaitlist() throws {
        let json = #"{"enabled":true,"quoteMinutes":20,"canJoin":false}"#
        let w = try JSONDecoder().decode(ScanWaitlist.self, from: Data(json.utf8))
        #expect(w.waitlist == StoreWaitlist(enabled: true, quoteMinutes: 20))
        #expect(w.canJoin == false)
    }
}
