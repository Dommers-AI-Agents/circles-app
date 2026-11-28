import XCTest

/// The first launch after the App Clip saved a store, for a new account
/// (Wes, 2026-11-28): the store's page with confetti and its guide → the
/// circle it went in → Home's map with the store selected → the usual first
/// run → the home tutorial. Needs that account's sign-in hand-off in the app
/// group container before launch (the clip's mailbox, with a welcome for the
/// store). Skipped unless CLIP_STORE_WALK=1. Prints WALKMARK lines so a
/// screenshot loop running beside it can be lined up with each step.
final class ClipStoreWalkUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() { continueAfterFailure = true }

    private func hold(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

    private func mark(_ name: String) {
        print(String(format: "WALKMARK %.3f %@", Date().timeIntervalSince1970, name))
    }

    /// Taps the first of these buttons on screen; says which
    @discardableResult
    private func tapFirst(_ labels: [String], wait: Double) -> String? {
        let deadline = Date().addingTimeInterval(wait)
        repeat {
            for label in labels {
                let button = app.buttons[label]
                if button.exists && button.isHittable { button.tap(); return label }
            }
            hold(0.5)
        } while Date() < deadline
        return nil
    }

    private func answerSystemAlert() {
        for label in ["Allow While Using App", "Allow Once", "Allow", "Don’t Allow", "Not Now", "OK"] {
            let button = springboard.buttons[label]
            if button.waitForExistence(timeout: 1) { button.tap(); hold(1); return }
        }
    }

    func testStoreWalkAfterTheClip() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["CLIP_STORE_WALK"] == "1")
        let store = ProcessInfo.processInfo.environment["CLIP_STORE_NAME"] ?? "Port Coffee"
        app.launch()
        mark("launch")
        answerSystemAlert()

        // The store's page guide: each bubble's Next, then its last card
        for _ in 0..<5 {
            guard let tapped = tapFirst(["Next", "Keep exploring"], wait: 20) else { break }
            mark("page:\(tapped)")
            hold(1.5)
            if tapped == "Keep exploring" { break }
        }

        // The circle it went in: the bubble, or the button under the list
        hold(2)
        mark("circle")
        if let tapped = tapFirst(["Next", "See \(store) on your map"], wait: 15) { mark("circle:\(tapped)") }

        // Home's map with the store's pin selected
        hold(3)
        mark("map")
        if let tapped = tapFirst(["Next"], wait: 15) { mark("map:\(tapped)") }

        // The usual first run: take each screen's way on
        for step in 0..<10 {
            answerSystemAlert()
            let field = app.textFields.firstMatch
            if field.exists && field.isHittable && app.staticTexts["What should we call you?"].exists {
                field.tap(); field.typeText("Walk Tester"); hold(0.5)
            }
            guard let tapped = tapFirst(["Continue", "Next", "Not now", "Not Now", "Skip", "Maybe later", "Done", "Got it", "Let's go"], wait: 10) else { break }
            mark("firstRun\(step):\(tapped)")
            hold(2)
        }
        mark("end")
        hold(4)
    }
}
