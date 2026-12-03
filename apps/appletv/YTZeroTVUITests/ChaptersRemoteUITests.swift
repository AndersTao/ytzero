import XCTest

/// Down on the remote goes to the next chapter and up back again, in a video
/// that has chapters. Needs a running server, a device session for it, and a
/// video on it with chapters (YTZERO_UITEST_CHAPTERED_VIDEO).
@MainActor
final class ChaptersRemoteUITests: XCTestCase {
    func testUpAndDownChangeChapter() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let token = environment["YTZERO_UITEST_TOKEN"],
              let videoID = environment["YTZERO_UITEST_CHAPTERED_VIDEO"] else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER, YTZERO_UITEST_TOKEN and YTZERO_UITEST_CHAPTERED_VIDEO to run against a server.")
        }
        let app = XCUIApplication()
        app.launchEnvironment["YTZERO_UITEST_SERVER"] = server
        app.launchEnvironment["YTZERO_UITEST_TOKEN"] = token
        app.launchArguments += ["-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        app.launch()
        var link = URLComponents()
        link.scheme = "ytzero"
        link.host = "play"
        link.queryItems = [URLQueryItem(name: "v", value: videoID)]
        app.open(try XCTUnwrap(link.url))
        // Long enough for the relay to start and play a little.
        sleep(25)
        XCTAssertFalse(app.staticTexts["Videoen kunne ikke afspilles."].exists, "the video should play")

        let remote = XCUIRemote.shared
        let hint = app.staticTexts["Op og ned skifter kapitel"]
        remote.press(.down)
        XCTAssertTrue(hint.waitForExistence(timeout: 3), "the bar says up and down change chapter")
        let clock = app.staticTexts.matching(NSPredicate(format: "label CONTAINS ' / '")).firstMatch
        let afterDown = seconds(clock.label)
        snapshot("01-next-chapter")
        sleep(4)

        remote.press(.down)
        XCTAssertTrue(clock.waitForExistence(timeout: 3))
        let afterSecond = seconds(clock.label)
        XCTAssertGreaterThan(afterSecond, afterDown, "down again goes on to the chapter after")
        snapshot("02-next-again")

        // Straight after a jump, up goes to the chapter before.
        remote.press(.up)
        XCTAssertTrue(clock.waitForExistence(timeout: 3))
        XCTAssertLessThanOrEqual(seconds(clock.label), afterDown + 3, "up goes back a chapter")
        snapshot("03-back-a-chapter")
    }

    /// "1:23 / 5:52" → 83.
    private func seconds(_ label: String) -> Int {
        let elapsed = label.components(separatedBy: " / ").first ?? ""
        return elapsed.split(separator: ":").reduce(0) { $0 * 60 + (Int($1) ?? 0) }
    }

    private func snapshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
