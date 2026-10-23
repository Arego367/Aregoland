import Foundation
import WebKit

/// The commands this shell answers — ONE CLOSED LIST (0.91 „One closed list"),
/// none the Android shell does not answer (native/android/.../Commands.kt,
/// NativeCommands.kt): `app_storage_*`, `native_http_request`, `ota_*` → null,
/// `shell_info` (a phone on iPhone/iPad, null on the Mac), the plugin events'
/// `register_listener`/`remove_listener`, and on iPhone/iPad the push pair
/// `get_fcm_token`/`get_push_wake_key` (3375ab), the notification permission
/// asked on use `request_notification_permission` (3412d), its state
/// `notification_permission_state` and the way back `open_notification_settings`
/// (3547), what the notification
/// extension decides by: `set_notif_texts`, `set_quiet_hours`, `set_notif_prefs`
/// (3375ac), and the call commands of CallKit (3375cm): `set_call_contacts`,
/// `drain_pending_call_events`, `notify_call_ended`, `notify_call_screen_visible`,
/// `cancel_incoming_call_notification`, `set_incoming_caller_name`; and on both
/// the mirror seal `mirror_seal`/`mirror_open` (N4, 3501).
/// Every other name is refused with `command <name> not found` — Tauri's
/// wording, which the bundle reads as „this shell lacks the command".
///
/// Only the bundle's own page gets it: a message from any frame but the main
/// frame, or from any origin but the shell's, is refused (0.91 „Only the
/// bundle's own page gets the bridge"). Wire format: native/shared/ipc-shim.js.
final class IpcHandler: NSObject, WKScriptMessageHandlerWithReply {

    static let name = "aregolandIpc"

    /// One file store per world (3461x): the test world's folder is its own.
    private static func makeStore(_ world: ShellWorld) -> AppStore {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return AppStore(root: support.appendingPathComponent(world.storeDir(AppStore.dirName), isDirectory: true))
    }
    private let liveStore = IpcHandler.makeStore(.live)
    private lazy var testStore = IpcHandler.makeStore(.test)
    private var store: AppStore { ShellWorld.current == .test ? testStore : liveStore }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, ShellOrigin.matches(message.frameInfo.securityOrigin),
              let raw = message.body as? String,
              let data = raw.data(using: .utf8),
              let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = request["id"] as? Int,
              let cmd = request["cmd"] as? String else {
            replyHandler(nil, "ipc_refused")
            return
        }
        let args = request["args"] as? [String: Any] ?? [:]
        let store = self.store
        Task.detached {
            let reply: [String: Any]
            do {
                let value = try await Self.dispatch(cmd, args, store)
                reply = ["kind": "reply", "id": id, "ok": true, "value": value ?? NSNull()]
            } catch let error as CommandError {
                reply = ["kind": "reply", "id": id, "ok": false, "error": error.message]
            } catch {
                reply = ["kind": "reply", "id": id, "ok": false, "error": "internal: \(type(of: error))"]
            }
            let text = (try? JSONSerialization.data(withJSONObject: reply)).flatMap { String(data: $0, encoding: .utf8) }
            await MainActor.run { replyHandler(text, nil) }
        }
    }

    private static func dispatch(_ cmd: String, _ args: [String: Any], _ store: AppStore) async throws -> Any? {
        // 3461x: what the test world may not reach, it is told the shell lacks.
        let plugin = "plugin:aregolandnative|"
        if cmd.hasPrefix(plugin), !ShellWorld.current.allowsPlugin(String(cmd.dropFirst(plugin.count))) {
            throw CommandError("command \(cmd) not found")
        }
        switch cmd {
        case "plugin:aregolandnative|shell_info":
            return shellInfo()
        case "plugin:aregolandnative|register_listener":
            try ShellEvents.shared.registerChannel(event: try str(args, "event"), handler: try str(args, "handler"))
            return nil
        case "plugin:aregolandnative|remove_listener":
            ShellEvents.shared.removeChannel(event: try str(args, "event"), channelId: try int(args, "channelId"))
            return nil
        #if os(iOS)
        case "plugin:aregolandnative|get_fcm_token":
            return PushWake.token
        case "plugin:aregolandnative|get_push_wake_key":
            return PushWake.wakeKey
        case "plugin:aregolandnative|request_notification_permission":
            return await PushWake.requestPermission()
        case "plugin:aregolandnative|notification_permission_state":
            return ["state": await PushWake.permissionState()]
        case "plugin:aregolandnative|open_notification_settings":
            await PushWake.openSettings()
            return nil
        // 3375cm: calls through PushKit + CallKit (VoipCalls.swift).
        case "plugin:aregolandnative|set_call_contacts":
            let json = try str(args, "contactsJson")
            await MainActor.run { VoipCalls.shared.saveContacts(json) }
            return nil
        case "plugin:aregolandnative|drain_pending_call_events":
            await MainActor.run { VoipCalls.shared.drain() }
            return nil
        case "plugin:aregolandnative|notify_call_ended":
            await MainActor.run { VoipCalls.shared.pageEndedCall() }
            return nil
        case "plugin:aregolandnative|notify_call_screen_visible":
            return nil // the call runs in the page; CallKit already holds the audio session
        case "plugin:aregolandnative|cancel_incoming_call_notification":
            let room = args["room"] as? String
            await MainActor.run { VoipCalls.shared.pageTookRing(room: room) }
            return nil
        case "plugin:aregolandnative|set_incoming_caller_name":
            let name = try str(args, "name")
            await MainActor.run { VoipCalls.shared.setCallerName(name) }
            return nil
        // 3375ac: what the notification extension decides by (NotifShared).
        case "plugin:aregolandnative|set_notif_texts":
            NotifShared.saveTexts(try str(args, "textsJson"))
            return nil
        case "plugin:aregolandnative|set_quiet_hours":
            NotifShared.saveQuietHours(try str(args, "windowsJson"))
            return nil
        case "plugin:aregolandnative|set_notif_prefs":
            NotifShared.savePrefs(try str(args, "prefsJson"))
            return nil
        // 3495cd: the muted chats — the extension stays silent for a wake-up naming only them.
        case "plugin:aregolandnative|set_muted_chats":
            NotifShared.saveMutedChats(try str(args, "mutedJson"))
            return nil
        #endif
        // N4 (3501, card 0.13/0.132): the seal of the IndexedDB mirror and the
        // handover file, a keychain key (MirrorSealKey.swift). Not in the test world.
        case "plugin:aregolandnative|mirror_seal":
            return ["dataB64": try MirrorSealKey.seal(try str(args, "dataB64"))]
        case "plugin:aregolandnative|mirror_open":
            return ["dataB64": try MirrorSealKey.open(try str(args, "dataB64"))]
        case "app_storage_write":
            try store.write(try str(args, "storageKey"), try decode(try str(args, "dataB64")), append: args["append"] as? Bool ?? false)
            return nil
        case "app_storage_read":
            let bytes = try store.read(try str(args, "storageKey"), offset: try int(args, "offset"), maxLen: try int(args, "maxLen"))
            return bytes?.base64EncodedString()
        case "app_storage_stat":
            return try store.stat(try str(args, "storageKey"))
        case "app_storage_delete":
            try store.delete(try str(args, "storageKey"))
            return nil
        case "app_storage_rename":
            try store.rename(try str(args, "fromKey"), to: try str(args, "toKey"))
            return nil
        case "app_storage_list":
            return try store.list(prefix: args["prefix"] as? String ?? "")
        case "native_http_request":
            guard let request = args["request"] as? [String: Any] else { throw CommandError("invalid args: request") }
            return try await nativeHttp(request)
        case "ota_staged_version", "ota_check_now":
            return nil
        // 3461x: the two worlds. `set_world` loads the other world's page in the same view.
        case "get_world":
            return ShellWorld.current.rawValue
        case "set_world":
            guard let to = ShellWorld(rawValue: try str(args, "world")) else { throw CommandError("invalid args: world") }
            // 3461z: the own-data copy goes along into the test world's store only.
            if let copy = args["copy"] as? String, ShellWorld.current == .live, to == .test {
                let bytes = Data(copy.utf8)
                guard bytes.count <= 8 * 1024 * 1024 else { throw CommandError("copy_too_large") }
                try makeStore(.test).write("testwelt/kopie.json", bytes, append: false)
            }
            if to != ShellWorld.current {
                await MainActor.run {
                    ShellWorld.save(to)
                    ShellEvents.shared.webView?.load(URLRequest(url: ShellOrigin.startURL))
                }
            }
            return nil
        default:
            throw CommandError("command \(cmd) not found")
        }
    }

    /// The iPhone/iPad is a phone shell (3375ab): `platform: 'ios'`, the version
    /// the person sees and the build number, push through APNs on the host this
    /// build was signed for. The Mac answers `null` — not a phone shell (yet).
    private static func shellInfo() -> [String: Any]? {
        #if os(iOS)
        let info = Bundle.main.infoDictionary ?? [:]
        var system = utsname()
        uname(&system)
        let model = withUnsafeBytes(of: &system.machine) { raw in
            String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
        return [
            "platform": "ios",
            "applicationId": Bundle.main.bundleIdentifier ?? "",
            "versionName": info["CFBundleShortVersionString"] as? String ?? "",
            "versionCode": Int(info["CFBundleVersion"] as? String ?? "") ?? 0,
            "deviceModel": model,
            "fcmAvailable": false,
            "pushProvider": PushWake.provider,
            // 3375cm: the PushKit token for calls ("" until PushKit gave one; then `voipTokenChanged`).
            "voipToken": VoipCalls.token,
            "hardwareKeystore": false,
            // 3630k: the system's network type (NetworkPath.swift).
            "networkType": NetworkPath.shared.type,
        ]
        #else
        return nil
        #endif
    }

    /// The guards (target check, redirects by hand, the cap) live in
    /// NativeHttp.swift (3198, card 0.91).
    private static func nativeHttp(_ request: [String: Any]) async throws -> [String: Any] {
        guard let urlText = request["url"] as? String, let url = URL(string: urlText) else { throw CommandError("bad_url") }
        var body: Data? = nil
        if let b64 = request["bodyB64"] as? String, !b64.isEmpty { body = try decode(b64) }
        let response = try await NativeHttp.request(method: request["method"] as? String ?? "GET", url: url,
                                                    headers: request["headers"] as? [String: String] ?? [:], body: body)
        return ["status": response.status, "headers": response.headers, "bodyB64": response.body.base64EncodedString()]
    }

    private static func str(_ args: [String: Any], _ name: String) throws -> String {
        guard let value = args[name] as? String else { throw CommandError("invalid args: \(name)") }
        return value
    }

    private static func int(_ args: [String: Any], _ name: String) throws -> Int {
        guard let value = args[name] as? Int else { throw CommandError("invalid args: \(name)") }
        return value
    }

    private static func decode(_ b64: String) throws -> Data {
        guard let data = Data(base64Encoded: b64) else { throw CommandError("bad_base64") }
        return data
    }
}
