import XCTest

/// The measurements inside the started page (cover sheet 3375t): the app is
/// started with `-KZProbe`, the Debug shell lays the probe's answer over the
/// page as one line (DebugProbe.swift), and this test reads it back, prints
/// it for the job's log and checks it: a secure context with WebCrypto, and
/// the CSP holding on the custom scheme (an inline script does not run).
final class ProbeTests: XCTestCase {

    func testPageMeasurements() throws {
        let app = XCUIApplication()
        // 3435ag: without the saved window state — the probe launch came up with
        // zero windows (state=4, windows=0) after the app had been killed.
        app.launchArguments = ["-KZProbe", "-ApplePersistenceIgnoreState", "YES"]
        app.launch()
        let line = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'KZPROBE ' OR value BEGINSWITH 'KZPROBE '")).firstMatch
        let found = line.waitForExistence(timeout: 120)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "probe"
        shot.lifetime = .keepAlways
        add(shot)
        if !found {
            // 3435ad: say what the app shows instead — its state, its windows and
            // whether the probe started at all (KZPROBE-RUNNING) — into the job's log.
            print("KZPROBE-MISSING state=\(app.state.rawValue) windows=\(app.windows.count) webViews=\(app.webViews.count) running=\(app.descendants(matching: .any).matching(NSPredicate(format: "label == 'KZPROBE-RUNNING' OR value == 'KZPROBE-RUNNING'")).count)")
            print(app.debugDescription)
        }
        XCTAssertTrue(found, "no probe line after 120 s")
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
}
