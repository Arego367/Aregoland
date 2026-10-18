import Foundation
import WebKit

/// Plugin events from the shell into the page (0.91 „Events from the shell into
/// the page"), the counterpart of the Android shell's ShellEvents.kt:
/// `addPluginListener('aregolandnative', event, cb)` sends `register_listener`
/// with a Channel (`"__CHANNEL__:<id>"`), and [trigger] hands each listening
/// channel `{index, message}` with its own running index, the way Tauri's
/// Channel keeps the order. The way into the page is the shim's iOS inlet
/// `window.__aregolandIpcIncoming` (callbacks only, never a reply). A page that
/// loads anew starts with no listeners ([pageStarted]).
final class ShellEvents {
    static let shared = ShellEvents()

    private struct Channel {
        let id: Int
        var nextIndex: Int
    }

    private let lock = NSLock()
    private var channels: [String: [Channel]] = [:]
    /// The page's WebView; set by the coordinator, read on the main thread only.
    weak var webView: WKWebView?

    func registerChannel(event: String, handler: String) throws {
        let prefix = "__CHANNEL__:"
        guard handler.hasPrefix(prefix), let id = Int(handler.dropFirst(prefix.count)) else {
            throw CommandError("invalid args: handler")
        }
        lock.lock(); defer { lock.unlock() }
        channels[event, default: []].append(Channel(id: id, nextIndex: 0))
    }

    func removeChannel(event: String, channelId: Int) {
        lock.lock(); defer { lock.unlock() }
        channels[event]?.removeAll { $0.id == channelId }
    }

    /// A new document: whatever listened in the old one is gone.
    func pageStarted() {
        lock.lock(); defer { lock.unlock() }
        channels.removeAll()
    }

    /// A plugin event to every channel listening for it. Any thread.
    func trigger(_ event: String, _ message: [String: Any]) {
        lock.lock()
        var out: [String] = []
        if var list = channels[event] {
            for i in list.indices {
                let callback: [String: Any] = [
                    "kind": "callback", "callbackId": list[i].id,
                    "payload": ["index": list[i].nextIndex, "message": message],
                ]
                list[i].nextIndex += 1
                if let data = try? JSONSerialization.data(withJSONObject: callback),
                   let text = String(data: data, encoding: .utf8) { out.append(text) }
            }
            channels[event] = list
        }
        lock.unlock()
        guard !out.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.webView else { return }
            for raw in out {
                webView.callAsyncJavaScript("window.__aregolandIpcIncoming && window.__aregolandIpcIncoming(raw)",
                                            arguments: ["raw": raw], in: nil, in: .page, completionHandler: nil)
            }
        }
    }
}
