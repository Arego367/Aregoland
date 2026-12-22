import Foundation

/// The app-private file store behind `app_storage_*` (card 0.11, contract 0.91).
/// The same answers and error words as the Rust half (desktop/src-tauri/src/lib.rs)
/// and the Kotlin port (native/android/.../core/AppStore.kt).
///
/// The folder is excluded from the device backup — the iOS counterpart of
/// `allowBackup="false"` (0.91 „The backup exclusion comes along"): the mirror
/// holds the identity, and a restored copy on another phone is a cloned,
/// broken state.
final class AppStore {
    static let dirName = "app-store"
    static let maxRead = 4 * 1024 * 1024

    private let root: URL
    private let fm = FileManager.default

    init(root: URL) {
        self.root = root
        try? fm.createDirectory(at: root, withIntermediateDirectories: true,
                                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var url = root
        try? url.setResourceValues(values)
    }

    func write(_ key: String, _ bytes: Data, append: Bool) throws {
        let target = try resolve(key)
        try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        if append, let handle = try? FileHandle(forWritingTo: target) {
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: bytes)
        } else {
            try bytes.write(to: target)
        }
    }

    func read(_ key: String, offset: Int, maxLen: Int) throws -> Data? {
        guard maxLen >= 0, maxLen <= Self.maxRead else { throw CommandError("max_len_too_large") }
        guard offset >= 0 else { throw CommandError("seek: negative offset") }
        let target = try resolve(key)
        guard fm.fileExists(atPath: target.path) else { return nil }
        let handle = try FileHandle(forReadingFrom: target)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(offset))
        return try handle.read(upToCount: maxLen) ?? Data()
    }

    func stat(_ key: String) throws -> Int? {
        let target = try resolve(key)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: target.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return (try fm.attributesOfItem(atPath: target.path)[.size] as? NSNumber)?.intValue
    }

    func delete(_ key: String) throws {
        let target = try resolve(key)
        guard fm.fileExists(atPath: target.path) else { return }
        try fm.removeItem(at: target)
    }

    /// Replaces the target — the page's atomic write rests on it.
    func rename(_ fromKey: String, to toKey: String) throws {
        let from = try resolve(fromKey)
        let to = try resolve(toKey)
        try fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        // 6781: the bytes on the disk before the new name, or a power cut leaves the name with an empty file.
        if let handle = try? FileHandle(forWritingTo: from) {
            defer { try? handle.close() }
            try handle.synchronize()
        }
        if Darwin.rename(from.path, to.path) != 0 { throw CommandError("rename: \(String(cString: strerror(errno)))") }
    }

    func list(prefix: String) throws -> [String] {
        let dir = prefix.isEmpty ? root : try resolve(prefix)
        guard let walker = fm.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        var out: [String] = []
        let base = root.standardizedFileURL.path + "/"
        for case let url as URL in walker where (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true {
            out.append(String(url.standardizedFileURL.path.dropFirst(base.count)))
        }
        return out.sorted()
    }

    /// The storage key rule of the contract — the Rust error words.
    private func resolve(_ key: String) throws -> URL {
        if key.isEmpty { throw CommandError("storage_key_empty") }
        if key.utf8.count > 512 { throw CommandError("storage_key_too_long") }
        if key.hasPrefix("/") { throw CommandError("storage_key_traversal") }
        for segment in key.split(separator: "/", omittingEmptySubsequences: false) {
            if segment == "." || segment == ".." { throw CommandError("storage_key_traversal") }
            if segment.isEmpty || segment.contains("\0") { throw CommandError("storage_key_invalid_segment") }
        }
        return root.appendingPathComponent(key)
    }
}

/// A refusal the page receives as the rejection message.
struct CommandError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}
