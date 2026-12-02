import XCTest

/// A command servant for filming the Home Screen shortcut promo
/// (Marketing/shortcut-demo): long-press the app icon, tap a shortcut, use the
/// widget. `simctl io recordVideo` films while this test performs the touches.
///
/// It polls `tmp/shortcut-demo/cmd` in its runner container. The file holds
/// one command per line; they run in order with no pause between them, and
/// the test answers by writing `done`. `mark:<name>` lines append
/// "<epoch> <name>" to `marks.txt` so the edit can find each moment.
///
/// Commands:
///   `launch` / `activate` / `home`            the app, or the Home Screen
///   `sb-press:<label>[,<seconds>]`            long-press a Home Screen icon
///   `sb-tap:<label>` / `sb-dump`              tap / list SpringBoard elements
///   `tap:<label>` / `tapc:<label>`            tap an element (tapc = label contains)
///   `at:<x>,<y>`                              tap a point, 0–1 of the screen
///   `drag:<x1>,<y1>,<x2>,<y2>`                slow drag between two points
///   `type:<text>` / `back`                    type into the focused field / the nav bar's back button
///   `swipe:up|down|left|right` / `dump`       swipe the app / list its elements
///   `wait:<seconds>` / `mark:<name>` / `end`
/// Skipped unless SHORTCUT_DEMO=1. Run with `-parallel-testing-enabled NO`.
final class ShortcutDemoUITests: XCTestCase {
    private let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("shortcut-demo", isDirectory: true)
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() {
        continueAfterFailure = true
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    func testServeCommands() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SHORTCUT_DEMO"] == "1")
        let cmdFile = dir.appendingPathComponent("cmd").path
        let doneFile = dir.appendingPathComponent("done").path
        FileManager.default.createFile(atPath: dir.appendingPathComponent("ready").path, contents: Data())
        let started = Date()
        while Date().timeIntervalSince(started) < 2400 {   // 40 minutes of service
            guard let text = try? String(contentsOfFile: cmdFile, encoding: .utf8), !text.isEmpty else { usleep(200_000); continue }
            try? FileManager.default.removeItem(atPath: cmdFile)
            try? FileManager.default.removeItem(atPath: doneFile)
            var ended = false
            for line in text.split(separator: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) where !line.isEmpty {
                if line == "end" { ended = true; break }
                run(line)
            }
            FileManager.default.createFile(atPath: doneFile, contents: Data())
            if ended { break }
        }
    }

    private func run(_ line: String) {
        let verb: String, arg: String
        if let colon = line.firstIndex(of: ":") {
            verb = String(line[..<colon]); arg = String(line[line.index(after: colon)...])
        } else { verb = line; arg = "" }
        switch verb {
        case "launch": app.launch()
        case "activate": app.activate()
        case "home": XCUIDevice.shared.press(.home)
        case "wait": Thread.sleep(forTimeInterval: Double(arg) ?? 1)
        case "mark": mark(arg)
        case "sb-press":
            let parts = arg.split(separator: ",")
            let icon = springboard.icons[String(parts.first ?? "")]
            guard icon.waitForExistence(timeout: 5) else { note("no icon \(arg)"); return }
            icon.press(forDuration: parts.count > 1 ? Double(parts[1]) ?? 1.3 : 1.3)
        case "sb-tap":
            let match = springboard.descendants(matching: .any).matching(NSPredicate(format: "label == %@", arg))
            let element = match.allElementsBoundByIndex.first { $0.isHittable } ?? match.firstMatch
            guard element.waitForExistence(timeout: 4) else { note("no springboard element \(arg)"); return }
            element.tap()
        case "sb-dump": dump(springboard, name: "sb")
        case "dump": dump(app, name: "app")
        case "tap", "tapc":
            let predicate = verb == "tap"
                ? NSPredicate(format: "label == %@ OR identifier == %@", arg, arg)
                : NSPredicate(format: "label CONTAINS[c] %@", arg)
            let match = app.descendants(matching: .any).matching(predicate)
            guard match.firstMatch.waitForExistence(timeout: 5) else { note("no element \(arg)"); return }
            let element = match.allElementsBoundByIndex.first { $0.isHittable } ?? match.firstMatch
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        case "at":
            let p = arg.split(separator: ",").compactMap { Double($0) }
            guard p.count == 2 else { return }
            app.coordinate(withNormalizedOffset: CGVector(dx: p[0], dy: p[1])).tap()
        case "drag":
            let p = arg.split(separator: ",").compactMap { Double($0) }
            guard p.count == 4 else { return }
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: p[0], dy: p[1]))
            let to = app.coordinate(withNormalizedOffset: CGVector(dx: p[2], dy: p[3]))
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.1)
        case "type": app.typeText(arg)
        case "back": app.navigationBars.buttons.element(boundBy: 0).tap()
        case "swipe":
            switch arg {
            case "up": app.swipeUp()
            case "down": app.swipeDown()
            case "left": app.swipeLeft()
            default: app.swipeRight()
            }
        default: note("unknown command \(line)")
        }
    }

    private func mark(_ name: String) {
        append(String(format: "%.3f %@\n", Date().timeIntervalSince1970, name), to: "marks.txt")
    }

    private func note(_ text: String) { append(text + "\n", to: "notes.txt") }

    private func append(_ text: String, to file: String) {
        let url = dir.appendingPathComponent(file)
        let old = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        try? (old + text).write(to: url, atomically: true, encoding: .utf8)
    }

    /// One snapshot of the whole tree. Walking element queries one by one
    /// throws when the screen changes under them, and that ends the test.
    private func dump(_ target: XCUIApplication, name: String) {
        try? target.debugDescription.write(to: dir.appendingPathComponent("dump-\(name).txt"), atomically: true, encoding: .utf8)
    }
}
