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
/// data store of its own and no app store, so every run is a new device.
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
        Step(what: "menu", op: ["selector": "[data-app-menu='header']", "click": true]),
        Step(what: "Einstellungen", op: ["text": "Einstellungen", "exact": true, "click": true]),
        Step(what: "Benachrichtigungen", op: ["text": "Benachrichtigungen", "exact": true, "click": true]),
        Step(what: "test card open", op: ["text": "Test-Benachrichtigung", "exact": true, "click": true, "expand": true,
                                          "optional": true, "timeout": 8000]),
        Step(what: "send the test", op: ["selector": "[aria-label='Test-Benachrichtigung an dieses Gerät senden']",
                                         "click": true]),
        Step(what: "test armed", op: ["text": "Test läuft — jetzt Handy sperren", "timeout": 20000]),
        // 3412r: „Senden" asks for the permission (3412d) — a system question the
        // page cannot answer. The app stays in front for 30 s while the job
        // pictures it and a human taps „Erlauben"; the first test arrives in
        // that time with the app open (shown nothing), so a second one goes
        // out for the banner. A second ask stays silent: the answer stands.
        Step(what: "hold: system question, a human taps Erlauben", op: ["pause": 30000]),
        Step(what: "send the test again", op: ["selector": "[aria-label='Test-Benachrichtigung an dieses Gerät senden']",
                                               "click": true, "timeout": 20000]),
        Step(what: "test armed again", op: ["text": "Test läuft — jetzt Handy sperren", "timeout": 20000]),
    ]

    /// A new account at „Ab 18" — level 0 may not add contacts (FSK-0-Mauer).
    private static let adultAccount: [Step] = start + [
        Step(what: "new account", op: ["text": "Neues Konto anlegen", "click": true]),
        Step(what: "level choice", op: ["text": "Was willst du ausprobieren?", "timeout": 60000]),
        Step(what: "level: Ab 18", op: ["text": "Ab 18", "click": true]),
        Step(what: "level: Weiter", op: ["text": "Weiter", "exact": true, "click": true]),
        Step(what: "level refused: way out", op: ["text": "Ohne Änderung weiter", "exact": true, "click": true,
                                                  "optional": true, "timeout": 8000]),
        startPage,
    ]

    /// Chat between two devices (3375cd), the side that hands out its short code
    /// and then waits for the other side's message.
    private static let chatHostBase: [Step] = adultAccount + [
        Step(what: "own AL-ID", op: ["local": "aregoland_al_id", "as": "otherAlId"]),
        Step(what: "menu", op: ["selector": "[data-app-menu='header']", "click": true]),
        Step(what: "QR-Code", op: ["text": "QR-Code", "exact": true, "click": true]),
        Step(what: "short code box", op: ["text": "Kurzcode zum Durchsagen", "exact": true, "click": true, "expand": true]),
        Step(what: "short code", op: ["read": "Kurzcode zum Durchsagen", "as": "contactCode", "timeout": 60000]),
        Step(what: "back", op: ["selector": "[aria-label='Zurück']", "click": true]),
        Step(what: "Menschen", op: ["selector": "[data-testid=dashboard-tile-menschen]", "click": true]),
        Step(what: "the other side in the list", op: ["input": "alId", "exact": true, "click": true, "timeout": 240000]),
        Step(what: "write", op: ["field": "Nachricht...", "value": "Hallo von Aregoland 3375 (Mac)"]),
        Step(what: "send", op: ["selector": "[aria-label='Senden']", "click": true]),
        Step(what: "own message shown", op: ["text": "Hallo von Aregoland 3375 (Mac)", "timeout": 15000]),
        Step(what: "reply arrived", op: ["text": "Antwort vom iPhone 3375", "timeout": 120000]),
    ]

    static let chatHost: [Step] = chatHostBase + [
        Step(what: "photo to the other side", op: ["file": "input[type=file][accept^='image/*']"]),
        Step(what: "chat after both photos", op: ["dump": true, "wait": 90000]),
        Step(what: "photo arrived", op: ["selector": "img[src^='blob:'],img[src^='data:image']", "optional": true, "timeout": 5000]),
    ]

    /// The side that types the short code in and writes the message.
    private static let chatGuestBase: [Step] = adultAccount + [
        Step(what: "Menschen", op: ["selector": "[data-testid=dashboard-tile-menschen]", "click": true]),
        Step(what: "Menschen einstellen", op: ["selector": "[aria-label='Menschen einstellen']", "click": true]),
        Step(what: "Kontakt hinzufügen", op: ["selector": "[data-add-contact]", "click": true]),
        Step(what: "type the short code", op: ["field": "Kurzcode", "input": "contactCode", "timeout": 240000]),
        Step(what: "add", op: ["text": "Kontakt hinzufügen", "exact": true, "button": true, "click": true]),
        Step(what: "added", op: ["text": "Kontakt wurde hinzugefügt", "timeout": 60000]),
        Step(what: "own AL-ID", op: ["local": "aregoland_al_id", "as": "alId"]),
        Step(what: "back to the start page", op: ["selector": "[aria-label='Zurück']", "click": true, "optional": true, "timeout": 5000]),
        Step(what: "Menschen again", op: ["selector": "[data-testid=dashboard-tile-menschen]", "click": true, "optional": true, "timeout": 5000]),
        Step(what: "the other side in the list", op: ["input": "otherAlId", "exact": true, "click": true, "timeout": 120000]),
        Step(what: "message arrived", op: ["text": "Hallo von Aregoland 3375 (Mac)", "timeout": 120000]),
        Step(what: "write", op: ["field": "Nachricht...", "value": "Antwort vom iPhone 3375"]),
        Step(what: "send", op: ["selector": "[aria-label='Senden']", "click": true]),
    ]

    static let chatGuest: [Step] = chatGuestBase + [
        Step(what: "photo", op: ["file": "input[type=file][accept^='image/*']"]),
        Step(what: "chat after both photos", op: ["dump": true, "wait": 90000]),
        Step(what: "photo arrived", op: ["selector": "img[src^='blob:'],img[src^='data:image']", "optional": true, "timeout": 5000]),
    ]

    /// Chat with a device that is not driven here (3426l) — an Android phone a
    /// tester holds: its short code comes from the job (`ios-device drive
    /// chatcode <code>`), the iPhone adds it, opens the one chat it then has,
    /// writes, and waits for an answer that contains „Antwort 3426"; a photo
    /// goes the same way and the chat is read out after a minute.
    static let chatCode: [Step] = adultAccount + [
        Step(what: "Menschen", op: ["selector": "[data-testid=dashboard-tile-menschen]", "click": true]),
        Step(what: "Menschen einstellen", op: ["selector": "[aria-label='Menschen einstellen']", "click": true]),
        Step(what: "Kontakt hinzufügen", op: ["selector": "[data-add-contact]", "click": true]),
        Step(what: "type the short code", op: ["field": "Kurzcode", "input": "contactCode", "timeout": 120000]),
        Step(what: "add", op: ["text": "Kontakt hinzufügen", "exact": true, "button": true, "click": true]),
        Step(what: "added", op: ["text": "Kontakt wurde hinzugefügt", "timeout": 60000]),
        Step(what: "own AL-ID", op: ["local": "aregoland_al_id", "as": "alId"]),
        Step(what: "back to the start page", op: ["selector": "[aria-label='Zurück']", "click": true, "optional": true, "timeout": 5000]),
        Step(what: "Menschen again", op: ["selector": "[data-testid=dashboard-tile-menschen]", "click": true, "optional": true, "timeout": 5000]),
        // a fresh device has this one contact only — its chat, whatever name the other side gave itself
        Step(what: "the chat", op: ["selector": "button[aria-label^='Chat mit ']", "click": true, "timeout": 60000]),
        Step(what: "write", op: ["field": "Nachricht...", "value": "Hallo vom iPhone 3426"]),
        Step(what: "send", op: ["selector": "[aria-label='Senden']", "click": true]),
        Step(what: "own message shown", op: ["text": "Hallo vom iPhone 3426", "timeout": 15000]),
        Step(what: "answer arrived", op: ["text": "Antwort 3426", "timeout": 600000]),
        Step(what: "photo", op: ["file": "input[type=file][accept^='image/*']"]),
        Step(what: "chat after the photos", op: ["dump": true, "wait": 60000]),
        Step(what: "photo arrived", op: ["selector": "img[src^='blob:'],img[src^='data:image']", "optional": true, "timeout": 5000]),
    ]

    /// Files both ways (3435f — diagnose #53/#54 were the 3375cd runs before
    /// 3375de): after the text exchange each side sends a small picture
    /// (~5 KB) and a photo of about 1 MB, waits, reads the chat out and writes
    /// its own diagnose probes — Zustellung, Chat-Versand, Verbindung — into
    /// the log (`KZDIAG`), so the job has both devices' receipts side by side.
    private static let files: [Step] = [
        Step(what: "small picture", op: ["file": "input[type=file][accept^='image/*']", "px": 320, "name": "aregoland-3435-small.png"]),
        Step(what: "pause between the two", op: ["dump": true, "wait": 8000]),
        Step(what: "photo of about 1 MB", op: ["file": "input[type=file][accept^='image/*']", "px": 600, "noise": true, "name": "aregoland-3435-photo.png"]),
        Step(what: "chat after all four files", op: ["dump": true, "wait": 120000]),
        Step(what: "pictures in the chat", op: ["count": "img[src^='blob:'],img[src^='data:image']", "as": "picturesShown"]),
        Step(what: "diagnose probes", op: ["diag": ["delivery", "chat", "connection"]]),
    ]

    static let fileHost: [Step] = chatHostBase + files
    static let fileGuest: [Step] = chatGuestBase + files

    /// A video call between the two (3375cd): the host calls from the chat,
    /// the guest answers in the page, both measure what plays, the host hangs up.
    static let callHost: [Step] = chatHostBase + [
        Step(what: "video call", op: ["selector": "[aria-label='Videoanruf starten']", "click": true]),
        Step(what: "page after the call button", op: ["dump": true, "wait": 6000]),
        Step(what: "streams in the call", op: ["videos": true, "as": "hostMedia", "wait": 30000]),
        Step(what: "hang up", op: ["selector": "[aria-label='Auflegen']", "click": true, "optional": true, "timeout": 10000]),
    ]

    static let callGuest: [Step] = chatGuestBase + [
        Step(what: "page while it rings", op: ["dump": true, "wait": 25000]),
        Step(what: "answer the video call", op: ["selector": "[aria-label='Videoanruf annehmen']", "click": true, "timeout": 60000]),
        Step(what: "streams in the call", op: ["videos": true, "as": "guestMedia", "wait": 15000]),
    ]

    /// Camera and microphone once (3375cd): the system's question stays on the
    /// screen until a person answers it — `apple-permissions` lays it on both
    /// devices and leaves; a later run of the same scenario says at once
    /// whether it was allowed.
    static let permissions: [Step] = [
        Step(what: "camera and microphone", op: ["media": true, "timeout": 86_400_000]),
    ]

    /// 3691: the system questions of the test app on the iPhone — a fresh
    /// install was never asked (a test device has no person who uses a call or
    /// turns the push switch on), so calls stood at the microphone question
    /// and never rang there (calls.notif-permission red). Camera and
    /// microphone first, then notifications; each ask waits for its answer
    /// while `apple-testworld notify` presses „Erlauben" with the iPhone hand.
    /// The notification state comes back as `KZVAL notifState`.
    static let notifAsk: [Step] = [
        Step(what: "camera and microphone", op: ["media": true]),
        Step(what: "ask for notifications", op: ["invoke": "plugin:aregolandnative|request_notification_permission",
                                                 "as": "notifAllowed", "timeout": 180000]),
        Step(what: "notification state", op: ["invoke": "plugin:aregolandnative|notification_permission_state",
                                              "as": "notifState"]),
    ]

    /// 3461ec/3653d: a test device's role, in the test app (target
    /// `AregolandTest`, whose page is dev's) — no `-KZFresh`, so the dev page's
    /// own storage and the role stay for every later start. Dev's page makes its
    /// account (AL-T-…), and the role pick takes `role`; done when the test run
    /// says it runs. Only for a test app that holds no role yet.
    static let testRoles = ["kind", "elternteil", "freund", "grosseltern", "kind2"]
    /// The names the role pick shows (de.json testmode.role.names).
    private static let roleNames = ["kind": "Kind", "elternteil": "Elternteil", "freund": "Freund",
                                    "grosseltern": "Großelternteil", "kind2": "Zweites Kind"]

    /// The level a role's account takes: a level-0 account may not ask anyone
    /// for contact (441i), so the partners would never meet.
    private static func roleLevel(_ role: String) -> String { role.hasPrefix("kind") ? "Ab 12" : "Ab 18 — Erwachsen" }

    static func testWorld(_ role: String) -> [Step] {
        // The account part is optional: a run that stopped after it (or a device
        // whose dev account stands) goes on at the role pick.
        let once: (String, [String: Any]) -> Step = { what, op in
            Step(what: what, op: op.merging(["optional": true, "timeout": 30000]) { given, _ in given })
        }
        return [
            once("dev's page", ["text": "Wähle deine Sprache", "timeout": 90000]),
            Step(what: "shell answer on dev's page", op: ["local": "aregoland_testwelt_fehler", "as": "shellError"]),
            once("language: Weiter", ["text": "Weiter", "exact": true, "click": true]),
            once("welcome", ["text": "Willkommen bei Aregoland", "timeout": 60000]),
            once("privacy ticked", ["text": "Ich habe die Datenschutzerkl", "click": true]),
            once("welcome: Weiter", ["text": "Weiter", "exact": true, "click": true]),
            once("new account", ["text": "Neues Konto anlegen", "click": true]),
            once("level choice", ["text": "Was willst du ausprobieren?", "timeout": 60000]),
            once("level: \(roleLevel(role))", ["text": roleLevel(role), "click": true]),
            once("level: Weiter", ["text": "Weiter", "exact": true, "click": true]),
            once("level refused: way out", ["text": "Ohne Änderung weiter", "exact": true, "click": true, "timeout": 8000]),
            Step(what: "role pick", op: ["text": "Testrolle wählen", "timeout": 90000]),
            Step(what: "take \(role)", op: ["rowOf": roleNames[role] ?? role]),
            // „Läuft jetzt" stands in capitals (CSS), and innerText reads them so — the run's own button instead
            Step(what: "test run", op: ["text": "Anhalten", "exact": true, "button": true, "timeout": 90000]),
        ]
    }

    /// 3461ec: a test device's standing account to its role's level — for the
    /// devices set up before the level step was in `testworld`. From the test
    /// run's account menu: Einstellungen → FSK-Stufe → Deine Stufe → save.
    static func testLevel(_ role: String) -> [Step] {
        [
            Step(what: "menu", op: ["selector": "[data-app-menu='header']", "click": true, "timeout": 90000]),
            Step(what: "Einstellungen", op: ["text": "Einstellungen", "exact": true, "click": true]),
            Step(what: "FSK-Stufe", op: ["text": "FSK-Stufe", "exact": true, "click": true]),
            Step(what: "Deine Stufe", op: ["text": "Deine Stufe", "exact": true, "click": true, "expand": true]),
            Step(what: roleLevel(role), op: ["text": roleLevel(role), "click": true]),
            Step(what: "save", op: ["text": "Speichern", "exact": true, "button": true, "click": true]),
            Step(what: "page after saving", op: ["dump": true, "wait": 4000]),
        ]
    }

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
        "pushtest": pushTest, "notifask": notifAsk,
        "chathost": chatHost, "chatguest": chatGuest, "callhost": callHost, "callguest": callGuest, "chatcode": chatCode,
        "filehost": fileHost, "fileguest": fileGuest,
        // 3375cn: a new account, then the job ends the app and waits for a call push;
        // callring opens the contact gate for strangers first, so the push rings
        "callwait": account,
        "callring": account + [
            Step(what: "gate open for strangers", op: ["invoke": "plugin:aregolandnative|set_call_contacts",
                                                       "args": ["contactsJson": "{\"allowStrangers\":true,\"rooms\":[]}"]]),
        ],
    ].merging(testRoles.map { ("testworld-\($0)", testWorld($0)) }) { kept, _ in kept }
     .merging(testRoles.map { ("testlevel-\($0)", testLevel($0)) }) { kept, _ in kept }

    private static var started = false

    /// A new device: the app store folder goes, and the WebView gets a data
    /// store of its own for this run. A persistent one (`forIdentifier`), not
    /// `.nonPersistent()`: WebKit's in-memory stores refuse Blobs in IndexedDB,
    /// which the file receiver needs (3375de, measured with `probefresh`). The
    /// previous run's store is removed, so they do not pile up.
    static func freshStart(_ config: WKWebViewConfiguration) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: support.appendingPathComponent(AppStore.dirName, isDirectory: true))
        try? FileManager.default.removeItem(at: inputFile) // a value an earlier run was handed
        if #available(iOS 17.0, macOS 14.0, *) {
            let key = "kz.freshStore"
            if let old = UserDefaults.standard.string(forKey: key), let oldId = UUID(uuidString: old) {
                WKWebsiteDataStore.remove(forIdentifier: oldId) { _ in }
            }
            let id = UUID()
            UserDefaults.standard.set(id.uuidString, forKey: key)
            config.websiteDataStore = WKWebsiteDataStore(forIdentifier: id)
            print("KZFRESH new data store (own, persistent), app store emptied")
        } else {
            config.websiteDataStore = .nonPersistent()
            print("KZFRESH new data store (in memory), app store emptied")
        }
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
                    if op["field"] == nil { op["text"] = value } // a text to find, handed over by the other side
                }
                if let ms = op["pause"] as? Int { // a held moment, for what only the job or a human sees (3412r)
                    try? await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000)
                    print("KZSTEP \(index + 1) ok \(step.what)")
                    continue
                }
                let answer = await attempt(webView, op)
                print("KZSTEP \(index + 1) \(answer.result) \(step.what)")
                if let ms = op["settle"] as? Int { try? await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000) }
                if answer.result == "missing" {
                    if op["media"] != nil { print("KZMEDIA \(answer.value)") }
                    finish(webView, "KZDRIVE fail at step \(index + 1) (\(step.what))")
                    return
                }
                if let key = op["as"] as? String { print("KZVAL \(key) \(answer.value)") }
                if op["media"] != nil { print("KZMEDIA \(answer.value)") }
                if op["dump"] != nil { print("KZPAGE \(answer.value)") }
                if op["file"] != nil, !answer.value.isEmpty { print("KZFILE \(op["name"] as? String ?? "picture") \(answer.value) bytes") }
                if op["diag"] != nil {
                    for row in answer.value.split(separator: "\n") { print("KZDIAG \(row.replacingOccurrences(of: "\r", with: " "))") }
                }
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
    /// `videos` reports the video elements of a call and their live tracks;
    /// `expand` clicks a fold-out header only when it is closed; `rowOf` clicks
    /// the button in the row titled exactly so.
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
        if (op.read) return [...document.querySelectorAll('[aria-labelledby],[role=group][aria-label]')].find((el) => shown(el) && named(el).includes(op.read)) || null;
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
    if (op.file) {
        // A picture handed to the page's file input the way the system picker hands it (3375cd).
        const input = document.querySelector(op.file);
        if (!input) return { r: 'missing', v: '' };
        // `px` the width (3:4), `noise` random pixels — a PNG of them does not
        // shrink, 600 px make about 1 MB (3435f).
        const w = op.px || 320, h = Math.round(w * 3 / 4);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const g = canvas.getContext('2d');
        g.fillStyle = '#2f6fdf'; g.fillRect(0, 0, w, h);
        if (op.noise) {
            const img = g.createImageData(w, h);
            for (let at = 0; at < img.data.length; at += 65536) crypto.getRandomValues(img.data.subarray(at, Math.min(at + 65536, img.data.length)));
            for (let a = 3; a < img.data.length; a += 4) img.data[a] = 255;
            g.putImageData(img, 0, 0);
        }
        g.fillStyle = '#ffffff'; g.font = 'bold 40px sans-serif'; g.fillText('3375cd', 70, 135);
        const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], op.name || 'aregoland-3375cd.png', { type: 'image/png' }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await pause(1500);
        return { r: 'ok', v: String(blob.size) };
    }
    if (op.count) return { r: 'ok', v: String(document.querySelectorAll(op.count).length) };
    if (op.diag) {
        // The probes' own record (`aregoland_diag_<probe>`, written 250 ms after
        // each line) — one row per entry, the way the report reads (3435f).
        await pause(1000);
        const two = (n, l = 2) => String(n).padStart(l, '0');
        const rows = [];
        for (const probe of op.diag) {
            let list = [];
            try { list = JSON.parse(localStorage.getItem('aregoland_diag_' + probe) || '[]'); } catch (e) { list = []; }
            for (const e of list.slice(-120)) {
                const d = new Date(e.t);
                rows.push(probe + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) + '.' + two(d.getMilliseconds(), 3)
                    + ' ' + String(e.ev || '') + (e.d ? '  ' + String(e.d) : ''));
            }
        }
        return { r: 'ok', v: rows.join('\\n') };
    }
    if (op.local) return { r: 'ok', v: localStorage.getItem(op.local) || '' };
    if (op.videos) {
        // What plays in the call: video elements with a live stream, their tracks.
        await pause(op.wait || 0);
        const vids = [...document.querySelectorAll('video')];
        const rows = vids.map((v) => {
            const tracks = v.srcObject && v.srcObject.getTracks ? v.srcObject.getTracks() : [];
            return { playing: v.readyState >= 2 && !v.paused, w: v.videoWidth, h: v.videoHeight,
                     video: tracks.filter((t) => t.kind === 'video' && t.readyState === 'live').length,
                     audio: tracks.filter((t) => t.kind === 'audio' && t.readyState === 'live').length };
        });
        return { r: 'ok', v: JSON.stringify(rows) };
    }
    if (op.dump) {
        await pause(op.wait || 0);
        return { r: 'ok', v: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 900) };
    }
    if (op.invoke && op.fire) {
        window.__TAURI_INTERNALS__.invoke(op.invoke, op.args || {}).catch(() => {});
        return { r: 'ok', v: '' };
    }
    if (op.invoke) {
        try {
            const out = await window.__TAURI_INTERNALS__.invoke(op.invoke, op.args || {});
            return { r: 'ok', v: out == null ? '' : typeof out === 'string' ? out : JSON.stringify(out) };
        }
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
        if (op.rowOf) {
            // the button of the row whose title is exactly `rowOf` (the role pick's „Übernehmen", 3461ec)
            const title = [...document.body.querySelectorAll('*')].find((t) => t.children.length === 0 && shown(t) && (t.textContent || '').trim() === op.rowOf);
            let row = title;
            while (row && !row.querySelector('button')) row = row.parentElement;
            const button = row && row.querySelector('button');
            if (button && !button.disabled) { button.click(); await pause(400); return { r: 'ok', v: '' }; }
            await pause(250);
            continue;
        }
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
