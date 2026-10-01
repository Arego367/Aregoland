import Foundation
import WebKit

/// The commands this shell answers — ONE CLOSED LIST (0.91 „One closed list"),
/// the same list as the Android stage-1 shell (native/android/.../Commands.kt):
/// `shell_info` → null, `app_storage_*`, `native_http_request`, `ota_*` → null.
/// Every other name is refused with `command <name> not found` — Tauri's
/// wording, which the bundle reads as „this shell lacks the command".
///
/// Only the bundle's own page gets it: a message from any frame but the main
/// frame, or from any origin but the shell's, is refused (0.91 „Only the
/// bundle's own page gets the bridge"). Wire format: native/shared/ipc-shim.js.
final class IpcHandler: NSObject, WKScriptMessageHandlerWithReply {

    static let name = "aregolandIpc"

    private let store: AppStore = {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return AppStore(root: support.appendingPathComponent(AppStore.dirName, isDirectory: true))
    }()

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
        Task.detached { [store] in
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
        switch cmd {
        case "plugin:aregolandnative|shell_info":
            return nil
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
        default:
            throw CommandError("command \(cmd) not found")
        }
    }

    /// Through URLSession, the platform stack. Same answers as the Rust command:
    /// an HTTP error status resolves normally, a transport failure is a refusal.
    private static func nativeHttp(_ request: [String: Any]) async throws -> [String: Any] {
        guard let urlText = request["url"] as? String, let url = URL(string: urlText),
              ["https", "http"].contains(url.scheme ?? "") else { throw CommandError("bad_url") }
        var req = URLRequest(url: url)
        req.httpMethod = (request["method"] as? String ?? "GET").uppercased()
        for (name, value) in request["headers"] as? [String: String] ?? [:] where name.lowercased() != "content-length" {
            req.setValue(value, forHTTPHeaderField: name)
        }
        if let b64 = request["bodyB64"] as? String, !b64.isEmpty { req.httpBody = try decode(b64) }
        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw CommandError("request_failed: \(error.localizedDescription)")
        }
        guard let http = response as? HTTPURLResponse else { throw CommandError("request_failed: no HTTP response") }
        var headers: [String: String] = [:]
        for (name, value) in http.allHeaderFields {
            if let n = name as? String, let v = value as? String { headers[n.lowercased()] = v }
        }
        return ["status": http.statusCode, "headers": headers, "bodyB64": data.base64EncodedString()]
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
