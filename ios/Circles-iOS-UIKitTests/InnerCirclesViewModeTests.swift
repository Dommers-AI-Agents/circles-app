import Foundation
import Testing
@testable import Circles_iOS

/// Settings → Inner Circles remembers List or Circles on the account
struct InnerCirclesViewModeTests {

    @Test func aNewAccountSeesTheList() {
        #expect(InnerCirclesViewMode.resolved(account: nil, phone: nil, changedHere: false) == .list)
    }

    @Test func aReinstallTakesTheAccountsChoice() {
        #expect(InnerCirclesViewMode.resolved(account: .circles, phone: nil, changedHere: false) == .circles)
        #expect(InnerCirclesViewMode.resolved(account: .list, phone: .circles, changedHere: false) == .list)
    }

    @Test func switchingBeforeTheAccountAnswersKeepsTheSwitch() {
        #expect(InnerCirclesViewMode.resolved(account: .list, phone: .circles, changedHere: true) == .circles)
    }

    @Test func theDocumentRoundTripsAndJunkIsIgnored() throws {
        let data = try JSONEncoder().encode(InnerCirclesViewMode.Document(mode: .circles))
        #expect(InnerCirclesViewMode.decode(data) == .circles)
        #expect(InnerCirclesViewMode.decode(Data("{\"mode\":\"grid\"}".utf8)) == nil)
        #expect(InnerCirclesViewMode.decode(nil) == nil)
    }
}
