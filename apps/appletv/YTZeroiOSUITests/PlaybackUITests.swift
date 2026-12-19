import XCTest

/// Opens the first video on the Continue watching shelf in the system player,
/// lets it play and closes it again, keeping a screenshot of each step. Needs
/// a running server and a device session for it, as the Apple TV app's
/// RemoteFlowUITests do.
@MainActor
final class PlaybackUITests: XCTestCase {
    func testPlayFromContinueWatching() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let token = environment["YTZERO_UITEST_TOKEN"] else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER and YTZERO_UITEST_TOKEN to run against a server.")
        }
        let app = XCUIApplication()
        app.launchEnvironment["YTZERO_UITEST_SERVER"] = server
        app.launchEnvironment["YTZERO_UITEST_TOKEN"] = token
        app.launchArguments += ["-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        XCUIDevice.shared.orientation = .portrait
        app.launch()

        XCTAssertTrue(app.staticTexts["Fortsæt med at se"].waitForExistence(timeout: 15), "the shelf should load")
        snapshot("01-home")
        // The shelf is the scroll view inside the page's own.
        let shelf = app.scrollViews.element(boundBy: 1)
        XCTAssertTrue(shelf.buttons.firstMatch.waitForExistence(timeout: 5), "the shelf should have a video")
        let watchedBefore = shelf.buttons.firstMatch.value as? String ?? ""
        shelf.buttons.firstMatch.tap()

        sleep(1)
        snapshot("02-preparing")
        // Time to fetch, start the stream and play a little. The start shows a
        // spinner and then the picture: play and pause never come up on their own.
        let playPause = app.buttons.matching(NSPredicate(format: "label IN {'Afspil', 'Play', 'Pause', 'Sæt på pause'}")).firstMatch
        for _ in 0..<28 {
            XCTAssertFalse(playPause.exists && playPause.isHittable, "play/pause should not show while the video starts")
            usleep(500_000)
        }
        sleep(1)
        snapshot("02-playing")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label IN {'Luk', 'Close'}")).firstMatch.isHittable,
                       "the player's controls should hide on their own once it plays")
        XCTAssertFalse(app.staticTexts["Videoen kunne ikke afspilles."].exists, "the video should play")

        let picture: XCUIElement = app  // not windows.firstMatch: on iPad that is a 0×0 window once the player is up
        let isPhone = UIDevice.current.userInterfaceIdiom == .phone
        if isPhone {
            // Standing up, a double tap on the side does nothing on an iPhone.
            let start = shownPosition(app, picture)
            picture.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).doubleTap()
            sleep(4)
            let moved = shownPosition(app, picture) - start
            XCTAssertTrue((0...10).contains(moved), "no side skip while upright (moved \(moved) s)")
            // Sideways, it skips 15 s on the side tapped, with the controls away.
            XCUIDevice.shared.orientation = .landscapeLeft
            sleep(2)
        }
        let before = shownPosition(app, picture)
        picture.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).doubleTap()
        snapshot("02-skip-forward")
        let forward = shownPosition(app, picture) - before
        XCTAssertTrue((13...26).contains(forward), "a double tap on the right skips 15 s forward (moved \(forward) s)")
        let middle = shownPosition(app, picture)
        picture.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)).doubleTap()
        let back = shownPosition(app, picture) - middle
        XCTAssertTrue((-17 ... -5).contains(back), "a double tap on the left skips 15 s back (moved \(back) s)")
        if isPhone {
            XCUIDevice.shared.orientation = .portrait
            sleep(1)
        }

        app.tap()
        XCTAssertTrue(app.buttons["30 sekunder frem"].waitForExistence(timeout: 3), "the forward button skips 30 s")
        XCTAssertTrue(app.buttons["15 sekunder tilbage"].exists, "the back button skips 15 s")
        let close = app.buttons.matching(NSPredicate(format: "label IN {'Luk', 'Close', 'Færdig', 'Done'}")).firstMatch
        _ = close.waitForExistence(timeout: 3)
        snapshot("03-controls")
        if close.exists { close.tap() } else { app.swipeDown(velocity: .fast) }
        XCTAssertTrue(app.staticTexts["Fortsæt med at se"].waitForExistence(timeout: 10), "closing should return to the shelves")
        snapshot("04-back-home")
        // How far it got shows straight away, without refreshing.
        let moved = NSPredicate { _, _ in (shelf.buttons.firstMatch.value as? String ?? "") != watchedBefore }
        let progressShown = XCTNSPredicateExpectation(predicate: moved, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [progressShown], timeout: 5), .completed,
                       "the card should show the new position (was \(watchedBefore))")
        snapshot("05-progress")
    }

    /// Pinching the playing picture in sends it to picture in picture: the
    /// player's screen goes and the shelves are back, while it plays on.
    func testPinchInStartsPictureInPicture() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let token = environment["YTZERO_UITEST_TOKEN"] else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER and YTZERO_UITEST_TOKEN to run against a server.")
        }
        let app = XCUIApplication()
        app.launchEnvironment["YTZERO_UITEST_SERVER"] = server
        app.launchEnvironment["YTZERO_UITEST_TOKEN"] = token
        app.launchArguments += ["-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        app.launch()

        let shelfTitle = app.staticTexts["Fortsæt med at se"]
        XCTAssertTrue(shelfTitle.waitForExistence(timeout: 15), "the shelf should load")
        let shelf = app.scrollViews.element(boundBy: 1)
        XCTAssertTrue(shelf.buttons.firstMatch.waitForExistence(timeout: 5), "the shelf should have a video")
        shelf.buttons.firstMatch.tap()

        // Time to fetch, start the stream and play a little.
        sleep(15)
        XCTAssertFalse(app.staticTexts["Videoen kunne ikke afspilles."].exists, "the video should play")
        XCTAssertFalse(shelfTitle.isHittable, "the player should cover the shelves")
        snapshot("06-before-pinch")

        app.pinch(withScale: 0.4, velocity: -1)

        let back = NSPredicate { _, _ in shelfTitle.isHittable }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: back, object: nil)], timeout: 10), .completed,
                       "pinching in should take the player's screen away into picture in picture")
        sleep(2)
        snapshot("07-picture-in-picture")
    }

    /// With a video in picture in picture, a tap on another plays that one
    /// instead, also after a visit to another list, and a tap on the same one brings it back to full screen.
    /// Needs two videos on the Continue watching shelf.
    func testAnotherVideoTakesOverFromPictureInPicture() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let token = environment["YTZERO_UITEST_TOKEN"] else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER and YTZERO_UITEST_TOKEN to run against a server.")
        }
        let app = XCUIApplication()
        app.launchEnvironment["YTZERO_UITEST_SERVER"] = server
        app.launchEnvironment["YTZERO_UITEST_TOKEN"] = token
        app.launchArguments += ["-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        app.launch()

        XCTAssertTrue(app.staticTexts["Fortsæt med at se"].waitForExistence(timeout: 15), "the shelf should load")
        let cards = app.scrollViews.element(boundBy: 1).buttons
        XCTAssertTrue(cards.element(boundBy: 1).waitForExistence(timeout: 5), "the shelf should have two videos")
        // Labelled "title, channel". The shelf is sorted by what was played
        // last, so each is found by its name from here on.
        let first = cards.element(boundBy: 0).label
        let second = cards.element(boundBy: 1).label
        XCTAssertNotEqual(first, second)

        cards[first].firstMatch.tap()
        sleep(12)
        try sendToPictureInPicture(app, playing: first)
        snapshot("08-first-in-picture-in-picture")

        // Off to another list and back: it plays on, and still gives way.
        for place in ["Downloads", "Main"] {
            app.buttons["menu-button"].tap()
            XCTAssertTrue(app.buttons[place].waitForExistence(timeout: 5), "the menu should have \(place)")
            app.buttons[place].tap()
            sleep(2)
            snapshot("08-at-\(place)")
        }
        XCTAssertTrue(cards[second].waitForExistence(timeout: 10), "the shelf should be back")
        cards[second].firstMatch.tap()
        sleep(12)
        snapshot("09-second-playing")
        try sendToPictureInPicture(app, playing: second)
        snapshot("10-second-in-picture-in-picture")

        // The same one again: back to full screen, where it had got to.
        cards[second].firstMatch.tap()
        sleep(4)
        let close = showControls(app)
        XCTAssertTrue(isShown(second, in: app), "the same video should be back on the full screen")
        snapshot("11-second-back")
        close.tap()
        XCTAssertTrue(app.staticTexts["Fortsæt med at se"].waitForExistence(timeout: 10), "closing should return to the shelves")
    }

    /// Brings the controls up, checks which video they name, and presses
    /// picture in picture.
    private func sendToPictureInPicture(_ app: XCUIApplication, playing label: String) throws {
        XCTAssertFalse(app.staticTexts["Videoen kunne ikke afspilles."].exists, "the video should play")
        _ = showControls(app)
        XCTAssertTrue(isShown(label, in: app), "the player should name \(label)")
        let button = app.buttons["Billede i billede"]
        guard button.exists else { throw XCTSkip("No picture in picture on this device.") }
        button.tap()
        let shelfTitle = app.staticTexts["Fortsæt med at se"]
        let back = NSPredicate { _, _ in shelfTitle.isHittable }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: back, object: nil)], timeout: 10), .completed,
                       "picture in picture should take the player's screen away")
        sleep(2)
    }

    /// The player's close button, with the controls up.
    private func showControls(_ app: XCUIApplication) -> XCUIElement {
        let close = app.buttons["Luk"]
        if !close.exists {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        }
        XCTAssertTrue(close.waitForExistence(timeout: 5), "a tap should bring up the player's controls")
        return close
    }

    /// Whether the player's controls name the video of this card.
    private func isShown(_ label: String, in app: XCUIApplication) -> Bool {
        app.staticTexts.allElementsBoundByIndex.contains { !$0.label.isEmpty && label.hasPrefix($0.label + ", ") && $0.isHittable }
    }

    /// The elapsed time the controls show, in seconds. Brings them up with a
    /// tap in the middle and sends them away again.
    private func shownPosition(_ app: XCUIApplication, _ picture: XCUIElement) -> Int {
        picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        let clock = app.staticTexts.matching(NSPredicate(format: "label MATCHES '^[0-9]+:[0-9]{2}(:[0-9]{2})?$'")).firstMatch
        XCTAssertTrue(clock.waitForExistence(timeout: 3), "the controls should show the time")
        let seconds = clock.label.split(separator: ":").reduce(0) { $0 * 60 + (Int($1) ?? 0) }
        picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        _ = clock.waitForNonExistence(timeout: 3)
        return seconds
    }

    private func snapshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
