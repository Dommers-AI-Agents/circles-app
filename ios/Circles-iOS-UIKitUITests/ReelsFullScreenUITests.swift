import XCTest

/// Reels for You full screen on a signed-in simulator (2026-12-15): opens the
/// reels, goes full screen, swipes, and saves a screenshot at each step to
/// REELS_FS_OUT so the page alignment can be checked by eye. Skipped unless
/// REELS_FS=1.
final class ReelsFullScreenUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var outDir = "/tmp/reelsfs"
    private var shot = 0

    override func setUp() { continueAfterFailure = true }

    private func hold(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

    private func snap(_ name: String) {
        shot += 1
        let url = URL(fileURLWithPath: outDir).appendingPathComponent(String(format: "%02d-%@.png", shot, name))
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }

    private func answerSystemAlert() {
        for label in ["Allow While Using App", "Allow Once", "Allow", "Don’t Allow", "Not Now", "OK"] {
            let button = springboard.buttons[label]
            if button.waitForExistence(timeout: 1.0) { button.tap(); hold(0.8); return }
        }
    }

    @discardableResult
    private func tapFirst(_ labels: [String], wait: Double = 3) -> String? {
        let deadline = Date().addingTimeInterval(wait)
        repeat {
            for label in labels {
                let button = app.buttons[label]
                if button.exists && button.isHittable { button.tap(); return label }
                let text = app.staticTexts[label]
                if text.exists && text.isHittable { text.tap(); return label }
            }
            hold(0.4)
        } while Date() < deadline
        return nil
    }

    private func swipeUp() {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0)
    }

    func testReelsFullScreen() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["REELS_FS"] == "1")
        if let dir = env["REELS_FS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<8 {
            answerSystemAlert()
            guard tapFirst(["Not now", "Not Now", "Skip", "Skip for now", "Maybe later", "Got it", "Continue"], wait: 2) != nil else { break }
            hold(1.5)
        }
        answerSystemAlert()
        if app.buttons["Activity"].exists { app.buttons["Activity"].tap() }
        hold(3)
        snap("activity")
        let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Reels for You'")).firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: 10), "no Reels bar")
        bar.tap()
        hold(3)
        // First time: the interests sheet
        tapFirst(["Done", "Save", "Cancel"], wait: 3)
        hold(6)
        snap("card")
        let expand = app.buttons["Full screen"]
        XCTAssertTrue(expand.waitForExistence(timeout: 5), "no Full screen button")
        expand.tap()
        hold(6)
        snap("full")
        for i in 1...3 {
            swipeUp()
            hold(5)
            snap("full-swipe\(i)")
        }
        let close = app.buttons["Close full screen"]
        if close.exists { close.tap() }
        hold(4)
        snap("back")
    }

    /// Hearts, the save prompt, Liked reels and Home back to Activity.
    func testHeartsAndHome() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["REELS_FS"] == "1")
        if let dir = env["REELS_FS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<8 {
            answerSystemAlert()
            guard tapFirst(["Not now", "Not Now", "Skip", "Skip for now", "Maybe later", "Got it", "Continue"], wait: 2) != nil else { break }
            hold(1.5)
        }
        if app.buttons["Activity"].exists { app.buttons["Activity"].tap() }
        hold(3)
        let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Reels for You'")).firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        bar.tap()
        hold(3)
        tapFirst(["Done", "Save", "Cancel"], wait: 2)
        hold(5)
        // Swipe until a clip with a place (its chip) is showing, then heart it
        for _ in 0..<30 {
            let chip = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Open place'")).firstMatch
            let youtube = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'on YouTube'")).firstMatch
            if chip.exists, chip.isHittable, youtube.exists, youtube.isHittable, abs(chip.frame.midY - youtube.frame.midY) < 120 { break }
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8))
            start.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)), withVelocity: .fast, thenHoldForDuration: 0)
            hold(3)
        }
        snap("h1-clip")
        let heart = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'like' AND NOT (label CONTAINS[c] 'liked reels')")).firstMatch
        if heart.exists { heart.tap() }
        hold(3)
        snap("h2-after-heart")
        tapFirst(["Not now"], wait: 3)
        hold(1)
        let liked = app.buttons["Liked reels"]
        if liked.waitForExistence(timeout: 3) { liked.tap() }
        hold(4)
        snap("h3-liked-list")
        tapFirst(["Done"], wait: 3)
        hold(2)
        app.tabBars.buttons["Home"].tap()
        hold(3)
        snap("h4-home-tap")
    }
}
