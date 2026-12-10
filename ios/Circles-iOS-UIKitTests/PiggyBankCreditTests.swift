import Testing
import Foundation
@testable import Circles_iOS

/// The coin card shows the new balance under the amount (Wes, 2026-12-10)
struct PiggyBankCreditTests {
    @Test func readsTheBalance() throws {
        let json = #"{"credited":true,"coins":0.5,"eventType":"like","balance":12.5}"#
        let credit = try JSONDecoder().decode(PiggyBankCredit.self, from: Data(json.utf8))
        #expect(credit.balance == 12.5)
    }

    @Test func olderServerWithoutABalanceStillDecodes() throws {
        let json = #"{"credited":true,"coins":0.5,"eventType":"like"}"#
        let credit = try JSONDecoder().decode(PiggyBankCredit.self, from: Data(json.utf8))
        #expect(credit.coins == 0.5)
        #expect(credit.balance == nil)
    }
}
