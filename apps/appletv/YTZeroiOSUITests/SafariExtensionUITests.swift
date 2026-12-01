import XCTest

/// The Safari extension's popup on a YouTube video: "Save for later" goes
/// through the extension's native handler with the app's session, and the
/// server lists the video. Turns the extension on in Settings first. Needs
/// the app signed in to a server (ExtensionsUITests does that) and the same
/// server in YTZERO_UITEST_SERVER.
@MainActor
final class SafariExtensionUITests: XCTestCase {
    private let videoID = "jNQXAC9IVRw"

    func testPopupSavesForLater() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let base = URL(string: server) else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER to the server the app is signed in to.")
        }
        continueAfterFailure = false
        try await removeFromSavedForLater(videoID, base: base)
        enableExtension()

        let safari = try await openPopup()

        let save = safari.buttons["Save for later"]
        if !save.waitForExistence(timeout: 10) {
            // The first time, Safari asks to let the extension see the page.
            let allow = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Allow'")).firstMatch
            if allow.exists { allow.tap() }
        }
        XCTAssertTrue(save.waitForExistence(timeout: 10), "the popup:\n\(safari.debugDescription)")
        // A tap on the element itself does not reach the popup's page.
        save.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let done = safari.staticTexts.matching(NSPredicate(format: "label IN {'Saved for later.', 'Already saved. It is first in the row again.'}")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 30), "saved:\n\(safari.debugDescription)")
        let shot = XCTAttachment(screenshot: safari.screenshot())
        shot.name = "safari-popup-saved"
        shot.lifetime = .keepAlways
        add(shot)
        let saved = try await savedForLaterPlaylist(base: base)
        XCTAssertTrue(saved.contains(videoID), "in the server's Saved for later playlist: \(saved)")
    }

    /// Safari on the video, with the extension's popup open.
    private func openPopup() async throws -> XCUIApplication {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.launch()
        safari.open(URL(string: "https://www.youtube.com/watch?v=\(videoID)")!)
        try await Task.sleep(for: .seconds(6))
        let menu = safari.buttons.matching(NSPredicate(format: "identifier IN {'PageFormatMenuButton', 'MoreMenuButton'}")).firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout: 5), "the page menu:\n\(safari.debugDescription)")
        menu.tap()
        try await Task.sleep(for: .seconds(1))
        var entry = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH 'YT Zero'")).allElementsBoundByIndex.first(where: \.isHittable)
        if entry == nil {
            // Behind "Extensions" in the menu.
            if let extensions = safari.buttons.matching(NSPredicate(format: "label IN {'Extensions', 'Manage Extensions'}")).allElementsBoundByIndex.first(where: \.isHittable) {
                extensions.tap()
                try await Task.sleep(for: .seconds(1))
                entry = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH 'YT Zero'")).allElementsBoundByIndex.first(where: \.isHittable)
            }
        }
        guard let entry else {
            XCTFail("YT Zero in the page menu:\n\(safari.debugDescription)")
            throw CocoaError(.featureUnsupported)
        }
        entry.tap()

        return safari
    }

    func testPopupOpensTheVideoInTheApp() async throws {
        guard ProcessInfo.processInfo.environment["YTZERO_UITEST_SERVER"] != nil else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER to the server the app is signed in to.")
        }
        continueAfterFailure = false
        enableExtension()
        let safari = try await openPopup()
        let open = safari.buttons["Open in YT Zero"]
        XCTAssertTrue(open.waitForExistence(timeout: 10), "the popup:\n\(safari.debugDescription)")
        // The popup slides up; a tap while it moves misses.
        try await Task.sleep(for: .seconds(2))
        open.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        // Safari asks before it hands the page to another app.
        let confirm = safari.buttons.matching(NSPredicate(format: "label == 'Open'")).firstMatch
        let springboardConfirm = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(NSPredicate(format: "label == 'Open'")).firstMatch
        if confirm.waitForExistence(timeout: 10) {
            confirm.tap()
        } else if springboardConfirm.exists {
            springboardConfirm.tap()
        } else {
            XCTFail("Safari's question:\n\(safari.debugDescription)")
        }
        let app = XCUIApplication()
        let close = app.buttons.matching(NSPredicate(format: "label IN {'Luk', 'Close'}")).firstMatch
        XCTAssertTrue(close.waitForExistence(timeout: 30), "the player in the app:\n\(app.debugDescription)")
        try await Task.sleep(for: .seconds(10))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "app-from-popup"
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// The buttons the extension puts on a YouTube watch page: Subscribe
    /// follows the channel on the server, and "Add to playlist" puts the video
    /// in one of the profile's playlists. On the iPad's desktop page they take
    /// the place of YouTube's subscribe button; on the iPhone's mobile page
    /// they get a row of their own.
    func testWatchPageButtonsFollowAndAddToPlaylist() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["YTZERO_UITEST_SERVER"], let base = URL(string: server) else {
            throw XCTSkip("Set YTZERO_UITEST_SERVER to the server the app is signed in to.")
        }
        // On the iPad simulator the extension's toolbar entry is out of the
        // test's reach once it is on, so it cannot give it access to YouTube.
        guard UIDevice.current.userInterfaceIdiom == .phone else {
            throw XCTSkip("Run on an iPhone simulator: the test cannot let the extension see YouTube on the iPad.")
        }
        continueAfterFailure = false
        let channel = "UC4QobU6STFB0P71PMvOGN5A"
        try await serverRequest(base, "api/channels/\(channel)/follow", method: "PUT", body: ["followed": false])
        let playlist = try await uiTestPlaylist(base)
        try await serverRequest(base, "api/playlists/\(playlist)/videos/\(videoID)", method: "DELETE")

        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.launch()
        safari.open(URL(string: "https://www.youtube.com/watch?v=\(videoID)")!)
        try await allowOnYouTube(safari)
        // aria-pressed makes our Subscribe a switch to accessibility.
        let element = { (label: String) in safari.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch }
        let subscribe = element("Subscribe")
        if !subscribe.waitForExistence(timeout: 30) {
            // The first time, Safari asks to let the extension see YouTube.
            let allow = safari.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Allow'")).firstMatch
            if allow.exists { allow.tap() }
        }
        if !subscribe.waitForExistence(timeout: 30) {
            attach(safari, "no-subscribe")
            XCTFail("our Subscribe on the page:\n\(safari.debugDescription)")
            return
        }
        attach(safari, "watch-page-buttons")
        try await Task.sleep(for: .seconds(2))
        subscribe.tap()
        try await Task.sleep(for: .milliseconds(1500))
        attach(safari, "after-subscribe-tap")
        XCTAssertTrue(element("Subscribed").waitForExistence(timeout: 60), "Subscribed:\n\(safari.debugDescription)")
        let followed = try await serverJSON(base, "api/channels/\(channel)")
        XCTAssertEqual((followed["channel"] as? [String: Any])?["followed"] as? Int, 1, "followed on the server")
        attach(safari, "watch-page-subscribed")

        element("Add to playlist").tap()
        let entry = safari.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'UI test'")).firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the playlist in the menu:\n\(safari.debugDescription)")
        attach(safari, "watch-page-playlist-menu")
        entry.tap()
        var added = false
        for _ in 0..<30 where !added {
            try await Task.sleep(for: .seconds(2))
            let lists = try await serverJSON(base, "api/playlists?video_id=\(videoID)")
            added = (lists["playlists"] as? [[String: Any]])?.contains { $0["id"] as? Int == playlist && $0["has_video"] as? Int == 1 } == true
        }
        XCTAssertTrue(added, "the video in the playlist on the server")
        attach(safari, "watch-page-added")
    }

    /// Lets the extension see YouTube: YT Zero in the page menu, then
    /// Safari's "Always Allow". Also turns YouTube's cookie question down.
    private func allowOnYouTube(_ safari: XCUIApplication) async throws {
        try await Task.sleep(for: .seconds(5))
        rejectCookies(safari)
        let menu = safari.buttons.matching(NSPredicate(format: "identifier IN {'PageFormatMenuButton', 'MoreMenuButton'}")).firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout: 10), "the page menu:\n\(safari.debugDescription)")
        let hittable = { (label: String) in safari.buttons.matching(NSPredicate(format: "label == %@", label)).allElementsBoundByIndex.first(where: \.isHittable) }
        // YT Zero sits in the toolbar (iPad) or in the page menu (iPhone).
        func extensionEntry() async throws -> XCUIElement? {
            if let entry = hittable("YT Zero") { return entry }
            menu.tap()
            try await Task.sleep(for: .seconds(2))
            return hittable("YT Zero")
        }
        var found = try await extensionEntry()
        // On the iPad, Manage Extensions is in the toolbar, behind the open menu.
        if found == nil, hittable("Manage Extensions") == nil {
            menu.tap()
            try await Task.sleep(for: .seconds(1))
        }
        if found == nil, let manage = hittable("Manage Extensions") {
            // The extension is off: turn it on.
            manage.tap()
            let toggle = safari.switches.matching(NSPredicate(format: "label BEGINSWITH 'YT Zero'")).firstMatch
            XCTAssertTrue(toggle.waitForExistence(timeout: 10), "YT Zero among the extensions:\n\(safari.debugDescription)")
            if "\(toggle.value ?? "")" == "0" {
                // The switch's own knob, at its right end.
                toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
                try await Task.sleep(for: .seconds(1))
            }
            attach(safari, "safari-extensions")
            if let done = hittable("Done") { done.tap() } else { safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)).tap() }
            try await Task.sleep(for: .seconds(2))
            found = try await extensionEntry()
        }
        guard let entry = found else {
            XCTFail("YT Zero in the page menu:\n\(safari.debugDescription)")
            return
        }
        entry.tap()
        try await Task.sleep(for: .seconds(2))
        attach(safari, "safari-permission")
        // Safari's question ("Allow for One Day", "Always Allow…", "Cancel")
        // is not always in the accessibility tree: then tap its first button
        // where it sits on an iPhone.
        if let allow = hittable("Allow for One Day") {
            allow.tap()
        } else if UIDevice.current.userInterfaceIdiom == .phone {
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.563)).tap()
        }
        try await Task.sleep(for: .seconds(4))
        attach(safari, "safari-permission-done")
        // The popup opens after the question: swipe it away, then load the
        // page again so the extension's script runs on it.
        safari.swipeDown(velocity: .fast)
        try await Task.sleep(for: .seconds(1))
        let reload = safari.buttons["ReloadButton"]
        if reload.waitForExistence(timeout: 5) { reload.tap() }
        try await Task.sleep(for: .seconds(8))
        attach(safari, "after-reload")
        rejectCookies(safari)
    }

    /// YouTube's cookie question covers the page in a fresh simulator: scroll
    /// it to "Reject all" and take that.
    private func rejectCookies(_ safari: XCUIApplication) {
        let question = safari.webViews.staticTexts["Before you continue to YouTube"]
        guard question.waitForExistence(timeout: 3) else { return }
        let reject = safari.webViews.buttons.matching(NSPredicate(format: "label == 'Reject all' OR label BEGINSWITH 'Reject the use of cookies'")).firstMatch
        var tries = 0
        while !(reject.exists && reject.isHittable) && tries < 8 {
            question.swipeUp()
            tries += 1
        }
        if reject.exists { reject.tap() }
    }


    private func attach(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// The id of a playlist named "UI test", made if there is none.
    private func uiTestPlaylist(_ base: URL) async throws -> Int {
        let lists = try await serverJSON(base, "api/playlists")
        if let found = (lists["playlists"] as? [[String: Any]])?.first(where: { $0["name"] as? String == "UI test" })?["id"] as? Int { return found }
        let made = try await serverJSON(base, "api/playlists", method: "POST", body: ["name": "UI test"])
        return try XCTUnwrap((made["playlist"] as? [String: Any])?["id"] as? Int)
    }

    @discardableResult
    private func serverRequest(_ base: URL, _ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> Data {
        var request = URLRequest(url: URL(string: path, relativeTo: base)!)
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return try await URLSession.shared.data(for: request).0
    }

    private func serverJSON(_ base: URL, _ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> [String: Any] {
        let data = try await serverRequest(base, path, method: method, body: body)
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    /// Settings → Apps → Safari → Extensions → YT Zero → Allow Extension.
    private func enableExtension() {
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        settings.launch()
        // Apps → Safari → Extensions.
        for label in ["Apps", "Safari", "Extensions"] {
            let row = settings.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
            let cell = settings.cells.matching(NSPredicate(format: "label == %@", label)).firstMatch
            _ = row.waitForExistence(timeout: 3) || cell.exists
            // The app list under Apps may show nothing until searched.
            let search = settings.searchFields["Search Apps"]
            if label == "Safari", !(row.exists && row.isHittable), !(cell.exists && cell.isHittable), search.exists {
                search.tap()
                search.typeText("Safari")
                _ = row.waitForExistence(timeout: 5) || cell.waitForExistence(timeout: 5)
            }
            var tries = 0
            while !(row.exists && row.isHittable) && !(cell.exists && cell.isHittable) && tries < 8 {
                settings.swipeUp()
                tries += 1
            }
            if row.exists && row.isHittable { row.tap() } else if cell.exists { cell.tap() } else {
                XCTFail("\(label) in Settings:\n\(settings.debugDescription)")
                return
            }
            sleep(1)
        }
        let entry = settings.cells.matching(NSPredicate(format: "label BEGINSWITH 'YT Zero'")).firstMatch
        if !entry.waitForExistence(timeout: 10) {
            XCTFail("YT Zero among Safari's extensions:\n\(settings.debugDescription)")
            return
        }
        entry.tap()
        let toggle = settings.switches.firstMatch
        XCTAssertTrue(toggle.waitForExistence(timeout: 5), "the switch:\n\(settings.debugDescription)")
        if toggle.value as? String == "0" { toggle.switches.firstMatch.exists ? toggle.switches.firstMatch.tap() : toggle.tap() }
        // Let it see YouTube without asking each time, where offered.
        let youtube = settings.cells.matching(NSPredicate(format: "label CONTAINS 'youtube.com' OR label IN {'All Websites', 'Other Websites'}")).firstMatch
        if youtube.exists {
            youtube.tap()
            let allow = settings.cells["Allow"]
            if allow.waitForExistence(timeout: 3) { allow.tap() }
        }
    }
}
