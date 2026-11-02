#if os(macOS)
import XCTest

/// The Mac's folder hands, measured (4238, card 10 10.61): the app is started
/// with `-KZFolderProbe YES`, the Debug shell runs FolderProbe.swift (a folder
/// taken as picked, kept by its bookmark in the keychain, then every command
/// through the page) and lays its answer over the page as one line; this test
/// reads it back, prints it for the job's log and checks it.
final class FolderTests: XCTestCase {

    func testFolderHands() throws {
        let app = XCUIApplication()
        // -KZFresh: the start that always opens its window (ProbeTests, 3435am).
        app.launchArguments = ["-KZFolderProbe", "YES", "-KZFresh", "YES"]
        app.launch()
        let line = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'KZFOLDER ' OR value BEGINSWITH 'KZFOLDER '")).firstMatch
        let found = line.waitForExistence(timeout: 150)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "folder"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(found, "no KZFOLDER line in 150 s")
        guard found else { return }
        let text = line.label.hasPrefix("KZFOLDER ") ? line.label : (line.value as? String ?? "")
        print(text)
        let json = try XCTUnwrap(text.dropFirst("KZFOLDER ".count).data(using: .utf8))
        let r = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        let n = r["native"] as? [String: Any] ?? [:]
        XCTAssertNil(r["error"], "a command failed: \(r["error"] ?? "")")
        XCTAssertNil(r["pageError"], "the page part did not run: \(r["pageError"] ?? "")")
        XCTAssertEqual(n["adopted"] as? Bool, true, "the folder was not taken (bookmark/keychain): \(n["adopted"] ?? "")")
        XCTAssertEqual(r["known"] as? Bool, true, "the folder was not open again from the keychain alone")
        XCTAssertEqual(r["guard"] as? String, "root_not_picked", "a folder nobody picked was reached")
        XCTAssertEqual(r["stampRests"] as? Bool, true, "the stamp moved without a change")
        XCTAssertEqual(r["partHidden"] as? Bool, true, "a half download was listed")
        XCTAssertEqual(r["listed"] as? String, "sub/a.txt:8", "the download is not the file")
        XCTAssertEqual(r["mtime"] as? Bool, true, "no mtime in ms")
        XCTAssertEqual(r["readBack"] as? String, "zwei", "read back from offset 4")
        XCTAssertEqual(r["stampMoved"] as? Bool, true, "the stamp did not move after the download")
        XCTAssertEqual(r["linkRead"] as? String, "path_link", "a link inside the folder was followed (read)")
        XCTAssertEqual(r["linkWrite"] as? String, "path_link", "a link inside the folder was followed (write)")
        XCTAssertEqual(r["dotdot"] as? String, "path_invalid", "`..` was not refused")
        XCTAssertEqual(r["empty"] as? String, "path_invalid", "an empty segment was not refused")
        XCTAssertGreaterThan(r["free"] as? Int ?? 0, 0, "no free space measured")
        XCTAssertEqual(r["removed"] as? Bool, true, "the file did not go")
        XCTAssertEqual(r["removeTwice"] as? Bool, true, "removing a gone file failed")
        XCTAssertEqual(r["forgotten"] as? Bool, true, "forget left the folder listed")
        XCTAssertEqual(r["afterForget"] as? String, "root_not_picked", "a forgotten folder was still reached")
        XCTAssertGreaterThan(n["fsEvents"] as? Int ?? 0, 0, "FSEvents never reported the folder")
        XCTAssertLessThan(n["listings"] as? Int ?? .max, r["stampCalls"] as? Int ?? 0,
                          "every stamp listed the folder — the FSEvents cache did not hold")
        XCTAssertEqual(n["emptyFolderGone"] as? Bool, true, "the emptied subfolder stayed")
        XCTAssertEqual(n["rootKept"] as? Bool, true, "the picked folder itself was removed")
        XCTAssertEqual(n["outsideUntouched"] as? Bool, true, "a file was written outside the folder")
        XCTAssertEqual(n["forgottenInKeychain"] as? Bool, true, "the bookmark stayed in the keychain")
    }
}
#endif
