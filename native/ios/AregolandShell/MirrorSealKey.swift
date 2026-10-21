import CryptoKit
import Foundation
import Security

/// The seal key of the native mirror and the handover file (card 0.13, 0.132;
/// N4, cover 3501). The Android twin is MirrorSealKey.kt (AndroidKeyStore), the
/// desktop's mirror_seal.rs (DPAPI / Secret Service).
///
/// ONE random 256-bit key in the data protection keychain — readable after the
/// first unlock (the start can run in the background), this device only, never
/// synced — created on the first seal. The file is sealed with it by AES-256-GCM
/// (CryptoKit): blob `1 ‖ nonce ‖ ciphertext ‖ tag`, fixed associated data. A copy
/// of the app's folder on another device, or after the keychain was reset, opens
/// nothing. The native app that replaces this one reads the same keychain item
/// (same bundle id, same team) and so opens the handover file.
///
/// Error texts the page reads (`idb-mirror.ts`, `handover.ts`,
/// `storage-mirror-boot.ts`), the same as the other shells:
///   `mirror_key_gone`         — this blob never opens here: the page drops it.
///   `mirror_seal_unavailable` — no keychain this app may use: no mirror at all.
///   anything else             — not now (locked before the first unlock): kept.
enum MirrorSealKey {
    private static let service = "eu.aregoland.mirror-seal"
    private static let account = "v1"
    private static let size = 32
    private static let aad = Data("aregoland/mirror-seal/v1".utf8)
    private static var cached: SymmetricKey?
    private static let lock = NSLock()

    static func seal(_ dataB64: String) throws -> String {
        guard let plain = Data(base64Encoded: dataB64) else { throw CommandError("mirror_seal_bad_input") }
        guard let key = try load(create: true) else { throw CommandError("mirror_seal_unavailable: no key") }
        do {
            let box = try AES.GCM.seal(plain, using: key, authenticating: aad)
            guard let combined = box.combined else { throw CommandError("mirror_seal_failed: combine") }
            var out = Data([1])
            out.append(combined)
            return out.base64EncodedString()
        } catch let e as CommandError {
            throw e
        } catch {
            throw CommandError("mirror_seal_failed: \(error)")
        }
    }

    static func open(_ dataB64: String) throws -> String {
        guard let blob = Data(base64Encoded: dataB64), blob.count > 1 + 12 + 16, blob.first == 1 else {
            throw CommandError("mirror_key_gone")
        }
        // The keychain answers but holds no key of ours: it never opens here.
        guard let key = try load(create: false) else { throw CommandError("mirror_key_gone") }
        do {
            let box = try AES.GCM.SealedBox(combined: blob.dropFirst())
            return try AES.GCM.open(box, using: key, authenticating: aad).base64EncodedString()
        } catch {
            throw CommandError("mirror_key_gone")
        }
    }

    /// The key; `nil` when there is none and `create` is false. Throws „not now"
    /// for a keychain that cannot be asked at the moment, „unavailable" when
    /// this app may use no keychain at all.
    private static func load(create: Bool) throws -> SymmetricKey? {
        lock.lock(); defer { lock.unlock() }
        if let cached { return cached }
        var lastStatus: OSStatus = errSecSuccess
        // The data protection keychain first; an app signed without its
        // entitlement gets errSecMissingEntitlement, then the file keychain.
        for dataProtection in [true, false] {
            let (found, status) = read(dataProtection)
            if let found { cached = found; return found }
            if status == errSecInteractionNotAllowed { throw CommandError("mirror_open_failed: keychain locked") }
            if status == errSecMissingEntitlement { lastStatus = status; continue }
            guard create else {
                if status == errSecItemNotFound { lastStatus = status; continue }
                throw CommandError("mirror_open_failed: keychain \(status)")
            }
            var bytes = Data(count: size)
            let ok = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, size, $0.baseAddress!) } == errSecSuccess
            guard ok else { throw CommandError("mirror_seal_failed: random") }
            var add = query(dataProtection)
            add[kSecValueData as String] = bytes
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            add[kSecAttrLabel as String] = "Aregoland: Geräteschlüssel für die Sicherungskopie"
            let added = SecItemAdd(add as CFDictionary, nil)
            if added == errSecSuccess { let k = SymmetricKey(data: bytes); cached = k; return k }
            // Lost a race with another start: the stored one wins.
            if added == errSecDuplicateItem, let again = read(dataProtection).0 { cached = again; return again }
            if added == errSecInteractionNotAllowed { throw CommandError("mirror_seal_failed: keychain locked") }
            lastStatus = added
        }
        if !create { return nil }
        throw CommandError("mirror_seal_unavailable: keychain \(lastStatus)")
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

    private static func read(_ dataProtection: Bool) -> (SymmetricKey?, OSStatus) {
        var q = query(dataProtection)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        guard status == errSecSuccess, let data = out as? Data, data.count == size else { return (nil, status) }
        return (SymmetricKey(data: data), status)
    }
}
