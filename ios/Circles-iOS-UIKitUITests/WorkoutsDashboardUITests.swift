import XCTest

/// The Workouts home's stats bar and report (2026-12-18), screenshotted to
/// WORKOUTS_OUT for a look. Skipped unless WORKOUTS_UI=1.
final class WorkoutsDashboardUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var outDir = "/tmp/workouts-ui"
    private var shot = 0

    private func hold(_ s: Double) { Thread.sleep(forTimeInterval: s) }
    /// A link that landed in Safari asks to open in FavCircles: say Open
    private func openFromSafari() {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        if safari.buttons["Open"].waitForExistence(timeout: 4) { safari.buttons["Open"].tap() }
    }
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
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/\(env["PIN_TIP_ID"] ?? "quotes")")!)
        hold(2)
        openFromSafari()
        hold(2)
        snap("pin-tip")
        hold(2)
        snap("pin-tip-2")
    }

    /// Every widget, opened once on a brand-new account (Wes, 2026-12-18: "No
    /// page should ever be empty. Especially for a new user"). WIDGET_IDS is a
    /// comma list; each page is screenshotted after it settles.
    func testEveryWidgetPage() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        let ids = (env["WIDGET_IDS"] ?? "").split(separator: ",").map(String.init)
        app.launch()
        hold(6)
        for _ in 0..<10 {
            for label in ["Allow While Using App", "Allow", "Don’t Allow", "Not Now", "OK"] where springboard.buttons[label].exists { springboard.buttons[label].tap(); hold(1) }
            guard tapFirst(["Not now", "Not Now", "Skip", "Skip for now", "Maybe later", "Got it", "Continue", "Done"], wait: 2) else { break }
            hold(1.5)
        }
        snap("start")
        for id in ids {
            XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/\(id)")!)
            hold(2)
            openFromSafari()
            hold(5)
            _ = tapFirst(["Skip"], wait: 1)
            for label in ["Allow While Using App", "Allow", "Don’t Allow", "Not Now", "OK"] where springboard.buttons[label].exists { springboard.buttons[label].tap(); hold(1) }
            hold(1)
            snap("w-\(id)")
            // Back to the widget list (a sheet first, if one opened)
            if app.buttons["Close"].exists { app.buttons["Close"].tap(); hold(1) }
            if app.navigationBars.buttons.element(boundBy: 0).exists { app.navigationBars.buttons.element(boundBy: 0).tap(); hold(1.5) }
        }
    }

    /// Wake Up: From Apple Music opens the picker (2026-12-18).
    func testWakeUpAppleMusicPicker() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/wakeup")!)
        hold(2)
        openFromSafari()
        hold(3)
        _ = tapFirst(["Skip"], wait: 2)
        hold(1)
        for _ in 0..<4 where !app.buttons["From Apple Music"].isHittable { app.swipeUp(); hold(1) }
        snap("wakeup")
        if app.buttons["From Apple Music"].exists { app.buttons["From Apple Music"].tap() }
        hold(2)
        for label in ["Allow", "OK"] where springboard.buttons[label].firstMatch.exists { springboard.buttons[label].firstMatch.tap(); hold(1) }
        hold(2)
        snap("picker-mine")
        _ = tapFirst(["Apple Music"], wait: 2)
        hold(2)
        for label in ["Allow", "OK"] where springboard.buttons[label].firstMatch.exists { springboard.buttons[label].firstMatch.tap(); hold(1) }
        hold(3)
        snap("picker-catalog")
    }

    /// Wake Up + Apple Music, end to end with a sample library (the simulator
    /// has none): pick music, it becomes a station, set an alarm to it, look
    /// at every sheet, then ring one in a minute (2026-12-18).
    func testWakeUpAppleMusicFlow() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launchEnvironment["FAV_SAMPLE_MUSIC"] = "1"
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/wakeup")!)
        hold(2)
        openFromSafari()
        hold(3)
        _ = tapFirst(["Skip"], wait: 2)
        snap("1-wakeup-top")
        for _ in 0..<4 where !app.buttons["From Apple Music"].isHittable { app.swipeUp(); hold(1) }
        snap("2-stations")
        app.buttons["From Apple Music"].tap()
        hold(3)
        snap("3-picker-mine")
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("sun")
        hold(1.5)
        snap("4-picker-search")
        app.searchFields.firstMatch.buttons["Clear text"].firstMatch.tap()
        hold(1)
        _ = tapFirst(["Morning Mix"], wait: 3)
        hold(3)
        snap("5-station-added")
        _ = tapFirst(["Morning Mix"], wait: 3)
        hold(2)
        snap("6-station-sheet")
        _ = tapFirst(["Choose something else"], wait: 3)
        hold(2)
        snap("7-picker-again")
        _ = tapFirst(["Abbey Road"], wait: 3)
        hold(2)
        snap("8-station-changed")
        _ = tapFirst(["Save"], wait: 3)
        hold(2)
        app.swipeDown(); app.swipeDown()
        hold(1)
        _ = tapFirst(["Add an alarm"], wait: 3)
        hold(2)
        snap("9-alarm-sheet")
        let picker = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Station'")).firstMatch
        if picker.exists { picker.tap(); hold(1); snap("10-station-menu"); _ = tapFirst(["Abbey Road"], wait: 2) }
        hold(1)
        snap("11-alarm-sheet-set")
        _ = tapFirst(["Save"], wait: 3)
        hold(2)
        snap("12-alarm-saved")
        for _ in 0..<4 where !app.buttons["Try it: ring in a minute"].isHittable { app.swipeUp(); hold(1) }
        _ = tapFirst(["Try it: ring in a minute"], wait: 3)
        hold(2)
        for label in ["Allow", "OK"] where springboard.buttons[label].firstMatch.exists { springboard.buttons[label].firstMatch.tap(); hold(1) }
        snap("13-try-it")
        XCUIDevice.shared.press(.home)
        hold(70)
        snap("14-ringing")
    }

    /// Wake Up: a test alarm rings a minute later, and Stop is tapped (2026-12-18).
    func testWakeUpRingAndStop() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launchEnvironment["FAV_SAMPLE_MUSIC"] = "1"
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/wakeup")!)
        hold(2)
        openFromSafari()
        hold(3)
        _ = tapFirst(["Skip"], wait: 2)
        for _ in 0..<5 where !app.buttons["Try it: ring in a minute"].isHittable { app.swipeUp(); hold(1) }
        app.buttons["Try it: ring in a minute"].tap()
        hold(3)
        snap("a-permission")
        for label in ["Allow", "OK"] where springboard.buttons[label].firstMatch.exists { springboard.buttons[label].firstMatch.tap(); hold(1) }
        hold(2)
        snap("b-set")
        XCUIDevice.shared.press(.home)
        // Wait for it to ring (up to two minutes)
        let stop = springboard.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Stop' OR label CONTAINS[c] 'Play'")).firstMatch
        _ = stop.waitForExistence(timeout: 130)
        hold(1)
        snap("c-ringing")
        if stop.exists { stop.tap() }
        hold(6)
        snap("d-after-stop")
    }

    /// Wes's steps (2026-12-18): Add an alarm → Add a station → Cancel must
    /// come back to the alarm being set up, not the start.
    func testWakeUpAddStationFromAlarm() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["WORKOUTS_UI"] == "1")
        if let dir = env["WORKOUTS_OUT"] { outDir = dir }
        try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
        app.launchEnvironment["FAV_SAMPLE_MUSIC"] = "1"
        app.launch()
        hold(4)
        for _ in 0..<6 {
            guard tapFirst(["Not now", "Not Now", "Skip", "Maybe later", "Got it"], wait: 2) else { break }
        }
        XCUIDevice.shared.system.open(URL(string: "https://api.favcircles.com/app/widget/wakeup")!)
        hold(2)
        openFromSafari()
        hold(3)
        _ = tapFirst(["Skip"], wait: 2)
        XCTAssertTrue(tapFirst(["Add an alarm"], wait: 4))
        hold(2)
        // Choose a time: nudge the hour wheel
        let wheel = app.pickerWheels.firstMatch
        if wheel.exists { wheel.adjust(toPickerWheelValue: "5") }
        hold(1)
        snap("1-alarm-time-set")
        let addLink = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Pandora or Spotify'")).firstMatch
        XCTAssertTrue(addLink.waitForExistence(timeout: 3))
        addLink.tap()
        hold(2)
        snap("2-link-sheet-on-top")
        let cancel = app.navigationBars["Add station"].buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 3))
        cancel.tap()
        hold(2)
        snap("3-back-to-alarm")
        XCTAssertTrue(app.staticTexts["Add alarm"].exists || app.navigationBars["Add alarm"].exists, "the alarm sheet is still there")
        // The sheet's own button (the page under it has one too)
        let matches = app.buttons.matching(NSPredicate(format: "label CONTAINS 'From Apple Music'"))
        let fromMusic = (0..<matches.count).map { matches.element(boundBy: $0) }.first { $0.isHittable }
        XCTAssertNotNil(fromMusic)
        fromMusic?.tap()
        hold(3)
        XCTAssertTrue(tapFirst(["Sunday Slow"], wait: 4))
        hold(2)
        snap("4-alarm-with-new-station")
        XCTAssertTrue(tapFirst(["Save"], wait: 3))
        hold(2)
        snap("5-saved")
    }
}
