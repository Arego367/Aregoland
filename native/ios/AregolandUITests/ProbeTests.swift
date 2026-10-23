import XCTest

/// The measurements inside the started page (cover sheet 3375t): the app is
/// started with `-KZProbe`, the Debug shell lays the probe's answer over the
/// page as one line (DebugProbe.swift), and this test reads it back, prints
/// it for the job's log and checks it: a secure context with WebCrypto, and
/// the CSP holding on the custom scheme (an inline script does not run).
final class ProbeTests: XCTestCase {

    func testPageMeasurements() throws {
        // 3435am: -KZProbe only. 3435ag added -ApplePersistenceIgnoreState YES
        // against a missing window; the window loss was 3489fw's (fixed in
        // 3435aj), and with that argument the probe start still made no window
        // while the plain and -KZFresh starts did. If the plain probe start
        // still shows nothing, the same run tries once more with a fresh store
        // (-KZFresh YES, the start that does open its window), so the values are
        // measured and the log says which start failed — the plain one stays red.
        var (app, line, found) = launchProbe(["-KZProbe"], wait: 45)
        let plainFound = found
        if !found {
            app.terminate()
            (app, line, found) = launchProbe(["-KZProbe", "-KZFresh", "YES"], wait: 120)
        }
        print("KZPROBE-LAUNCH plain=\(plainFound) fresh=\(plainFound ? "not tried" : String(found))")
        XCTAssertTrue(found, "no probe line, neither the plain nor the fresh start")
        XCTAssertTrue(plainFound, "the plain -KZProbe start showed no probe line in 45 s (see KZPROBE-MISSING)")
        let text = line.label.hasPrefix("KZPROBE ") ? line.label : (line.value as? String ?? "")
        print(text)
        let json = try XCTUnwrap(text.dropFirst("KZPROBE ".count).data(using: .utf8))
        let r = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        XCTAssertEqual(r["secure"] as? Bool, true, "not a secure context")
        XCTAssertEqual(r["aesgcm"] as? Bool, true, "WebCrypto AES-GCM failed")
        XCTAssertEqual(r["ecdh"] as? Bool, true, "WebCrypto ECDH failed")
        XCTAssertEqual(r["inlineScriptRan"] as? Bool, false, "the CSP let an inline script run")
        // 3435o: the media at-rest and cloud master keys live in IndexedDB as CryptoKeys
        XCTAssertEqual(r["idbCryptoKey"] as? String, "ok", "IndexedDB cannot keep a CryptoKey")
        // 3501i: the handover file (card 0.132) is written sealed in the real world
        let handover = r["handover"] as? [String: Any] ?? [:]
        XCTAssertEqual(handover["seal"] as? String, "ok", "mirror_seal did not seal: \(handover)")
        XCTAssertEqual(handover["index"] as? Bool, true, "no handover/index after 40 s: \(handover)")
        XCTAssertEqual((handover["plain"] as? [Any])?.count, 0, "handover files in the clear: \(handover)")
    }

    private func launchProbe(_ args: [String], wait: TimeInterval) -> (XCUIApplication, XCUIElement, Bool) {
        let app = XCUIApplication()
        app.launchArguments = args
        app.launch()
        let line = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'KZPROBE ' OR value BEGINSWITH 'KZPROBE '")).firstMatch
        let found = line.waitForExistence(timeout: wait)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "probe"
        shot.lifetime = .keepAlways
        add(shot)
        if !found {
            // 3435ad: say what the app shows instead — its state, its windows and
            // whether the probe started at all (KZPROBE-RUNNING) — into the job's log.
            print("KZPROBE-MISSING args=\(args.joined(separator: " ")) state=\(app.state.rawValue) windows=\(app.windows.count) webViews=\(app.webViews.count) running=\(app.descendants(matching: .any).matching(NSPredicate(format: "label == 'KZPROBE-RUNNING' OR value == 'KZPROBE-RUNNING'")).count)")
            print(app.debugDescription)
        }
        return (app, line, found)
    }
}
