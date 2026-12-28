import XCTest
import Network
#if os(macOS)
import AppKit
#endif

/// The remote hand for the test devices (cover sheet 3643, Aras 3489il: „dann
/// lieber eigenes wie AregolandUITests erweitern … für alles“). One test that
/// never ends on its own: it serves JSON commands over a local port and does
/// on the device what a person's hand would — read the screen, tap, swipe,
/// type, press keys, start and end apps, answer system alerts — in ANY app
/// (Aregoland, Settings, SpringBoard on the iPhone; Safari, System Settings,
/// the Aregoland Mac app on the Mac). A test tool, never shipped (3273c).
///
/// Its own target without a target app (project.yml `AregolandHand`), so
/// starting it never reinstalls the test-world app, and the normal runs of
/// mac-build and ios-device never run it. Started by the Mac's hand job
/// (devices/hand.sh → ~/kz/hand/hand-serve.sh) with `xcodebuild
/// test-without-building`; the environment comes as TEST_RUNNER_KZ_HAND_*:
///   KZ_HAND_PORT   the port (iPhone 8701, reached from the Mac by iproxy; Mac 8702)
///   KZ_HAND_TOKEN  every request must carry it in `X-KZ-Hand` (empty = none asked)
///   KZ_HAND_BIND   `any` listens on every interface instead of loopback only;
///                  an address listens there only — the CoreDevice tunnel's
///                  address when the iPhone has no cable link (6379)
///   KZ_HAND_IDLE   seconds without a command after which the test ends (0 = never)
/// The commands and the answer are written down in devices/hand/kz-hand, the
/// command line that sends them.
final class HandTests: XCTestCase {

    @MainActor
    func testServe() throws {
        // a failed query must not end the serve — its text goes into the answer
        continueAfterFailure = true
        let env = ProcessInfo.processInfo.environment
        let port = UInt16(env["KZ_HAND_PORT"] ?? "") ?? Hand.defaultPort
        let idle = TimeInterval(env["KZ_HAND_IDLE"] ?? "") ?? 0
        let hand = Hand(test: self)
        let server = try HandServer(port: port, bind: env["KZ_HAND_BIND"] ?? "",
                                    token: env["KZ_HAND_TOKEN"] ?? "", queue: hand.queue)
        server.start()
        print("KZHAND serving on port \(port)\(idle > 0 ? ", ends after \(Int(idle)) s idle" : "")")
        hand.serve(idle: idle)
        server.stop()
        print("KZHAND stopped")
    }

    /// What the last failed XCUITest call said — read by the hand, then cleared.
    var lastIssue: String?
    override func record(_ issue: XCTIssue) {
        lastIssue = issue.compactDescription
        super.record(issue)
    }
}

/// Commands waiting for the main thread: the server's queue puts them in,
/// the test takes them out.
final class HandQueue: @unchecked Sendable {
    typealias Done = ([String: Any]) -> Void
    private let lock = NSLock()
    private var waiting: [(command: [String: Any], done: Done)] = []

    func put(_ command: [String: Any], done: @escaping Done) {
        lock.lock(); waiting.append((command, done)); lock.unlock()
    }

    func take() -> (command: [String: Any], done: Done)? {
        lock.lock(); defer { lock.unlock() }
        return waiting.isEmpty ? nil : waiting.removeFirst()
    }
}

/// Runs the commands on the main thread, one at a time, as XCUITest wants.
@MainActor
final class Hand {
    #if os(iOS)
    static let defaultPort: UInt16 = 8701
    static let system = "com.apple.springboard"
    #else
    static let defaultPort: UInt16 = 8702
    static let system = "com.apple.systemuiserver"
    /// 4238n: where macOS asks its privacy questions (TCC), as dialogs
    static let macQuestions = "com.apple.UserNotificationCenter"
    #endif
    /// apps whose state is asked to find the one in front (iOS has no call for it)
    static let known = ["eu.aregoland.app", "eu.aregoland.app.test", "com.apple.Preferences", "com.apple.mobilesafari",
                        "com.apple.camera", "com.apple.mobilecal", "com.apple.MobileSMS",
                        "com.apple.mobilephone", "com.apple.Maps"]

    nonisolated let queue = HandQueue()
    private weak var test: HandTests?
    private var stopped = false
    private var used: [String] = []
    private var snapshotError: String?
    private var pageOff: String?

    init(test: HandTests) { self.test = test }

    func serve(idle: TimeInterval) {
        let found = front().bundle
        var last = Date()
        while !stopped {
            if let job = queue.take() {
                job.done(run(job.command))
                last = Date()
                continue
            }
            if idle > 0, Date().timeIntervalSince(last) > idle { break }
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.2))
        }
        giveBackFront(found)
    }

    /// The test world's app (TestApp.swift): the test device's role lives in it.
    static let testWorld = "eu.aregoland.app.test"

    /// 5690: the hand leaves the test world's app in front as it found it. A
    /// walk in the real app (5662e) left „Aregoland Test" — the role elternteil —
    /// in the background for an hour: its page hidden, it answered no other
    /// role and took no update. Only the test world's app is given back; any
    /// other app in front at the start is the walker's own business.
    private func giveBackFront(_ found: String) {
        guard found == Hand.testWorld else { return }
        let app = Hand.app(found)
        guard app.state != .runningForeground, app.state != .notRunning else { return }
        app.activate()
        print("KZHAND gave the front back to \(found) (state \(app.state.rawValue))")
    }

    // MARK: commands

    private func run(_ c: [String: Any]) -> [String: Any] {
        test?.lastIssue = nil
        snapshotError = nil
        pageOff = nil
        let began = Date()
        let cmd = c["cmd"] as? String ?? ""
        var answer: [String: Any]
        #if os(macOS)
        // 4238n: a bundle id that is no app (com.apple.tccd) made XCUITest throw
        // „The app representing … could not be found" and ended the hand
        if let id = c["app"] as? String, !id.isEmpty,
           NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty,
           NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) == nil {
            return ["ok": false, "cmd": cmd, "error": "no app '\(id)' on this Mac (neither running nor installed)"]
        }
        #endif
        switch cmd {
        case "ping": answer = ["ok": true, "front": front().bundle]
        case "screen": answer = screen(c)
        case "tap", "hold": answer = touch(c, hold: cmd == "hold")
        case "swipe": answer = swipe(c)
        case "type": answer = type(c)
        case "key": answer = key(c)
        case "launch": answer = launch(c)
        case "close": answer = close(c)
        case "alert": answer = alert(c)
        case "wait": answer = wait(c)
        case "stop":
            stopped = true
            answer = ["ok": true, "note": "the hand ends"]
        default: answer = ["ok": false, "error": "unknown command '\(cmd)'"]
        }
        if let issue = test?.lastIssue, answer["ok"] as? Bool != false {
            answer["ok"] = false
            answer["error"] = issue
        }
        if let e = snapshotError { answer["snapshot"] = e }
        if let e = pageOff { answer["frames"] = e }
        answer["cmd"] = cmd
        let ms = Int(Date().timeIntervalSince(began) * 1000)
        answer["ms"] = ms
        print("KZHAND \(cmd) \(answer["ok"] as? Bool == true ? "ok" : "no") \(ms) ms")
        return answer
    }

    /// The app a command names (bundle id), else the one in front.
    private func target(_ c: [String: Any]) -> (app: XCUIApplication, bundle: String) {
        if let id = c["app"] as? String, !id.isEmpty {
            remember(id)
            return (Hand.app(id), id)
        }
        return front()
    }

    /// The app by its bundle id. On the Mac the RUNNING copy, by its path: the
    /// Mac holds more than one Aregoland.app with the same id (download, Debug
    /// builds), and by id alone XCUITest found the one in front „not running“ (3643).
    static func app(_ id: String) -> XCUIApplication {
        #if os(macOS)
        if let url = NSRunningApplication.runningApplications(withBundleIdentifier: id).first?.bundleURL {
            return XCUIApplication(url: url)
        }
        #endif
        return XCUIApplication(bundleIdentifier: id)
    }

    private func remember(_ id: String) {
        if !used.contains(id), !Hand.known.contains(id), id != Hand.system { used.append(id) }
    }

    private func front() -> (app: XCUIApplication, bundle: String) {
        #if os(macOS)
        let id = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "com.apple.finder"
        return (Hand.app(id), id)
        #else
        for id in Hand.known + used {
            let app = XCUIApplication(bundleIdentifier: id)
            if app.state == .runningForeground { return (app, id) }
        }
        return (XCUIApplication(bundleIdentifier: Hand.system), Hand.system)
        #endif
    }

    private func screen(_ c: [String: Any]) -> [String: Any] {
        let (app, bundle) = target(c)
        let seen = walk(app, limit: 600)
        var size = seen.size
        #if os(macOS)
        // a Mac app's own frame is empty; the screen is what the picture shows
        size = NSScreen.main?.frame.size ?? size
        #endif
        var answer: [String: Any] = ["ok": true, "app": bundle, "unit": "pt", "elements": seen.elements,
                                     "size": [Int(size.width), Int(size.height)]]
        var alerts = seen.alerts
        #if os(iOS)
        // what SpringBoard lays over the app: banners, alerts, the status bar
        if bundle != Hand.system {
            let board = walk(XCUIApplication(bundleIdentifier: Hand.system), limit: 80)
            answer["system"] = board.elements.filter { ($0["type"] as? String) != "icon" }
            alerts += board.alerts
        }
        #endif
        answer["alerts"] = alerts.map { a in a.filter { $0.key != "frames" } }
        if c["shot"] as? Bool != false {
            answer["png"] = XCUIScreen.main.screenshot().pngRepresentation.base64EncodedString()
        }
        return answer
    }

    /// ONE snapshot of the app (each XCUITest query walks the whole tree again,
    /// and a busy WebView makes every walk slow): the element tree, flat —
    /// type, label, value, id, frame [x, y, w, h] — and the alerts, sheets and
    /// dialogs in it with their texts and buttons (their frames to press them).
    private func walk(_ app: XCUIApplication, limit: Int) -> (elements: [[String: Any]], alerts: [[String: Any]], size: CGSize) {
        var seen = walkOnce(app, limit: limit)
        // A WebView builds its accessibility tree only once something asks for
        // it: right after the app (re)started, the snapshot held the page's
        // scroll bars and no text (3643, as Android's dump in 3495af). Asked
        // again for up to ~8 s before it counts as an empty screen.
        for _ in 0..<5 where limit > 0 && !seen.elements.contains(where: { ["text", "button", "field", "link"].contains($0["type"] as? String) }) {
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(1.5))
            seen = walkOnce(app, limit: limit)
        }
        #if os(macOS)
        // 7133: a freshly started page's first snapshot came without the page
        // (the window's own buttons passed the check above), or with every
        // frame of it counted from the screen's corner instead of the window's
        // (window [703,30 705x774], page [0,913 705x742]); the next read was
        // right. Read again until the page lies in its window, up to ~8 s;
        // after that the answer says the frames are not valid (`frames`).
        let until = Date().addingTimeInterval(8)
        while limit > 0, pageOff != nil, Date() < until {
            print("KZHAND read again: \(pageOff ?? "")")
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.4))
            seen = walkOnce(app, limit: limit)
        }
        #endif
        return seen
    }

    #if os(macOS)
    /// Why the page's frames do not count yet, nil when they do: a web view
    /// that reaches out of its window, or an app window made of a web view
    /// (its id names it: „…ShellWebView…") that shows none.
    private static func pageOff(_ root: XCUIElementSnapshot) -> String? {
        func text(_ f: CGRect) -> String { "[\(Int(f.minX)),\(Int(f.minY)) \(Int(f.width))x\(Int(f.height))]" }
        for window in root.children where window.elementType == .window {
            var pages = 0
            var stack = window.children
            while let s = stack.popLast() {
                // the outermost web view only: a frame inside a page may be larger
                guard s.elementType == .webView else { stack.append(contentsOf: s.children); continue }
                pages += 1
                if !window.frame.insetBy(dx: -4, dy: -4).contains(s.frame) {
                    return "not valid yet: the page \(text(s.frame)) does not lie in its window \(text(window.frame))"
                }
            }
            if pages == 0, window.identifier.contains("WebView") { return "not valid yet: the window shows no page" }
        }
        return nil
    }
    #endif

    private func walkOnce(_ app: XCUIApplication, limit: Int) -> (elements: [[String: Any]], alerts: [[String: Any]], size: CGSize) {
        let root: XCUIElementSnapshot
        do { root = try app.snapshot() } catch {
            // said in the answer: an empty screen must not look like a calm one
            snapshotError = "no snapshot of \(app.description): \(error.localizedDescription)"
            return ([], [], .zero)
        }
        #if os(macOS)
        pageOff = Hand.pageOff(root)
        #endif
        var out: [[String: Any]] = []
        var alerts: [[String: Any]] = []
        var stack: [XCUIElementSnapshot] = [root]
        while let s = stack.popLast() {
            stack.append(contentsOf: s.children.reversed())
            if [XCUIElement.ElementType.alert, .sheet, .dialog].contains(s.elementType), alerts.count < 5 {
                alerts.append(Hand.alertOf(s))
            }
            guard out.count < limit else { continue }
            let f = s.frame
            guard f.width >= 2, f.height >= 2 else { continue }
            // 4238e: a Mac web page's buttons carry their text as `title`, the label stays empty
            // („Anhalten", „Testlauf ansehen" were not found by label).
            #if os(macOS)
            let label = s.label.isEmpty ? s.title : s.label
            #else
            let label = s.label
            #endif
            var value = (s.value as? String) ?? (s.value.map { "\($0)" } ?? "")
            if value == label { value = "" }
            let type = Hand.typeName(s.elementType)
            if label.isEmpty, value.isEmpty, s.identifier.isEmpty, !Hand.interactive.contains(type) { continue }
            var e: [String: Any] = ["type": type, "label": label,
                                    "frame": [Int(f.minX), Int(f.minY), Int(f.width), Int(f.height)]]
            if !value.isEmpty { e["value"] = String(value.prefix(200)) }
            if !s.identifier.isEmpty { e["id"] = s.identifier }
            if !s.isEnabled { e["enabled"] = false }
            out.append(e)
        }
        return (out, alerts, root.frame.size)
    }

    private static func alertOf(_ a: XCUIElementSnapshot) -> [String: Any] {
        var texts: [String] = [], buttons: [String] = [], frames: [[Int]] = []
        var stack = a.children
        while let s = stack.popLast() {
            stack.append(contentsOf: s.children)
            if s.elementType == .button, !s.label.isEmpty {
                buttons.append(s.label)
                frames.append([Int(s.frame.minX), Int(s.frame.minY), Int(s.frame.width), Int(s.frame.height)])
            } else if s.elementType == .staticText, !s.label.isEmpty {
                texts.append(s.label)
            }
        }
        return ["title": a.label, "texts": texts, "buttons": buttons, "frames": frames]
    }

    /// The element a label names: `a|b` either form, `~part` any label holding
    /// it; exact first, then a label ending with it (a badge before the name).
    /// 7133: no element while the page's frames are not valid — a press there
    /// would land beside it; `placed: false` asks only whether it is there.
    private func find(_ want: String, in app: XCUIApplication, nth: Int, placed: Bool = true) -> [String: Any]? {
        let all = walk(app, limit: 2000).elements
        if placed, pageOff != nil { return nil }
        for pass in 0..<2 {
            var hits: [[String: Any]] = []
            for e in all {
                let texts = [e["label"] as? String ?? "", e["id"] as? String ?? "", e["value"] as? String ?? ""]
                if texts.contains(where: { Hand.matches($0, want, loose: pass == 1) }) { hits.append(e) }
            }
            if hits.count > nth { return hits[nth] }
        }
        return nil
    }

    static func matches(_ text: String, _ want: String, loose: Bool) -> Bool {
        guard !text.isEmpty else { return false }
        for form in want.split(separator: "|").map({ $0.trimmingCharacters(in: .whitespaces) }) where !form.isEmpty {
            if form.hasPrefix("~") {
                let part = String(form.dropFirst())
                if !part.isEmpty, text.range(of: part, options: [.caseInsensitive, .diacriticInsensitive]) != nil { return true }
            } else if loose ? text.hasSuffix(" " + form) : text == form {
                return true
            }
        }
        return false
    }

    private func point(_ app: XCUIApplication, _ x: Double, _ y: Double) -> XCUICoordinate {
        #if os(macOS)
        // 4238e: on the Mac the base of a coordinate is not the element's frame
        // origin as `screen` reports it — the app's own element has no frame
        // (a tap went to (-inf, -inf), and „Unable to find hit point for
        // Application" ended the hand, rc 65), and a window's base resolved to
        // another point than its frame (a tap at 1071,168 landed at 368,138, in
        // the window beside it). So the base is asked where it really lies on
        // the screen (`screenPoint`) and the offset taken from there: the point
        // tapped is the screen point given, in the frames' own units.
        // 4238n: macOS's own questions (TCC: „… möchte Zugriff auf Dateien in
        // deinem Ordner Dokumente") come from com.apple.UserNotificationCenter as
        // a dialog without any window — the app element there is infinite too.
        let window = app.windows.firstMatch
        let dialog = app.dialogs.firstMatch
        let element: XCUIElement = window.exists ? window : dialog.exists ? dialog : app
        let base = element.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        let at = base.screenPoint
        let bx = at.x.isFinite ? Double(at.x) : 0, by = at.y.isFinite ? Double(at.y) : 0
        return base.withOffset(CGVector(dx: x - bx, dy: y - by))
        #else
        // an iPhone app fills the screen; asking its frame is one more query
        return app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: x, dy: y))
        #endif
    }

    /// 4238e: a tap as the device takes it — on the Mac a mouse click: a
    /// coordinate's `tap()` there brought the window to the front but no web
    /// page took it (neither the test app's nor Safari's).
    static func press(_ at: XCUICoordinate) {
        #if os(macOS)
        at.click()
        #else
        at.tap()
        #endif
    }

    /// Where a command points: its label's centre, else its x/y.
    private func spot(_ c: [String: Any], _ app: XCUIApplication) -> (x: Double, y: Double, hit: [String: Any]?)? {
        if let label = c["label"] as? String, !label.isEmpty {
            guard let e = find(label, in: app, nth: c["nth"] as? Int ?? 0), let f = e["frame"] as? [Int] else { return nil }
            #if os(macOS)
            // 5112j: a web page's row reported a frame far larger than the row
            // ([560,401 751x307] for a 66 pt row in a 705 pt window at x 703):
            // it reached left out of the window and over four more rows, so its
            // centre ticked another row. 5112m: its top was not true either —
            // the real row lies at the frame's BOTTOM right (in two runs its
            // centre was the frame's bottom − 30 pt; pressed at the top, the
            // first row's tap hit the backdrop and closed the sheet). So the
            // frame is clipped to the window and pressed near its bottom (at
            // most 30 pt up) — the centre still for an element up to 60 pt high.
            let window = app.windows.firstMatch
            var r = CGRect(x: f[0], y: f[1], width: f[2], height: f[3])
            if window.exists {
                let clipped = r.intersection(window.frame)
                if !clipped.isNull, clipped.width >= 2, clipped.height >= 2 { r = clipped }
            }
            return (Double(r.midX), Double(r.maxY - min(r.height / 2, 30)), e)
            #else
            return (Double(f[0]) + Double(f[2]) / 2, Double(f[1]) + Double(f[3]) / 2, e)
            #endif
        }
        if let x = c["x"] as? Double, let y = c["y"] as? Double { return (x, y, nil) }
        return nil
    }

    #if os(macOS)
    /// 4238e: a labelled element below or above the Mac window is scrolled into
    /// it first (a mouse drag does not scroll a web page, and a click outside
    /// the window lands in whatever lies there). The wheel's direction is not
    /// assumed: when a step moves the element away, the next goes the other way.
    private func intoView(_ c: [String: Any], _ app: XCUIApplication) {
        guard let label = c["label"] as? String, !label.isEmpty else { return }
        let window = app.windows.firstMatch
        guard window.exists else { return }
        let w = window.frame
        var sign: CGFloat = -1
        for _ in 0..<12 {
            guard let e = find(label, in: app, nth: c["nth"] as? Int ?? 0), let f = e["frame"] as? [Int] else { return }
            let mid = CGFloat(f[1]) + CGFloat(f[3]) - min(CGFloat(f[3]) / 2, 30) // 5112m: the point spot() presses
            let off = mid < w.minY + 60 ? mid - (w.minY + 60) : mid > w.maxY - 20 ? mid - (w.maxY - 20) : 0
            if off == 0 { return }
            let step = min(abs(off) + w.height / 3, w.height * 0.8)
            // 5112h: near the edge the element lies beyond — a list in a sheet
            // reaches there, the sheet's header (centre) does not scroll
            wheelAt(app, x: CGFloat(f[0]) + CGFloat(f[2]) / 2, y: off > 0 ? w.maxY - 160 : w.minY + 160).scroll(byDeltaX: 0, deltaY: sign * (off > 0 ? step : -step))
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.4))
            if let again = find(label, in: app, nth: c["nth"] as? Int ?? 0), let g = again["frame"] as? [Int] {
                let mid2 = CGFloat(g[1]) + CGFloat(g[3]) - min(CGFloat(g[3]) / 2, 30)
                if abs(mid2 - mid) < 1 { return } // nothing scrolls here
                if (off > 0 && mid2 > mid) || (off < 0 && mid2 < mid) { sign = -sign }
            }
        }
    }

    /// Where the wheel turns: a screen point inside the window, never an
    /// element. 5112c: `scroll` on the web view element turns the wheel at a
    /// point where the web view ITSELF is hit — with a sheet open that is the
    /// backdrop, whose page is scroll-locked, so the sheet's member list never
    /// moved (`swipe up` ×3 and tap-by-label left it on its first rows). The
    /// point lies at 70 % of the window's height (5112h: at the centre it hit a
    /// centred sheet's header and name field, above its list — a sheet's list
    /// fills its lower part above the footer), or the given x / y kept inside
    /// the window's band.
    private func wheelAt(_ app: XCUIApplication, x: CGFloat? = nil, y: CGFloat? = nil) -> XCUICoordinate {
        let window = app.windows.firstMatch
        let w = window.exists ? window.frame : CGRect(x: 0, y: 0, width: 800, height: 600)
        let px = min(max(x ?? w.midX, w.minX + 10), w.maxX - 10)
        let py = min(max(y ?? (w.minY + w.height * 0.7), w.minY + 60), w.maxY - 20)
        return point(app, Double(px), Double(py))
    }
    #endif

    private func touch(_ c: [String: Any], hold: Bool) -> [String: Any] {
        let (app, bundle) = target(c)
        #if os(macOS)
        intoView(c, app)
        #endif
        guard let s = spot(c, app) else { return ["ok": false, "app": bundle, "error": notFound(c)] }
        let at = point(app, s.x, s.y)
        if hold { at.press(forDuration: c["secs"] as? Double ?? 1.2) } else { Hand.press(at) }
        var answer: [String: Any] = ["ok": true, "app": bundle, "at": [Int(s.x), Int(s.y)]]
        if let hit = s.hit { answer["element"] = hit }
        return answer
    }

    private func swipe(_ c: [String: Any]) -> [String: Any] {
        let (app, bundle) = target(c)
        if let from = c["from"] as? [Double], let to = c["to"] as? [Double], from.count == 2, to.count == 2 {
            point(app, from[0], from[1]).press(forDuration: 0.05, thenDragTo: point(app, to[0], to[1]))
            return ["ok": true, "app": bundle]
        }
        let dir = c["dir"] as? String ?? ""
        if let label = c["label"] as? String, !label.isEmpty {
            #if os(macOS)
            // 6405d: a wheel at an element below the window landed on the page
            // above it (the centre clamped into the window) — bring it in first,
            // as a tap does
            if ["up", "down", "left", "right"].contains(dir) { intoView(c, app) }
            #endif
            guard let e = find(label, in: app, nth: c["nth"] as? Int ?? 0), let f = e["frame"] as? [Int] else {
                return ["ok": false, "app": bundle, "error": notFound(c)]
            }
            #if os(macOS)
            // 5112c: on the Mac up/down is the wheel at the element (kept inside
            // the window) — a drag there selects, it scrolls no list. 6405d: at
            // the centre of the element's VISIBLE part, never beside it
            let window = app.windows.firstMatch
            let win = window.exists ? window.frame : CGRect(x: 0, y: 0, width: 800, height: 600)
            let seen = CGRect(x: f[0], y: f[1], width: f[2], height: f[3]).intersection(win)
            let wx = seen.isNull ? CGFloat(f[0]) + CGFloat(f[2]) / 2 : seen.midX
            let wy = seen.isNull ? CGFloat(f[1]) + CGFloat(f[3]) / 2 : seen.midY
            if dir == "up" || dir == "down" {
                let h = win.height * 0.6
                wheelAt(app, x: wx, y: wy).scroll(byDeltaX: 0, deltaY: dir == "up" ? -h : h)
                return ["ok": true, "app": bundle, "element": e]
            }
            // 6405: left/right is the sideways wheel at the element (a box that
            // scrolls sideways; drag there selects text)
            if dir == "left" || dir == "right" {
                let w = CGFloat(max(f[2], 100)) * 0.8
                wheelAt(app, x: wx, y: wy).scroll(byDeltaX: dir == "left" ? -w : w, deltaY: 0)
                return ["ok": true, "app": bundle, "element": e]
            }
            #endif
            // swiped from its own centre across its own width/height
            let mid = point(app, Double(f[0]) + Double(f[2]) / 2, Double(f[1]) + Double(f[3]) / 2)
            let dx = dir == "left" ? -Double(f[2]) * 0.45 : dir == "right" ? Double(f[2]) * 0.45 : 0
            let dy = dir == "up" ? -max(Double(f[3]) * 0.45, 60) : dir == "down" ? max(Double(f[3]) * 0.45, 60) : 0
            mid.press(forDuration: 0.05, thenDragTo: mid.withOffset(CGVector(dx: dx, dy: dy)))
            return ["ok": true, "app": bundle, "element": e]
        }
        #if os(macOS)
        // 4238e: on the Mac a swipe is the wheel (a drag selects text in a page); up = to what lies below
        if dir == "up" || dir == "down" {
            let window = app.windows.firstMatch
            let h = window.exists ? window.frame.height * 0.6 : 400
            // 5112c: `swipe up|down <x> <y>` turns it at that point (over a list)
            let at = c["at"] as? [Double]
            let spot = wheelAt(app, x: (at?.count == 2) ? CGFloat(at![0]) : nil, y: (at?.count == 2) ? CGFloat(at![1]) : nil)
            spot.scroll(byDeltaX: 0, deltaY: dir == "up" ? -h : h)
            return ["ok": true, "app": bundle]
        }
        // 6405: `swipe left|right <x> <y>` is the sideways wheel at that point
        if (dir == "left" || dir == "right"), let at = c["at"] as? [Double], at.count == 2 {
            let window = app.windows.firstMatch
            let w = window.exists ? window.frame.width * 0.6 : 400
            wheelAt(app, x: CGFloat(at[0]), y: CGFloat(at[1]))
                .scroll(byDeltaX: dir == "left" ? -w : w, deltaY: 0)
            return ["ok": true, "app": bundle]
        }
        #endif
        switch dir {
        case "up": app.swipeUp()
        case "down": app.swipeDown()
        case "left": app.swipeLeft()
        case "right": app.swipeRight()
        default: return ["ok": false, "app": bundle, "error": "swipe up|down|left|right, or from x y to x y"]
        }
        return ["ok": true, "app": bundle]
    }

    private func type(_ c: [String: Any]) -> [String: Any] {
        let (app, bundle) = target(c)
        let text = c["text"] as? String ?? ""
        if let into = c["into"] as? String, !into.isEmpty {
            guard let e = find(into, in: app, nth: c["nth"] as? Int ?? 0), let f = e["frame"] as? [Int] else {
                return ["ok": false, "app": bundle, "error": pageOff.map { "frames \($0)" } ?? "no element '\(into)'"]
            }
            Hand.press(point(app, Double(f[0]) + Double(f[2]) / 2, Double(f[1]) + Double(f[3]) / 2))
        }
        app.typeText(text)
        return ["ok": true, "app": bundle]
    }

    private func key(_ c: [String: Any]) -> [String: Any] {
        let (app, bundle) = target(c)
        let name = (c["key"] as? String ?? "").lowercased()
        #if os(iOS)
        switch name {
        case "home": XCUIDevice.shared.press(.home)
        case "enter", "return": app.typeText("\n")
        case "tab": app.typeText("\t")
        case "delete", "backspace": app.typeText(XCUIKeyboardKey.delete.rawValue)
        default: return ["ok": false, "app": bundle, "error": "keys on the iPhone: home enter tab delete"]
        }
        return ["ok": true, "app": bundle]
        #else
        let keys: [String: String] = [
            "enter": XCUIKeyboardKey.return.rawValue, "return": XCUIKeyboardKey.return.rawValue,
            "escape": XCUIKeyboardKey.escape.rawValue, "tab": XCUIKeyboardKey.tab.rawValue,
            "delete": XCUIKeyboardKey.delete.rawValue, "backspace": XCUIKeyboardKey.delete.rawValue,
            "space": XCUIKeyboardKey.space.rawValue, "up": XCUIKeyboardKey.upArrow.rawValue,
            "down": XCUIKeyboardKey.downArrow.rawValue, "left": XCUIKeyboardKey.leftArrow.rawValue,
            "right": XCUIKeyboardKey.rightArrow.rawValue,
        ]
        let k = keys[name] ?? (name.count == 1 ? name : nil)
        guard let k else { return ["ok": false, "app": bundle, "error": "keys on the Mac: a letter, or enter escape tab delete space up down left right"] }
        var flags: XCUIElement.KeyModifierFlags = []
        for m in c["mods"] as? [String] ?? [] {
            switch m {
            case "cmd": flags.insert(.command)
            case "shift": flags.insert(.shift)
            case "alt": flags.insert(.option)
            case "ctrl": flags.insert(.control)
            default: return ["ok": false, "app": bundle, "error": "modifier '\(m)': cmd shift alt ctrl"]
            }
        }
        app.typeKey(k, modifierFlags: flags)
        return ["ok": true, "app": bundle]
        #endif
    }

    private func launch(_ c: [String: Any]) -> [String: Any] {
        guard let id = c["app"] as? String, !id.isEmpty else { return ["ok": false, "error": "launch <app>"] }
        remember(id)
        let app = Hand.app(id)
        let args = c["args"] as? [String] ?? []
        // `--fresh` or arguments: a new start; else to the front as it stands
        if c["fresh"] as? Bool == true || !args.isEmpty {
            app.launchArguments = args
            app.launch()
        } else {
            app.activate()
        }
        return ["ok": app.state == .runningForeground, "app": id, "state": app.state.rawValue]
    }

    private func close(_ c: [String: Any]) -> [String: Any] {
        guard let id = c["app"] as? String, !id.isEmpty else { return ["ok": false, "error": "close <app>"] }
        let app = Hand.app(id)
        app.terminate()
        return ["ok": true, "app": id, "state": app.state.rawValue]
    }

    /// System alerts (SpringBoard's on the iPhone) and the front app's own
    /// alerts, sheets and dialogs — each with the app that shows it.
    private func alertsNow() -> [(app: XCUIApplication, alert: [String: Any])] {
        var apps = [front().app]
        #if os(iOS)
        apps.insert(XCUIApplication(bundleIdentifier: Hand.system), at: 0)
        #else
        // 4238n: the Mac's privacy questions are dialogs of this system process
        if !NSRunningApplication.runningApplications(withBundleIdentifier: Hand.macQuestions).isEmpty {
            apps.insert(Hand.app(Hand.macQuestions), at: 0)
        }
        #endif
        return apps.flatMap { app in walk(app, limit: 0).alerts.map { (app: app, alert: $0) } }
    }

    private func alert(_ c: [String: Any]) -> [String: Any] {
        let now = alertsNow()
        let list = now.map { $0.alert.filter { $0.key != "frames" } }
        guard let want = c["button"] as? String, !want.isEmpty else { return ["ok": true, "alerts": list] }
        for (app, a) in now {
            let buttons = a["buttons"] as? [String] ?? []
            let frames = a["frames"] as? [[Int]] ?? []
            if let i = buttons.firstIndex(where: { Hand.matches($0, want, loose: false) }), i < frames.count {
                let f = frames[i]
                Hand.press(point(app, Double(f[0]) + Double(f[2]) / 2, Double(f[1]) + Double(f[3]) / 2))
                return ["ok": true, "pressed": buttons[i], "alert": a["title"] as? String ?? ""]
            }
        }
        return ["ok": false, "error": "no alert button '\(want)'", "alerts": list]
    }

    private func wait(_ c: [String: Any]) -> [String: Any] {
        let (app, bundle) = target(c)
        guard let label = c["label"] as? String, !label.isEmpty else { return ["ok": false, "error": "wait <label>"] }
        let gone = c["gone"] as? Bool == true
        let until = Date().addingTimeInterval(min(c["secs"] as? Double ?? 20, 120))
        repeat {
            let there = find(label, in: app, nth: 0, placed: false) != nil
            if there != gone { return ["ok": true, "app": bundle] }
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.7))
        } while Date() < until
        return ["ok": false, "app": bundle, "error": gone ? "'\(label)' still there" : notFound(c)]
    }

    private func notFound(_ c: [String: Any]) -> String {
        if let e = pageOff { return "frames \(e)" }
        if let label = c["label"] as? String, !label.isEmpty { return "no element '\(label)' (screen lists what there is)" }
        return "give a label or x y"
    }

    static let interactive: Set<String> = ["button", "field", "secure", "textview", "switch", "toggle",
                                          "link", "cell", "checkbox", "radio", "popup", "menuitem", "slider", "key"]

    static func typeName(_ t: XCUIElement.ElementType) -> String {
        switch t {
        case .button: return "button"
        case .staticText: return "text"
        case .textField: return "field"
        case .secureTextField: return "secure"
        case .textView: return "textview"
        case .searchField: return "field"
        case .link: return "link"
        case .image: return "image"
        case .cell: return "cell"
        case .switch: return "switch"
        case .toggle: return "toggle"
        case .alert: return "alert"
        case .sheet: return "sheet"
        case .dialog: return "dialog"
        case .window: return "window"
        case .webView: return "webview"
        case .navigationBar: return "navbar"
        case .tabBar: return "tabbar"
        case .icon: return "icon"
        case .keyboard: return "keyboard"
        case .key: return "key"
        case .checkBox: return "checkbox"
        case .radioButton: return "radio"
        case .popUpButton: return "popup"
        case .menuItem: return "menuitem"
        case .menuBarItem: return "menubar"
        case .slider: return "slider"
        case .scrollView: return "scroll"
        case .table: return "table"
        case .collectionView: return "collection"
        case .other: return "other"
        default: return "e\(t.rawValue)"
        }
    }
}

/// A small HTTP/1.1 server on Network.framework: POST a JSON command, get a
/// JSON answer, the connection closes. No library (own code only, 3643).
final class HandServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "kz.hand.server")
    private let token: String
    private let jobs: HandQueue

    init(port: UInt16, bind: String, token: String, queue jobs: HandQueue) throws {
        guard let p = NWEndpoint.Port(rawValue: port) else { throw NSError(domain: "kz.hand", code: 1) }
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        if bind == "any" {
            listener = try NWListener(using: params, on: p)
        } else {
            // loopback: iproxy (usbmux) arrives there; the home Wi-Fi does not.
            // 6379: without the cable the Mac comes through the CoreDevice
            // tunnel (devicectl over Wi-Fi, encrypted, the paired Mac only) —
            // its address alone is named, still not the home Wi-Fi
            let host = bind.isEmpty ? "127.0.0.1" : bind
            params.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(host), port: p)
            listener = try NWListener(using: params)
        }
        self.token = token
        self.jobs = jobs
    }

    func start() {
        listener.stateUpdateHandler = { state in
            if case .failed(let e) = state { print("KZHAND listener failed: \(e)") }
        }
        listener.newConnectionHandler = { [weak self] conn in
            guard let self else { return }
            conn.start(queue: self.queue)
            self.read(conn, Data())
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    private func read(_ conn: NWConnection, _ have: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, error in
            guard let self else { return }
            var buf = have
            if let data { buf.append(data) }
            if let request = HandServer.parse(buf) {
                self.answer(conn, request)
            } else if done || error != nil || buf.count > 1_000_000 {
                conn.cancel()
            } else {
                self.read(conn, buf)
            }
        }
    }

    /// The headers and the body once all of it came (Content-Length), else nil.
    static func parse(_ buf: Data) -> (headers: [String: String], body: Data)? {
        guard let end = buf.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let head = String(decoding: buf[..<end.lowerBound], as: UTF8.self)
        var headers: [String: String] = [:]
        for line in head.components(separatedBy: "\r\n").dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let length = Int(headers["content-length"] ?? "0") ?? 0
        let body = buf[end.upperBound...]
        guard body.count >= length else { return nil }
        return (headers, Data(body.prefix(length)))
    }

    private func answer(_ conn: NWConnection, _ request: (headers: [String: String], body: Data)) {
        guard token.isEmpty || request.headers["x-kz-hand"] == token else {
            send(conn, 403, ["ok": false, "error": "wrong or missing X-KZ-Hand token"])
            return
        }
        guard let command = try? JSONSerialization.jsonObject(with: request.body) as? [String: Any] else {
            send(conn, 400, ["ok": false, "error": "the body is no JSON object"])
            return
        }
        jobs.put(command) { [weak self] answer in self?.send(conn, 200, answer) }
    }

    private func send(_ conn: NWConnection, _ status: Int, _ answer: [String: Any]) {
        let body = (try? JSONSerialization.data(withJSONObject: answer)) ?? Data("{\"ok\":false}".utf8)
        var out = Data("HTTP/1.1 \(status) OK\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
        out.append(body)
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }
}
