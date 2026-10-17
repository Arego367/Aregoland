import XCTest

/// The first check on a real device (cover sheet 3375): the app starts, the
/// embedded page comes up in the WebView, and a screenshot of it comes back to
/// KZ — the job exports the attachment from the result bundle. No simulator.
final class LaunchTests: XCTestCase {

    func testStartShowsThePage() throws {
        let app = XCUIApplication()
        app.launch()
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 30), "no WebView after 30 s")
        // The page's first screen has text once the bundle has booted.
        let text = page.staticTexts.firstMatch
        let booted = text.waitForExistence(timeout: 30)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "start"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(booted, "the page shows no text after 30 s")
    }
}
