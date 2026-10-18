#if DEBUG
import WebKit

/// The page driver of the device checks (cover sheet 3375cc) — Debug builds
/// only, started with `-KZDrive <scenario>`. The iPhone's UI-test automation
/// mode does not come up over ssh, so the page is driven from inside: one step
/// at a time, found by its visible German text (the app is started fresh, so
/// the language choice comes first), each step's answer printed as
/// `KZSTEP <n> ok|skipped|missing <what>` for the device console, and the end
/// as `KZDRIVE ok|fail …` — printed and laid over the page as one line, which
/// the Mac's UI test reads (DriveTests). `-KZFresh YES` starts with an empty
/// in-memory data store and no app store, so every run is a new device.
enum DebugDriver {
    struct Step {
        let what: String
        let op: [String: Any]
    }

    static var scenario: String? {
        let args = ProcessInfo.processInfo.arguments
        guard let at = args.firstIndex(of: "-KZDrive"), at + 1 < args.count else { return nil }
        return args[at + 1]
    }

    static var fresh: Bool { ProcessInfo.processInfo.arguments.contains("-KZFresh") }

    /// A new account on this device: language, welcome, privacy, the level choice, the start page.
    static let account: [Step] = start + [
        Step(what: "new account", op: ["text": "Neues Konto anlegen", "click": true]),
        Step(what: "level choice", op: ["text": "Was willst du ausprobieren?", "timeout": 60000]),
        Step(what: "level: Weiter", op: ["text": "Weiter", "exact": true, "click": true]),
        Step(what: "level refused: way out", op: ["text": "Ohne Änderung weiter", "exact": true, "click": true,
                                                  "optional": true, "timeout": 8000]),
        startPage,
    ]

    /// Pairing, the existing device (3375cc): a new account, then Wolke →
    /// Geräte → „Gerät verbinden" with the joining device's code pasted in;
    /// the short code it shows goes back to the joining device.
    static let pairHost: [Step] = account + [
        Step(what: "Wolke", op: ["selector": "[data-testid=dashboard-tile-cloud]", "click": true]),
        Step(what: "Geräte", op: ["selector": "[aria-label='Geräte öffnen']", "click": true]),
        Step(what: "paste instead of scan", op: ["text": "Code einfügen statt scannen", "exact": true, "click": true]),
        Step(what: "paste the new device's code", op: ["field": "Code hier einfügen", "input": "deviceCode"]),
        Step(what: "Gerät verbinden", op: ["text": "Gerät verbinden", "exact": true, "button": true, "click": true]),
        Step(what: "short code", op: ["read": "Code am neuen Gerät eintippen", "as": "pairCode", "timeout": 60000]),
        Step(what: "connected", op: ["text": "Gerät verbunden.", "timeout": 180000]),
    ]

    /// Pairing, the joining device (3375cc): „Vorhandenes Konto hinzufügen",
    /// its code out, the existing device's short code in, the start page.
    static let pairJoin: [Step] = start + [
        Step(what: "existing account", op: ["text": "Vorhandenes Konto hinzufügen", "click": true]),
        Step(what: "this device's code", op: ["read": "Der Code dieses Geräts", "as": "deviceCode", "timeout": 60000]),
        Step(what: "type the short code", op: ["field": "Code vom anderen Gerät", "input": "pairCode", "timeout": 240000]),
        Step(what: "Verbinden", op: ["text": "Verbinden", "exact": true, "button": true, "click": true]),
        Step(what: "restore: nothing", op: ["text": "Nichts zurückholen", "exact": true, "click": true,
                                            "optional": true, "timeout": 60000]),
        startPage,
    ]

    /// The notification test (3375ab): a new account — which registers its
    /// APNs token on the way — then Einstellungen → Benachrichtigungen → the
    /// test; done when the page says the test is armed. The job then puts the
    /// app in the background so the notification can show.
    static let pushTest: [Step] = account + [
        Step(what: "menu", op: ["selector": "[aria-label='Menü']", "click": true]),
        Step(what: "Einstellungen", op: ["text": "Einstellungen", "exact": true, "click": true]),
        Step(what: "Benachrichtigungen", op: ["text": "Benachrichtigungen", "exact": true, "click": true]),
        Step(what: "test card open", op: ["text": "Test-Benachrichtigung", "exact": true, "click": true, "expand": true,
                                          "optional": true, "timeout": 8000]),
        Step(what: "send the test", op: ["selector": "[aria-label='Test-Benachrichtigung an dieses Gerät senden']",
                                         "click": true]),
        Step(what: "test armed", op: ["text": "Test läuft — jetzt Handy sperren", "timeout": 20000]),
    ]

    /// Camera and microphone once (3375cd): the system's question stays on the
    /// screen until a person answers it — `apple-permissions` lays it on both
    /// devices and leaves; a later run of the same scenario says at once
    /// whether it was allowed.
    static let permissions: [Step] = [
        Step(what: "camera and microphone", op: ["media": true, "timeout": 86_400_000]),
    ]

    private static let start: [Step] = [
        Step(what: "language choice", op: ["text": "Wähle deine Sprache"]),
        Step(what: "language: Weiter", op: ["text": "Weiter", "exact": true, "click": true]),
        Step(what: "welcome", op: ["text": "Willkommen bei Aregoland", "timeout": 60000]),
        Step(what: "privacy ticked", op: ["text": "Ich habe die Datenschutzerkl", "click": true]),
        Step(what: "welcome: Weiter", op: ["text": "Weiter", "exact": true, "click": true]),
    ]

    private static let startPage =
        Step(what: "start page", op: ["selector": "[data-testid=dashboard-tile-menschen]", "timeout": 60000])

    static let scenarios: [String: [Step]] = [
        "account": account, "pairhost": pairHost, "pairjoin": pairJoin, "permissions": permissions,
        "pushtest": pushTest,
        // 3375cn: a new account, then the job ends the app and waits for a call push;
        // callring opens the contact gate for strangers first, so the push rings
        "callwait": account,
        "callring": account + [
            Step(what: "gate open for strangers", op: ["invoke": "plugin:aregolandnative|set_call_contacts",
                                                       "args": ["contactsJson": "{\"allowStrangers\":true,\"rooms\":[]}"]]),
        ],
    ]

    private static var started = false

    /// A new device: the app store folder goes, and the WebView gets a data
    /// store of its own that lives only as long as this run (no wipe of the
    /// stored one — on the Mac that never came back, 3375cc).
    static func freshStart(_ config: WKWebViewConfiguration) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: support.appendingPathComponent(AppStore.dirName, isDirectory: true))
        try? FileManager.default.removeItem(at: inputFile) // a value an earlier run was handed
        config.websiteDataStore = .nonPersistent()
        print("KZFRESH new data store, app store emptied")
    }

    static func run(in webView: WKWebView) {
        guard !started, let name = scenario else { return }
        started = true
        guard let steps = scenarios[name] else {
            finish(webView, "KZDRIVE fail unknown scenario \(name)")
            return
        }
        Task { @MainActor in
            for (index, step) in steps.enumerated() {
                var op = step.op
                if let key = op["input"] as? String {
                    guard let value = await input(key, timeout: (op["timeout"] as? Int) ?? 240000) else {
                        print("KZSTEP \(index + 1) missing \(step.what) (no \(key) handed in)")
                        finish(webView, "KZDRIVE fail at step \(index + 1) (\(step.what))")
                        return
                    }
                    op["value"] = value
                }
                let answer = await attempt(webView, op)
                print("KZSTEP \(index + 1) \(answer.result) \(step.what)")
                if answer.result == "missing" {
                    if op["media"] != nil { print("KZMEDIA \(answer.value)") }
                    finish(webView, "KZDRIVE fail at step \(index + 1) (\(step.what))")
                    return
                }
                if let key = op["as"] as? String { print("KZVAL \(key) \(answer.value)") }
                if op["media"] != nil { print("KZMEDIA \(answer.value)") }
            }
            let id = (try? await webView.callAsyncJavaScript(
                "return localStorage.getItem('aregoland_al_id') || ''", arguments: [:], in: nil, contentWorld: .page)) as? String
            // the internal device id — for a job that sends this device a push (3375cn)
            let device = (try? await webView.callAsyncJavaScript(
                "try { return JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId || '' } catch (e) { return '' }",
                arguments: [:], in: nil, contentWorld: .page)) as? String
            if let device, !device.isEmpty { print("KZVAL deviceId \(device)") }
            if name == "callwait" || name == "callring" { try? await Task.sleep(nanoseconds: 20_000_000_000) } // the registrations run after the start page
            let registered = (try? await webView.callAsyncJavaScript(
                "return JSON.stringify(window.__kzPushRegister || [])", arguments: [:], in: nil, contentWorld: .page)) as? String
            print("KZVAL pushRegister \(registered ?? "?")")
            finish(webView, "KZDRIVE ok \(name) \(id ?? "")")
        }
    }

    /// A value the job hands in while the scenario runs (the other device's
    /// code): on the iPhone a file the job copies into the app's Documents
    /// (`devicectl device copy to`), on the Mac — whose container a job may not
    /// write — the job's own address on 127.0.0.1:47391. Both carry
    /// `{"<key>": "<value>"}`.
    private static var inputFile: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("kz-input.json")
    }

    @MainActor
    private static func input(_ key: String, timeout: Int) async -> String? {
        let deadline = Date().addingTimeInterval(Double(timeout) / 1000)
        while Date() < deadline {
            var data = try? Data(contentsOf: inputFile)
            #if os(macOS)
            if data == nil { data = try? await URLSession.shared.data(from: URL(string: "http://127.0.0.1:47391/kz-input.json")!).0 }
            #endif
            if let data, let map = try? JSONSerialization.jsonObject(with: data) as? [String: String],
               let value = map[key], !value.isEmpty {
                return value
            }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
        return nil
    }

    /// One step; a page that reloads under it (the language choice does) is tried again.
    @MainActor
    private static func attempt(_ webView: WKWebView, _ op: [String: Any]) async -> (result: String, value: String) {
        for _ in 0..<5 {
            do {
                let raw = try await webView.callAsyncJavaScript(stepScript, arguments: ["op": op], in: nil, contentWorld: .page)
                let answer = raw as? [String: Any]
                return (answer?["r"] as? String ?? "missing", answer?["v"] as? String ?? "")
            } catch {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
        return ("missing", "")
    }

    private static func finish(_ webView: WKWebView, _ line: String) {
        if line.hasPrefix("KZDRIVE fail") {
            // what the page showed when the step was not found — one line, for the log
            webView.callAsyncJavaScript("return (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 800)",
                                        arguments: [:], in: nil, in: .page) { result in
                if case .success(let text) = result { print("KZPAGE \(text as? String ?? "")") }
                print(line)
            }
        } else {
            print(line)
        }
        let js = """
        const line = document.createElement('div');
        line.setAttribute('role', 'status');
        line.textContent = text;
        line.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#fff;color:#000;font:11px monospace;padding:6px';
        document.body.appendChild(line);
        """
        webView.callAsyncJavaScript(js, arguments: ["text": line], in: nil, in: .page, completionHandler: nil)
    }

    /// Waits for the element and does the step's one thing with it: a visible
    /// text (`exact`, `button` = inside a button only) or a `selector` —
    /// waited for or clicked; a `field` (its label, aria-label or placeholder)
    /// filled with `value` the way React sees typing; a `read` box (the label
    /// it is named by) read out; `media` asks for camera and microphone;
    /// `expand` clicks a fold-out header only when it is closed.
    private static let stepScript = """
    const deadline = Date.now() + (op.timeout || 30000);
    const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const named = (el) => [
        ...(el.labels ? [...el.labels].map((l) => l.innerText) : []),
        el.getAttribute('aria-label') || '', el.getAttribute('placeholder') || '',
        ...(el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.innerText || ''),
    ].join(' ');
    const find = () => {
        if (op.selector) {
            const el = document.querySelector(op.selector);
            return el && shown(el) ? el : null;
        }
        if (op.field) return [...document.querySelectorAll('input,textarea')].find((el) => shown(el) && !el.disabled && named(el).includes(op.field)) || null;
        if (op.read) return [...document.querySelectorAll('[aria-labelledby]')].find((el) => shown(el) && named(el).includes(op.read)) || null;
        let best = null;
        for (const el of document.body.querySelectorAll('*')) {
            const text = (el.innerText || '').trim();
            if (!(op.exact ? text === op.text : text.includes(op.text)) || !shown(el)) continue;
            if (op.button && !el.closest('button')) continue;
            if (!best || best.contains(el)) best = el;
        }
        return best;
    };
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    if (op.invoke) {
        try { await window.__TAURI_INTERNALS__.invoke(op.invoke, op.args || {}); return { r: 'ok', v: '' }; }
        catch (e) { return { r: 'missing', v: String(e) }; }
    }
    if (op.media) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
            stream.getTracks().forEach((track) => track.stop());
            return { r: 'ok', v: 'granted' };
        } catch (e) {
            return { r: 'missing', v: String(e && e.name) };
        }
    }
    while (Date.now() < deadline) {
        const el = find();
        if (el && op.field) {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            el.focus();
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, op.value);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            await pause(400);
            return { r: 'ok', v: '' };
        }
        if (el && op.read) {
            const value = ((el.querySelector('span[aria-hidden="true"]') || el).textContent || '').trim();
            if (value) return { r: 'ok', v: value };
        }
        const target = el && !op.read && (el.closest('button,[role=button],[role=radio],[role=menuitem],a,label,input') || el);
        if (target && !(op.click && target.disabled)) {
            if (op.click && !(op.expand && target.getAttribute('aria-expanded') === 'true')) {
                // A menu trigger (Radix) opens on pointerdown, not on click.
                if (target.hasAttribute('aria-haspopup')) {
                    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
                } else {
                    target.click();
                }
            }
            await pause(400);
            return { r: 'ok', v: '' };
        }
        await pause(250);
    }
    return { r: op.optional ? 'skipped' : 'missing', v: '' };
    """
}
#endif
