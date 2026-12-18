import XCTest

/// The Workouts home's stats bar and report (2026-12-18), screenshotted to
/// WORKOUTS_OUT for a look. Skipped unless WORKOUTS_UI=1.
final class WorkoutsDashboardUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var outDir = "/tmp/workouts-ui"
    private var shot = 0

    private func hold(_ s: Double) { Thread.sleep(forTimeInterval: s) }
    private func snap(_ name: String) {
        shot += 1
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(String(format: "%02d-%@.png", shot, name)))
    }
    private func tapFirst(_ labels: [String], wait: Double = 3) -> Bool {
        let deadline = Date().addingTimeInterval(wait)
        repeat {
            for label in labels {
                for element in [app.buttons[label], app.staticTexts[label]] where element.exists && element.isHittable {
                    element.tap(); return true
                }
            }
            hold(0.4)
        } while Date() < deadline
        return false
    }

    func testDashboard() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<6 {
            for label in ["Allow While Using App", "Allow", "Not Now", "OK"] where springboard.buttons[label].exists { springboard.buttons[label].tap() }
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        _ = tapFirst(["Widgets"], wait: 5)
        hold(2)
        let search = app.searchFields.firstMatch.exists ? app.searchFields.firstMatch : app.textFields["Search widgets"]
        if search.waitForExistence(timeout: 4) { search.tap(); search.typeText("Workouts"); hold(2) }
        hold(3)
        let result = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Log sets'")).firstMatch
        if result.waitForExistence(timeout: 5) { result.tap() } else { _ = tapFirst(["Workouts"], wait: 6) }
        hold(5)
        // A workout left running on the test account: end it to reach the home
        if app.buttons["Finish"].exists {
            snap("was-running")
            _ = tapFirst(["Finish"], wait: 2)
            hold(2)
            snap("finish-dialog")
            _ = tapFirst(["Discard workout", "Discard", "Finish workout", "Finish", "Save", "Done"], wait: 3)
            hold(3)
            _ = tapFirst(["Done", "Close"], wait: 3)
            hold(3)
        }
        snap("home")
        let bar = app.buttons.matching(NSPredicate(format: "label CONTAINS 'workouts this week'")).firstMatch
        if bar.waitForExistence(timeout: 5) { bar.tap() }
        hold(3)
        snap("report")
        app.swipeUp()
        hold(2)
        snap("report-2")
        _ = tapFirst(["Done"], wait: 3)
        hold(2)
        app.swipeUp()
        hold(2)
        snap("home-scrolled")
    }

    /// Coach Mane's gym video card (2026-12-18: our own card, plays in TikTok).
    func testGymVideoCard() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/motivation?video=gym")!)
        hold(8)
        _ = tapFirst(["Open"], wait: 3)
        hold(5)
        snap("gym-card")
        hold(6)
        snap("gym-card-later")
    }

    /// First open of an unpinned widget drops the "Pin it" notice (2026-12-18).
    func testPinTip() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/quotes")!)
        hold(3)
        snap("pin-tip")
        hold(2)
        snap("pin-tip-2")
    }
}
