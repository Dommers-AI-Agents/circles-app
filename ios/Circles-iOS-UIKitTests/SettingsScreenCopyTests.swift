import Testing
@testable import Circles_iOS

struct SettingsScreenCopyTests {
    @Test func accountLineJoinsPlanAndCounts() {
        #expect(SettingsScreenCopy.accountLine(plan: "Premium", places: 142, circles: 8) == "Premium · 142 places · 8 circles")
        #expect(SettingsScreenCopy.accountLine(plan: "Free", places: 1, circles: 1) == "Free · 1 place · 1 circle")
    }

    @Test func accountLineFoldsMissingAndZeroCounts() {
        #expect(SettingsScreenCopy.accountLine(plan: "Premium", places: nil, circles: 0) == "Premium")
        #expect(SettingsScreenCopy.accountLine(plan: nil, places: 0, circles: nil) == nil)
        #expect(SettingsScreenCopy.accountLine(plan: "", places: 3, circles: nil) == "3 places")
    }

    @Test func subscriptionsLineCountsAndFlagsProblems() {
        #expect(SettingsScreenCopy.subscriptionsLine(count: 2, paymentIssues: 0, loaded: true) == "2 subscriptions")
        #expect(SettingsScreenCopy.subscriptionsLine(count: 1, paymentIssues: 1, loaded: true) == "1 subscription · 1 payment problem")
        #expect(SettingsScreenCopy.subscriptionsLine(count: 3, paymentIssues: 2, loaded: true) == "3 subscriptions · 2 payment problems")
        #expect(SettingsScreenCopy.subscriptionsLine(count: 0, paymentIssues: 0, loaded: true) == "Nothing you pay for right now")
        #expect(SettingsScreenCopy.subscriptionsLine(count: 0, paymentIssues: 0, loaded: false) == nil)
    }

    @Test func visitTrackingLineSaysOnWithTheMinimum() {
        #expect(SettingsScreenCopy.visitTrackingLine(enabled: true, minutes: 5) == "On · stays of 5+ minutes count")
        #expect(SettingsScreenCopy.visitTrackingLine(enabled: true, minutes: 1) == "On · stays of 1+ minute count")
        #expect(SettingsScreenCopy.visitTrackingLine(enabled: false, minutes: 5) == "Off")
    }

    @Test func exclusionLineNamesWhatIsSkipped() {
        #expect(SettingsScreenCopy.exclusionLine(excludeHome: true, excludeWork: true) == "Home and work skipped")
        #expect(SettingsScreenCopy.exclusionLine(excludeHome: true, excludeWork: false) == "Home skipped")
        #expect(SettingsScreenCopy.exclusionLine(excludeHome: false, excludeWork: true) == "Work skipped")
        #expect(SettingsScreenCopy.exclusionLine(excludeHome: false, excludeWork: false) == nil)
    }

    @Test func shortcutsLineSaysHowManyAreChosen() {
        #expect(SettingsScreenCopy.shortcutsLine(chosen: 2, max: 4) == "2 of 4 chosen")
    }
}
