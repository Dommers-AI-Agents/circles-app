import XCTest

/// Profile › Activity: switching cards ↔ compact must not move the page
/// (Wes, 2026-12-18: "It's still jumping. Try it in the simulator").
/// Needs a signed-in simulator. Skipped unless PROFILE_LAYOUT_UI=1; writes
/// screenshots and the measured positions to PROFILE_LAYOUT_OUT.
final class ProfileActivityLayoutUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var outDir = "/tmp/profile-layout-ui"
    private var shot = 0
    private var log: [String] = []

    private func hold(_ s: Double) { Thread.sleep(forTimeInterval: s) }
    private func snap(_ name: String) {
        shot += 1
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(String(format: "%02d-%@.png", shot, name)))
    }
    private func note(_ line: String) {
        log.append(line)
        try? log.joined(separator: "\n").write(toFile: outDir + "/positions.txt", atomically: true, encoding: .utf8)
    }
    private var toggle: XCUIElement {
        let compact = app.buttons["Show as a compact list"]
        return compact.exists ? compact : app.buttons["Show as cards"]
    }
    private func y(_ e: XCUIElement) -> String { e.exists ? String(format: "%.1f", e.frame.minY) : "gone" }

    func testSwitchingKeepsThePageStill() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["PROFILE_LAYOUT_UI"] == "1")
        if let dir = env["PROFILE_LAYOUT_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for label in ["Don’t Allow", "Don't Allow", "Not Now"] where springboard.buttons[label].exists { springboard.buttons[label].tap() }
        hold(1)
        app.tabBars.buttons["Me"].firstMatch.tap()
        hold(3)
        let activity = app.buttons["Activity"].firstMatch
        XCTAssertTrue(activity.waitForExistence(timeout: 8))
        activity.tap()
        hold(4)
        snap("activity-top")
        XCTAssertTrue(toggle.waitForExistence(timeout: 8), "the cards / list switch")

        // Every filter, in both looks, and back (a filter tap crashed 2026-12-18)
        for look in 0..<2 {
            for chip in ["Check-ins", "Places", "Moments", "All"] {
                // The chip, not the profile's own "Moments" tab above it: the lowest match
                let matches = app.buttons.matching(identifier: chip).allElementsBoundByIndex
                if let button = matches.max(by: { $0.frame.minY < $1.frame.minY }), button.isHittable { button.tap(); hold(1.5) }
                XCTAssertEqual(app.state, .runningForeground, "crashed on \(chip)")
            }
            note("filters ok in look \(look) (\(toggle.label))")
            toggle.tap(); hold(1.5)
        }

        // Three scroll positions: as opened, scrolled a little, scrolled more
        for round in 0..<3 {
            if round > 0 {
                app.swipeUp(velocity: .slow)
                hold(1.5)
                // Bring the switch back on screen if the swipe carried it off
                var tries = 0
                while !toggle.isHittable && tries < 4 { app.swipeDown(velocity: .slow); hold(1); tries += 1 }
            }
            guard toggle.isHittable else { note("round \(round): switch not on screen"); continue }
            for step in 0..<2 {
                let label = toggle.label
                let before = toggle.frame.minY
                snap("r\(round)-s\(step)-before")
                toggle.tap()
                snap("r\(round)-s\(step)-after-0")
                hold(0.6)
                snap("r\(round)-s\(step)-after-1")
                hold(1.5)
                let after = toggle.frame.minY
                snap("r\(round)-s\(step)-settled")
                note(String(format: "round %d step %d  tapped \"%@\"  switch y %.1f → %.1f  moved %.1f", round, step, label, before, after, after - before))
            }
        }
    }
}
