import Testing
@testable import Circles_iOS

struct NewConnectionGuideCopyTests {
    @Test func senderAndAccepterHearDifferentOpenings() {
        let sender = NewConnectionGuideCopy.stops(friendName: "Heather", role: .theyAccepted)
        let accepter = NewConnectionGuideCopy.stops(friendName: "Wes", role: .iAccepted)
        #expect(sender.count == 4)
        #expect(accepter.count == 4)
        #expect(sender[0].title == "Heather accepted!")
        #expect(accepter[0].title == "You and Wes are connected")
        #expect(sender[1].title == "Heather\u{2019}s circles")
        #expect(sender[2].title == "Heather\u{2019}s map")
        #expect(sender[3].title == "Say hi")
        #expect(sender[3].message != accepter[3].message)
    }

    @Test func finishAsksForAPlace() {
        let finish = NewConnectionGuideCopy.finish(friendName: "Heather")
        #expect(finish.next == ScreenGuideCopy.addPlaceNext)
        #expect(finish.back == "Done")
        #expect(finish.message?.contains("Heather") == true)
    }

    @Test func shortNames() {
        #expect(NewConnectionGuideCopy.shortName("Heather Smith") == "Heather")
        #expect(NewConnectionGuideCopy.shortName("  Cher ") == "Cher")
        #expect(NewConnectionGuideCopy.shortName(nil) == "your new connection")
        #expect(NewConnectionGuideCopy.shortName("") == "your new connection")
    }
}
