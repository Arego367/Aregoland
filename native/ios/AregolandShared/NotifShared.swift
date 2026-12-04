#if os(iOS)
import CryptoKit
import Foundation

/// What the iPhone app and its notification extension share (cover sheet
/// 3375ac) — through a shared keychain group, because the extension runs in a
/// process of its own while the app is closed. The counterpart of the Android plugin's
/// PushTokenStore (wake key), NotifTextsStore, QuietHoursStore,
/// NotifPrefsStore and WakeSeal: the page hands the same JSON through the same
/// commands (`set_notif_texts`, `set_quiet_hours`, `set_notif_prefs`), and the
/// extension decides from it exactly as AregolandFcmService does.
enum NotifShared {
    /// Not an App Group: the App Store Connect key may not register one (the
    /// build stops with „Authentication failed" when Xcode tries), while the
    /// team's profiles already allow its own keychain groups. The group's full
    /// name (team prefix + `eu.aregoland.shared`) comes from Info.plist
    /// (`AregolandKeychainGroup`, `$(AppIdentifierPrefix)` filled in by the build).
    private static var group: String? {
        Bundle.main.object(forInfoDictionaryKey: "AregolandKeychainGroup") as? String
    }
    private static let service = "eu.aregoland.notif"

    private static func query(_ key: String) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    /// Readable after the first unlock — the extension runs while the iPhone is locked.
    private static func write(_ key: String, _ value: String) {
        let data = Data(value.utf8)
        let found = SecItemUpdate(query(key) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if found == errSecItemNotFound {
            var add = query(key)
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    private static func read(_ key: String) -> String? {
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static let wakeKeyKey = "push.wakeKey"
    private static let textsKey = "notif.texts"
    private static let quietKey = "notif.quietHours"
    private static let prefsKey = "notif.prefs"
    private static let mutedKey = "notif.mutedChats"

    // MARK: the wake key (3407)

    /// 32 random bytes, base64url without padding — made once per install. A
    /// key from before (3375ab kept it in the app's own defaults) moves over,
    /// so the server's copy stays valid.
    static var wakeKey: String {
        if let key = read(wakeKeyKey) { return key }
        if let old = UserDefaults.standard.string(forKey: wakeKeyKey) {
            write(wakeKeyKey, old)
            return old
        }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return "" }
        let key = base64url(Data(bytes))
        write(wakeKeyKey, key)
        return key
    }

    /// Opens the sealed part `s` of a wake-up (signaling-server/wake-seal.js):
    /// AES-256-GCM, nonce ‖ ciphertext ‖ tag, associated data `aregoland-wake-v1`,
    /// the plaintext `{"k":kind,"q":1,"t":1}` padded with spaces.
    static func openSeal(_ sealed: String) -> (kind: String?, quiet: Bool, test: Bool)? {
        guard let keyData = fromBase64url(wakeKey), keyData.count == 32,
              let raw = fromBase64url(sealed), raw.count > 12 + 16 else { return nil }
        do {
            let box = try AES.GCM.SealedBox(combined: raw)
            let plain = try AES.GCM.open(box, using: SymmetricKey(data: keyData),
                                         authenticating: Data("aregoland-wake-v1".utf8))
            guard let text = String(data: plain, encoding: .utf8)?.trimmingCharacters(in: .whitespaces),
                  let inner = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return nil }
            return (inner["k"] as? String, (inner["q"] as? Int) == 1, (inner["t"] as? Int) == 1)
        } catch {
            return nil
        }
    }

    // MARK: what the page hands over

    static func saveTexts(_ json: String) { write(textsKey, json) }
    static func saveQuietHours(_ json: String) { write(quietKey, json) }
    static func savePrefs(_ json: String) { write(prefsKey, json) }
    /// 3495cd: `{"keys":[…]}` — the pair rooms and group ids of the muted chats.
    static func saveMutedChats(_ json: String) { write(mutedKey, json) }

    // MARK: the screen share link (5060)

    private static let screenLinkKey = "screen.link"

    /// 5060: where the broadcast extension hands its pictures — the app's
    /// loopback port and the one-time token of the share it waits for, as
    /// `port:token`. Written by the app just before the system's broadcast
    /// sheet opens, removed when the share ends; never leaves the device.
    static func saveScreenLink(port: UInt16, token: String) { write(screenLinkKey, "\(port):\(token)") }

    static func screenLink() -> (port: UInt16, token: String)? {
        guard let raw = read(screenLinkKey), let colon = raw.firstIndex(of: ":"),
              let port = UInt16(raw[..<colon]) else { return nil }
        let token = String(raw[raw.index(after: colon)...])
        return token.isEmpty ? nil : (port, token)
    }

    static func clearScreenLink() { SecItemDelete(query(screenLinkKey) as CFDictionary) }

    private static let screenEndKey = "screen.end"

    /// 5060h: why the extension ended its last broadcast — a short content-free
    /// code (`no-link`, `connect-failed`, `app-closed` …), read by the app
    /// into the call diagnostics; the extension has no console a check can read.
    static func saveScreenEnd(_ reason: String) { write(screenEndKey, reason) }

    /// The extension's last end reason, once — reading removes it.
    static func takeScreenEnd() -> String? {
        let reason = read(screenEndKey)
        if reason != nil { SecItemDelete(query(screenEndKey) as CFDictionary) }
        return reason
    }

    // MARK: the extension's last decision (5662)

    private static let extDecisionKey = "notif.extDecision"

    /// 5662: what the extension did with the last wake-up — content-free (the
    /// kind, whether the seal opened, shown/silent/dropped/timeout, the time),
    /// kept on this device only so the app can print it on its console at the
    /// next background wake; the extension has no console a check can read.
    static func saveExtDecision(kind: String?, opened: Bool, verdict: String) {
        let at = Int(Date().timeIntervalSince1970)
        write(extDecisionKey, "\(verdict) kind=\(kind ?? "-") seal=\(opened ? "open" : "closed") at=\(at)")
    }

    /// The extension's last decision, or nil when it never noted one.
    static func extDecision() -> String? { read(extDecisionKey) }

    /// The German of notif-text-table.ts — what shows until the page handed its language over.
    private static let german: [String: String] = [
        "wakeup_text_message": "Neue Nachricht",
        "wakeup_text_file": "Neue Datei",
        "wakeup_text_contact": "Neue Kontakt-Anfrage",
        "wakeup_text_calendar": "Neuer Termin",
        "wakeup_text_task": "Neue Aufgabe",
        "wakeup_text_list": "Neuer Listen-Eintrag",
        "wakeup_text_moment": "Neues im Kreis",
        "wakeup_text_space": "Neues aus dem Haus",
        "wakeup_text_family": "Neue Meldung zu deinem Kind",
        "wakeup_text_guardian": "Neue Meldung zu deinem Kind",
        "wakeup_text_reminder": "Erinnerung",
        "wakeup_text_nest": "Dein Nest braucht deine Aufmerksamkeit",
        "wakeup_text_generic": "Es liegt etwas für dich an.",
        "wakeup_test_title": "Test-Benachrichtigung",
        "wakeup_test_body": "Nur ein Test · %1$s",
        "call_incoming_title": "Eingehender Anruf",
        "call_incoming_title_video": "Eingehender Videoanruf",
        "screen_share_stop": "Teilen beenden",
        "screen_share_ended": "Teilen in Aregoland beendet.",
    ]

    static func text(_ key: String) -> String {
        if let raw = read(textsKey),
           let map = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: String],
           let value = map[key], !value.isEmpty {
            return value
        }
        return german[key] ?? german["wakeup_text_generic"]!
    }

    /// The line of a kind, as Android's WakeupNotifier picks it.
    static func line(for kind: String?) -> String {
        guard let kind, german["wakeup_text_\(kind)"] != nil else { return text("wakeup_text_generic") }
        return text("wakeup_text_\(kind)")
    }

    // MARK: the switches (NotifPrefsStore) — each defaults to on

    private static func flag(_ name: String) -> Bool {
        guard let raw = read(prefsKey),
              let map = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let value = map[name] as? Bool else { return true }
        return value
    }

    static var pushEnabled: Bool { flag("push") }
    static var soundsEnabled: Bool { flag("sounds") }

    static func typeEnabled(_ kind: String?) -> Bool {
        switch kind {
        case "message": return flag("messages")
        case "file": return flag("files")
        case "contact": return flag("contact")
        case "calendar": return flag("calendar")
        case "task": return flag("task")
        case "list": return flag("list")
        case "moment": return flag("moments")
        case "space": return flag("spaces")
        case "family", "guardian": return flag("family")
        case "reminder": return flag("reminders")
        case "nest": return flag("nest") // 5562: the category of 5561
        default: return true
        }
    }

    // MARK: quiet hours (QuietHoursStore.isQuietNow) — days 0 = Monday … 6 = Sunday

    static func isQuietNow(_ now: Date = Date()) -> Bool {
        guard let raw = read(quietKey),
              let windows = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [[String: Any]] else { return false }
        let cal = Calendar.current
        let parts = cal.dateComponents([.hour, .minute, .weekday], from: now)
        let mins = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
        let today = ((parts.weekday ?? 1) + 5) % 7 // Calendar: 1 = Sunday, as Android's DAY_OF_WEEK
        let yesterday = (today + 6) % 7
        for w in windows {
            let start = minutes(w["start"]), end = minutes(w["end"])
            guard start != end, let days = w["days"] as? [Int] else { continue }
            if start < end {
                if days.contains(today) && mins >= start && mins < end { return true }
            } else {
                if days.contains(today) && mins >= start { return true }
                if days.contains(yesterday) && mins < end { return true }
            }
        }
        return false
    }

    /// "HH:MM" → minutes; what does not read counts as 0, as in QuietHoursStore.toMinutes.
    private static func minutes(_ value: Any?) -> Int {
        let p = (value as? String ?? "").split(separator: ":", omittingEmptySubsequences: false)
        let h = p.count > 0 ? Int(p[0]) ?? 0 : 0
        let m = p.count > 1 ? Int(p[1]) ?? 0 : 0
        return h * 60 + m
    }

    // MARK: muted chats (MutedWakeLogic.kt, wake-chat-tag.ts) — 3495cd

    /// The chat tag `SHA-256(cn ‖ 0 ‖ "chat" ‖ 0 ‖ key)`, 16 bytes, base64url.
    /// Vector: nonce `Tk9OQ0UtMTIzNA`, key `aaaa1111:bbbb2222` → `qe_BWPB6cTFZ9HriNnxw2w`.
    static func chatTag(_ nonce: String, _ key: String) -> String {
        let digest = SHA256.hash(data: Data("\(nonce)\u{0}chat\u{0}\(key)".utf8))
        return base64url(Data(digest).prefix(16))
    }

    /// Does this wake-up name only muted chats? No tag, too many, or nothing
    /// muted → no (the notice shows as before).
    static func isMutedOnly(nonce: String?, tags: String?) -> Bool {
        guard let nonce, !nonce.isEmpty, let tags else { return false }
        let list = tags.split(separator: ".").map(String.init).filter { !$0.isEmpty }
        guard !list.isEmpty, list.count <= 4,
              let raw = read(mutedKey), let data = raw.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let keys = obj["keys"] as? [String], !keys.isEmpty else { return false }
        let muted = Set(keys.filter { !$0.isEmpty }.map { chatTag(nonce, $0) })
        return list.allSatisfy { muted.contains($0) }
    }

    // MARK: base64url

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func fromBase64url(_ text: String) -> Data? {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s)
    }
}
#endif
