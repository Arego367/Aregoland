import XCTest

/// The account flow on the Mac (cover sheet 3375cc): the app starts as a new
/// device (`-KZFresh`) and the Debug shell's page driver walks the scenario
/// (DebugDriver.swift); this test waits for its last line, prints it for the
/// job's log and keeps a picture. Only run by `mac-build drive`, because every
/// run makes a new account.
final class DriveTests: XCTestCase {

    func testAccountFlow() throws {
        let app = XCUIApplication()
        // every flag with its own value: on the Mac a bare word after a flag pair
        // is taken as a file to open, and the app then opens no window
        app.launchArguments = ["-KZFresh", "YES", "-KZDrive", "account"]
        app.launch()
        let line = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'KZDRIVE ' OR value BEGINSWITH 'KZDRIVE '")).firstMatch
        let found = line.waitForExistence(timeout: 300)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "drive"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(found, "the driver gave no last line after 300 s")
        let text = line.label.hasPrefix("KZDRIVE ") ? line.label : (line.value as? String ?? "")
        print(text)
        XCTAssertTrue(text.hasPrefix("KZDRIVE ok "), text)
    }
}
