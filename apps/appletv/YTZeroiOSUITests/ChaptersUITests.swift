import XCTest

/// Plays a video with chapters, opens their list from the button beside the
/// speed, waits there as a reader would, and jumps to one. Needs a running server, a device session for it, and a
/// video on it that has chapters (YTZERO_UITEST_CHAPTERED_VIDEO).
@MainActor
final class ChaptersUITests: XCTestCase {
    func testJumpToAChapter() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let token = environment["YTZERO_UITEST_TOKEN"],
              let videoID = environment["YTZERO_UITEST_CHAPTERED_VIDEO"] else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER, YTZERO_UITEST_TOKEN and YTZERO_UITEST_CHAPTERED_VIDEO to run against a server.")
        }
        let app = XCUIApplication()
        app.launchEnvironment["YTZERO_UITEST_SERVER"] = server
        app.launchEnvironment["YTZERO_UITEST_TOKEN"] = token
        app.launchArguments += ["-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        XCUIDevice.shared.orientation = .portrait
        app.launch()
        app.open(URL(string: "ytzero://play?v=\(videoID)")!)
        let confirm = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Open"]
        if confirm.waitForExistence(timeout: 3) { confirm.tap() }

        // Time to fetch, start the stream and play a little.
        sleep(25)
        XCTAssertFalse(app.staticTexts["Videoen kunne ikke afspilles."].exists, "the video should play")

        let picture: XCUIElement = app
        picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        let chapters = app.buttons["Kapitler"]
        XCTAssertTrue(chapters.waitForExistence(timeout: 5), "a video with chapters has the chapter button")
        snapshot("01-controls-with-chapters")

        chapters.tap()
        let entries = app.buttons.matching(NSPredicate(format: "label MATCHES '^[0-9]+:[0-9]{2}  .+'"))
        XCTAssertTrue(entries.firstMatch.waitForExistence(timeout: 3), "the chapters are listed")
        XCTAssertGreaterThan(entries.count, 2, "every chapter is listed")
        // Longer than the controls stay up on their own: the list stays open.
        sleep(5)
        XCTAssertTrue(entries.firstMatch.exists, "the list stays open while it is read")
        snapshot("02-chapter-list")
        // Listed from the first chapter down; the list opens at the one playing.
        XCTAssertTrue(entries.firstMatch.label.hasPrefix("0:00"), "the first chapter comes first: \(entries.firstMatch.label)")
        let visible = entries.allElementsBoundByIndex.filter(\.isHittable)
        let chosen = try XCTUnwrap(visible.last, "a chapter can be tapped")
        let label = chosen.label
        let start = label.prefix { $0 != " " }.split(separator: ":").reduce(0) { $0 * 60 + (Int($1) ?? 0) }
        let title = label.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true).dropFirst().joined(separator: " ")
        chosen.tap()
        XCTAssertTrue(entries.firstMatch.waitForNonExistence(timeout: 3), "the list closes")
        // The controls stay a moment after the jump.

        // The chapter's name stands under the video's title, and the time
        // is where it starts.
        XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 3), "the chapter playing is named: \(title)")
        let clock = app.staticTexts.matching(NSPredicate(format: "label MATCHES '^[0-9]+:[0-9]{2}$'")).firstMatch
        // They may be on their way out by now: a tap brings them back, or
        // sends them off if they were still there, so try a few times.
        for _ in 0..<4 where !clock.waitForExistence(timeout: 1) {
            picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        }
        XCTAssertTrue(clock.exists, "the controls show the time")
        let shown = clock.label.split(separator: ":").reduce(0) { $0 * 60 + (Int($1) ?? 0) }
        XCTAssertTrue((start...(start + 12)).contains(shown), "jumped to the chapter at \(start) s (shows \(shown) s)")
        sleep(1)
        snapshot("03-after-jump")
    }

    private func snapshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
