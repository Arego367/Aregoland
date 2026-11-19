#if os(iOS)
import Network
import ReplayKit
import Security
import UIKit

/// 5060: screen share in calls on the iPhone app (cards 4.135 / 6.25 / 11.12).
///
/// WKWebView has no `getDisplayMedia`, so the shell captures the screen itself
/// — the whole screen, across apps, through a ReplayKit broadcast — and hands
/// the page the pictures; the page turns them into the call's screen track
/// (src/app/lib/screen-capture.ts, `streamFromFrames` — the same commands as
/// the Android shell's ScreenCapture.kt, so the page has one way for both).
///
///   `screen_capture_start` → a loopback listener (127.0.0.1, a free port) and
///     a one-time token, both into the shared keychain group
///     (NotifShared.screenLink) → the system's own broadcast sheet, opened
///     through RPSystemBroadcastPickerView with our extension preselected →
///     the person taps „Übertragung starten" → the extension
///     (AregolandBroadcast/SampleHandler.swift) connects and shows the token →
///     the answer `{token, width, height}`. The sheet closed without a start
///     is the person's no: refused with [cancelled].
///   `screen_capture_frame {token, after}` — the next picture newer than
///     number `after` as `{n, jpegB64}`, null when none came within [waitSeconds].
///     A token that is not the running share's is refused with [ended]: the
///     page ends the track.
///   `screen_capture_stop` — the share ends: the line to the extension
///     closes, and the extension ends the broadcast. The system's own stop
///     (the red status bar, Control Center) closes the line from the other
///     side and ends the share the same way. A new page document ends it too.
///
/// Only the page holds the token: it comes in the answer to its own command,
/// through the bridge only the app's page has (IpcHandler). A connection that
/// does not show the waiting share's token is dropped. The pictures stay on
/// the phone; what leaves it is the call's own encrypted video track, as with
/// the camera. Nothing is stored — one picture in memory; the keychain entry
/// goes when the share ends. The share keeps running while the app is in the
/// background: the call's audio session holds the app awake (voip/audio modes).
final class ScreenCapture {

    static let shared = ScreenCapture()

    /// The refusal the page reads as „the person said no" (screen-capture.ts).
    static let cancelled = "screen_capture_cancelled"
    /// The refusal for a share that is not (or no longer) running.
    static let ended = "screen_capture_ended"

    private static let maxSide: CGFloat = 1280
    private static let waitSeconds = 1.0
    /// The longest message the extension may send (a JPEG of at most 1280 px).
    private static let maxMessage = 8 * 1024 * 1024
    /// After the sheet closed, this long for the extension to come (its countdown is 3 s).
    private static let graceSeconds = 10.0
    /// The broadcast runs (isCaptured): this long for the extension to connect.
    private static let connectSeconds = 15.0
    /// No sheet was ever seen: this long before the wait counts as the person's no.
    private static let unseenSheetSeconds = 30.0

    private let queue = DispatchQueue(label: "eu.aregoland.screen-capture")

    // ── The running share — guarded by [lock] ──────────────────────────────
    private let lock = NSLock()
    private var token: String?
    private var frame: Data?
    private var frameNo: Int64 = 0
    /// 5060h: why the last share ended, for the page's refusal (content-free).
    private var endReason: String?

    // ── [queue] only ─────────────────────────────────────────────────────────
    private var listener: NWListener?
    private var line: NWConnection?
    private var waitingToken: String?
    private var waiter: CheckedContinuation<Void, Error>?

    var isRunning: Bool { lock.withLock { token != nil } }

    // MARK: start

    func start() async throws -> [String: Any] {
        if let running = lock.withLock({ token }) { return answer(running) }
        let newToken = Self.newToken()
        _ = NotifShared.takeScreenEnd() // a reason of an earlier broadcast is not this one's
        let port = try await openListener(for: newToken)
        NotifShared.saveScreenLink(port: port, token: newToken)
        do {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                queue.async {
                    if self.waitingToken == newToken && self.waiter == nil { self.waiter = c }
                    else { c.resume(throwing: CommandError(Self.cancelled)) }
                }
                Task { @MainActor in await self.showSheet(for: newToken) }
            }
        } catch {
            queue.async { if self.waitingToken == newToken { self.stopNow() } }
            throw error
        }
        print("AregoScreen start")
        return answer(newToken)
    }

    /// A fresh listener on the loopback for the share [shareToken]; its port.
    private func openListener(for shareToken: String) async throws -> UInt16 {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<UInt16, Error>) in
            queue.async {
                self.stopNow()
                let params = NWParameters.tcp
                params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
                params.acceptLocalOnly = true
                let l: NWListener
                do { l = try NWListener(using: params) } catch {
                    c.resume(throwing: CommandError("screen_capture_failed"))
                    return
                }
                self.listener = l
                self.waitingToken = shareToken
                var answered = false
                l.stateUpdateHandler = { [weak l] state in
                    switch state {
                    case .ready:
                        guard !answered else { break }
                        answered = true
                        if let port = l?.port?.rawValue { c.resume(returning: port) }
                        else { c.resume(throwing: CommandError("screen_capture_failed")) }
                    case .failed, .cancelled:
                        if !answered { answered = true; c.resume(throwing: CommandError("screen_capture_failed")) }
                    default:
                        break
                    }
                }
                l.newConnectionHandler = { [weak self, weak l] conn in
                    guard let self, let l else { conn.cancel(); return }
                    self.accept(conn, from: l)
                }
                l.start(queue: self.queue)
            }
        }
    }

    /// The system's broadcast sheet; watches it until the extension came, or
    /// the sheet closed without it (the person's no).
    @MainActor
    private func showSheet(for shareToken: String) async {
        guard let window = Self.keyWindow() else { giveUp(shareToken, Self.cancelled); return }
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        picker.preferredExtension = (Bundle.main.bundleIdentifier ?? "") + ".broadcast"
        picker.showsMicrophoneButton = false
        picker.alpha = 0.02
        window.addSubview(picker)
        defer { picker.removeFromSuperview() }
        let before = Self.topPresented(window)
        let windowsBefore = Set(Self.allWindows().map { ObjectIdentifier($0) })
        for case let button as UIButton in picker.subviews { button.sendActions(for: .allTouchEvents) }

        let startedAt = Date()
        var sawSheet = false
        var closedAt: Date?
        var capturedAt: Date?
        print("AregoScreen sheet asked, presented before: \(before != nil)")
        while true {
            try? await Task.sleep(nanoseconds: 300_000_000)
            let state = await withCheckedContinuation { (c: CheckedContinuation<(waiting: Bool, running: Bool), Never>) in
                queue.async { c.resume(returning: (self.waitingToken == shareToken, self.lock.withLock { self.token } == shareToken)) }
            }
            if state.running {
                // 5060as: iOS keeps the picker's status sheet („Bildschirmfreigabe … Teilen
                // stoppen") open after the start; the person's first tap on „Teilen beenden"
                // only closed it. The broadcast runs now — the sheet goes by itself.
                Self.closeSheet(window, before: before, windowsBefore: windowsBefore)
                return
            }
            if !state.waiting { return }
            // 5060h: the sheet is not always a presented controller of our own
            // window — any presented controller, another window or the app not
            // active counts as „open"; the broadcast itself shows as isCaptured.
            let open = Self.sheetOpen(window, before: before)
            if open {
                if !sawSheet { print("AregoScreen sheet seen") }
                sawSheet = true
                closedAt = nil
            } else if sawSheet, closedAt == nil {
                closedAt = Date()
                print("AregoScreen sheet closed")
            }
            if UIScreen.main.isCaptured, capturedAt == nil {
                capturedAt = Date()
                print("AregoScreen captured")
            }
            let now = Date()
            if let capturedAt {
                // The broadcast runs: the extension must come soon.
                if now.timeIntervalSince(capturedAt) > Self.connectSeconds {
                    giveUp(shareToken, "screen_capture_failed: extension did not connect"); return
                }
                continue
            }
            if let closedAt, now.timeIntervalSince(closedAt) > Self.graceSeconds { giveUp(shareToken, Self.cancelled); return }
            // Never saw the sheet: no early end — the person may still be in it.
            if !sawSheet, now.timeIntervalSince(startedAt) > Self.unseenSheetSeconds {
                giveUp(shareToken, Self.cancelled); return
            }
            if now.timeIntervalSince(startedAt) > 180 { giveUp(shareToken, Self.cancelled); return }
        }
    }

    /// 5060as: dismisses what the picker presented on top of our window (and on
    /// any other window of ours) once the broadcast runs — never what stood before.
    @MainActor
    private static func closeSheet(_ window: UIWindow, before: UIViewController?, windowsBefore: Set<ObjectIdentifier>) {
        if let top = topPresented(window), top !== before {
            let base = before ?? window.rootViewController
            print("AregoScreen sheet closed by app")
            base?.dismiss(animated: true)
        }
        // A window the picker opened for its sheet — only windows that came after the tap.
        for other in allWindows() where other !== window && !windowsBefore.contains(ObjectIdentifier(other)) {
            other.rootViewController?.presentedViewController?.dismiss(animated: true)
        }
    }

    @MainActor
    private static func allWindows() -> [UIWindow] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
    }

    @MainActor
    private static func sheetOpen(_ window: UIWindow, before: UIViewController?) -> Bool {
        if topPresented(window) !== before { return true }
        if UIApplication.shared.applicationState != .active { return true }
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        if windows.contains(where: { $0 !== window && !$0.isHidden && $0.rootViewController?.presentedViewController != nil }) { return true }
        if let key = windows.first(where: { $0.isKeyWindow }), key !== window { return true }
        return false
    }

    private func giveUp(_ shareToken: String, _ reason: String) {
        queue.async {
            guard self.waitingToken == shareToken else { return }
            let w = self.waiter
            self.waiter = nil
            self.stopNow()
            // 5060h: the extension's own reason, when it came and ended — into the
            // refusal, which the call screen writes to the call diagnostics.
            var full = reason
            if let ext = NotifShared.takeScreenEnd() { full += " (extension: \(ext))" }
            print("AregoScreen give up: \(full)")
            w?.resume(throwing: CommandError(full))
        }
    }

    // MARK: the line from the extension ([queue])

    private func accept(_ conn: NWConnection, from l: NWListener) {
        guard l === listener, waitingToken != nil, line == nil else { conn.cancel(); return }
        conn.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled:
                self?.queue.async { if self?.line === conn { self?.stopNow(Self.lineEnded()) } }
            default:
                break
            }
        }
        conn.start(queue: queue)
        // The token first, within 5 s — or the connection is not ours.
        queue.asyncAfter(deadline: .now() + 5) { [weak self] in if self?.line !== conn { conn.cancel() } }
        readMessage(conn) { [weak self] first in
            guard let self, let first, let expected = self.waitingToken, self.line == nil,
                  Self.same(first, Data(expected.utf8)) else {
                print("AregoScreen connection refused (no or wrong token, \(first?.count ?? -1) bytes)")
                conn.cancel()
                return
            }
            print("AregoScreen extension connected")
            self.line = conn
            self.waitingToken = nil
            self.lock.withLock {
                self.endReason = nil
                self.token = expected
                self.frame = nil
                self.frameNo = 0
            }
            let w = self.waiter
            self.waiter = nil
            w?.resume()
            self.readFrames(conn)
        }
    }

    private func readFrames(_ conn: NWConnection) {
        readMessage(conn) { [weak self] picture in
            guard let self, self.line === conn else { return }
            guard let picture else { self.stopNow(Self.lineEnded()); return }
            self.lock.withLock {
                self.frame = picture
                self.frameNo += 1
            }
            self.readFrames(conn)
        }
    }

    /// One message: 4 bytes of length (big-endian), then the bytes; nil when the line ended.
    private func readMessage(_ conn: NWConnection, _ done: @escaping (Data?) -> Void) {
        conn.receive(minimumIncompleteLength: 4, maximumLength: 4) { head, _, _, error in
            guard error == nil, let head, head.count == 4 else { done(nil); return }
            let length = head.reduce(0) { ($0 << 8) | Int($1) }
            guard length > 0, length <= Self.maxMessage else { done(nil); return }
            conn.receive(minimumIncompleteLength: length, maximumLength: length) { body, _, _, error in
                guard error == nil, let body, body.count == length else { done(nil); return }
                done(body)
            }
        }
    }

    // MARK: frames, stop

    func frame(token asked: String, after: Int64) async throws -> [String: Any]? {
        let deadline = Date().addingTimeInterval(Self.waitSeconds)
        while true {
            let (running, picture, n, why) = lock.withLock { (token, frame, frameNo, endReason) }
            guard let running, running == asked else { throw CommandError(Self.ended + (why.map { " " + $0 } ?? "")) }
            if let picture, n > after { return ["n": n, "jpegB64": picture.base64EncodedString()] }
            if Date() >= deadline { return nil }
            try? await Task.sleep(nanoseconds: 40_000_000)
        }
    }

    /// `screen_capture_stop` — only the running share's token ends it.
    func stop(token asked: String) {
        queue.async { if self.lock.withLock({ self.token }) == asked { self.stopNow() } }
    }

    /// A new page document: what the old page shared ends.
    func stopAll() {
        queue.async { self.stopNow() }
    }

    /// On [queue]. [why]: what ended a running share (into the page's refusal).
    private func stopNow(_ why: String? = nil) {
        let had = lock.withLock { () -> Bool in
            let was = token != nil
            if was { endReason = why }
            token = nil
            frame = nil
            return was
        }
        line?.cancel()
        line = nil
        listener?.cancel()
        listener = nil
        waitingToken = nil
        if let w = waiter { waiter = nil; w.resume(throwing: CommandError(Self.cancelled)) }
        NotifShared.clearScreenLink()
        if had { print("AregoScreen stop \(why ?? "by page")") }
    }

    // MARK: helpers

    /// The line from the extension ended: its own reason, if it gave one.
    private static func lineEnded() -> String {
        // The extension writes its reason just before it closes; give it a moment.
        if let ext = NotifShared.takeScreenEnd() { return "extension: \(ext)" }
        Thread.sleep(forTimeInterval: 0.2)
        return NotifShared.takeScreenEnd().map { "extension: \($0)" } ?? "line closed"
    }

    private func answer(_ t: String) -> [String: Any] {
        let size = Self.captureSize()
        return ["token": t, "width": size.width, "height": size.height]
    }

    /// The screen's own size, the long side cut to [maxSide], even sides.
    private static func captureSize() -> (width: Int, height: Int) {
        let bounds = UIScreen.main.nativeBounds
        let scale = min(1, maxSide / max(bounds.width, bounds.height, 1))
        let w = max(2, Int(bounds.width * scale) & ~1)
        let h = max(2, Int(bounds.height * scale) & ~1)
        return (w, h)
    }

    private static func newToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    /// Constant time — the token is compared without telling how much matched.
    private static func same(_ a: Data, _ b: Data) -> Bool {
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for (x, y) in zip(a, b) { diff |= x ^ y }
        return diff == 0
    }

    @MainActor
    private static func keyWindow() -> UIWindow? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        return windows.first { $0.isKeyWindow } ?? windows.first
    }

    @MainActor
    private static func topPresented(_ window: UIWindow) -> UIViewController? {
        var top = window.rootViewController?.presentedViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}
#endif
