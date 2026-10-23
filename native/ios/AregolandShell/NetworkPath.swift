import Foundation
import Network

/// 3630k: which network this device is on, the way the system knows it.
/// WKWebView has no `navigator.connection`, so every iPhone report read
/// „Netz dieses Geräts: unbekannt (der Browser verrät es nicht)" (#123,
/// 22.10.) — the same word the page uses on Android comes from here instead:
/// `wifi`, `cellular`, `ethernet`, `none`, or "" while the first answer is
/// not in. `shell_info` carries the current one; a change goes to the page as
/// the plugin event `networkTypeChanged` `{type}`. For the diagnostics only.
final class NetworkPath {
    static let shared = NetworkPath()

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "eu.aregoland.network-path")
    private let lock = NSLock()
    private var currentType = ""

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in self?.update(path) }
        monitor.start(queue: queue)
    }

    var type: String {
        lock.lock(); defer { lock.unlock() }
        return currentType
    }

    private func update(_ path: NWPath) {
        let next: String
        if path.status != .satisfied { next = "none" }
        else if path.usesInterfaceType(.wifi) { next = "wifi" }
        else if path.usesInterfaceType(.cellular) { next = "cellular" }
        else if path.usesInterfaceType(.wiredEthernet) { next = "ethernet" }
        else { next = "" }
        lock.lock()
        let changed = next != currentType
        currentType = next
        lock.unlock()
        if changed { ShellEvents.shared.trigger("networkTypeChanged", ["type": next]) }
    }
}
