#if os(macOS)
import Foundation
import Security
import WebKit

/// The key WebKit wraps every CryptoKey with before IndexedDB keeps it (3435o).
///
/// The page keeps two keys as non-extractable CryptoKeys in IndexedDB: the
/// media at-rest key (media-at-rest.ts) and the cloud master key
/// (cloud-crypto.ts). WebKit stores such a key wrapped under a master key it
/// asks the app for; an app that does not answer gets WebKit's own lookup in
/// the old file keychain, and inside the Mac app's sandbox that lookup fails.
/// The clone then throws inside the transaction („AbortError: IDBTransaction
/// will abort due to uncaught exception in an event handler", Mac filehost run
/// 20261020-185242-10285) and no medium was ever stored on the Mac. The iPhone
/// is not touched: WebKit's own lookup works there, and a second key would
/// leave the keys it already wrapped unreadable.
///
/// Kept in the data protection keychain, readable after the first unlock,
/// never synced; created once, 16 bytes as WebKit's own.
enum WebCryptoMasterKey {
    private static let service = "eu.aregoland.webcrypto-master"
    private static let account = "v1"
    private static let size = 16
    private static var cached: Data?
    private static let lock = NSLock()

    static func load() -> Data? {
        lock.lock(); defer { lock.unlock() }
        if let cached { return cached }
        // The data protection keychain first; an app signed without the
        // entitlement it needs gets errSecMissingEntitlement, and then the
        // sandbox's own file keychain holds it.
        for dataProtection in [true, false] {
            if let found = read(dataProtection) { cached = found; return found }
            var bytes = Data(count: size)
            let ok = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, size, $0.baseAddress!) } == errSecSuccess
            guard ok else { return nil }
            var add = query(dataProtection)
            add[kSecValueData as String] = bytes
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let status = SecItemAdd(add as CFDictionary, nil)
            if status == errSecSuccess { cached = bytes; return bytes }
            // Lost a race with another start: the stored one wins.
            if status == errSecDuplicateItem, let found = read(dataProtection) { cached = found; return found }
            #if DEBUG
            print("KZDIAG shell webcrypto master key: keychain add failed \(status) (data protection \(dataProtection))")
            #endif
        }
        return nil
    }

    private static func query(_ dataProtection: Bool) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false,
        ]
        if dataProtection { q[kSecUseDataProtectionKeychain as String] = true }
        return q
    }

    private static func read(_ dataProtection: Bool) -> Data? {
        var q = query(dataProtection)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
              let data = out as? Data, data.count == size else { return nil }
        return data
    }
}

/// WebKit asks the navigation delegate for the master key under these two
/// names (WKNavigationDelegatePrivate; the second one in newer WebKit, which
/// prefers it when both are there). Answering nil leaves WebKit's own lookup.
extension ShellCoordinator {
    @objc(_webCryptoMasterKeyForWebView:)
    func webCryptoMasterKey(for webView: WKWebView) -> Data? {
        WebCryptoMasterKey.load()
    }

    @objc(_webCryptoMasterKeyForWebView:completionHandler:)
    func webCryptoMasterKey(for webView: WKWebView, completionHandler: @escaping (Data?) -> Void) {
        completionHandler(WebCryptoMasterKey.load())
    }
}
#endif
