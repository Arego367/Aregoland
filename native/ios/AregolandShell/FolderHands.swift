#if os(macOS)
import AppKit
import CoreServices
import Foundation
import Security

/// The folder hands of the Mac shell for folder sync (4238, card 10 10.61) —
/// the same commands and answers as the Windows/Linux shell
/// (`desktop/src-tauri/src/folder_sync.rs`), so the page's `FolderShell`
/// (`src/app/lib/nest/folder-shell-desktop.ts`) runs unchanged:
///
///   folder_roots       — the folders the person picked (an older shell has no command)
///   folder_pick        — NSOpenPanel; the pick becomes a root
///   folder_forget      — a root leaves the list (nothing on disk is touched)
///   folder_list        — every file below a root, recursively: path, size, mtime (ms)
///   folder_read_chunk  — a piece of a file (base64)
///   folder_write_chunk — a piece into `<file>.aregoland-teil` (first piece creates it)
///   folder_write_done  — the finished part file takes the file's place
///   folder_remove      — a file goes (gone already = fine); empty folders above it
///                        up to the root go too
///   folder_free_space  — free bytes on the root's volume (null = not measured)
///   folder_stamp       — one short stamp of the listing; the page asks every few
///                        seconds and starts a round when it moved
///
/// The sandbox: a folder picked in NSOpenPanel is reachable only in this run of
/// the app. To reach it after a restart, the shell keeps a security-scoped
/// bookmark of it in the app's keychain group (one item per folder, service
/// `eu.aregoland.folder-roots`, this device only) and opens it again at the
/// first folder command. The bookmark is the only grant: the page cannot name
/// another place — not by an absolute path, not by `..`, not through a symbolic
/// link inside the folder (links are neither listed nor followed). A folder
/// moved or renamed since the pick is `root_missing`, as on Windows/Linux.
///
/// The watch: one FSEvents stream per folder. The stamp is listed again only
/// after FSEvents reported a change below the folder (or when the stream could
/// not start), so the page's look every 10 s costs nothing while the folder
/// rests.
final class FolderHands {
    static let shared = FolderHands()

    /// The part file of a download in progress — never listed, never synced.
    static let partSuffix = ".aregoland-teil"
    /// Files the systems lay into folders by themselves (the same list as Windows/Linux).
    private static let systemFiles: Set<String> = ["desktop.ini", "Thumbs.db", ".DS_Store"]
    private static let maxFiles = 100_000
    private static let maxChunk = 64 * 1024 * 1024

    private final class Root {
        let path: String
        let url: URL
        var stream: FSEventStreamRef?
        var dirty = true
        var stamp: String?
        init(path: String, url: URL) { self.path = path; self.url = url }
    }

    private let lock = NSLock()
    private var roots: [String: Root] = [:]
    private var loaded = false
    private let events = DispatchQueue(label: "eu.aregoland.folder-events")
    #if DEBUG
    /// For the probe (FolderProbe.swift): how often FSEvents spoke, how often a stamp listed.
    private(set) var debugEvents = 0
    private(set) var debugListings = 0
    #endif

    // MARK: the commands

    func dispatch(_ cmd: String, _ args: [String: Any]) async throws -> Any? {
        switch cmd {
        case "folder_roots":
            return withRoots { $0.keys.sorted() }
        case "folder_pick":
            return try await pick(title: args["title"] as? String ?? "")
        case "folder_forget":
            try forget(try Self.str(args, "root"))
            return nil
        case "folder_list":
            return try Self.listFiles(try root(args).url).map { ["path": $0.path, "size": $0.size, "mtime": $0.mtime] }
        case "folder_stamp":
            return try stamp(try root(args))
        case "folder_read_chunk":
            let r = try root(args)
            let offset = try Self.int(args, "offset"), len = try Self.int(args, "len")
            return try Self.readPiece(r.url, try Self.str(args, "path"), offset: offset, len: len).base64EncodedString()
        case "folder_write_chunk":
            let r = try root(args)
            guard let bytes = Data(base64Encoded: try Self.str(args, "dataB64")) else { throw CommandError("bad_base64") }
            try Self.writePiece(r.url, try Self.str(args, "path"), bytes, append: args["append"] as? Bool ?? false)
            return nil
        case "folder_write_done":
            try Self.writeFinish(try root(args).url, try Self.str(args, "path"))
            return nil
        case "folder_remove":
            try Self.removeFile(try root(args).url, try Self.str(args, "path"))
            return nil
        case "folder_free_space":
            return Self.freeBytes(try root(args).url) // nil = not measured (null to the page)
        default:
            throw CommandError("command \(cmd) not found")
        }
    }

    // MARK: the roots and their bookmarks

    private func withRoots<T>(_ body: (inout [String: Root]) throws -> T) rethrows -> T {
        lock.lock(); defer { lock.unlock() }
        if !loaded {
            loaded = true
            for (path, bookmark) in Keychain.all() { open(path: path, bookmark: bookmark, into: &roots) }
        }
        return try body(&roots)
    }

    /// A kept bookmark opened again; a stale one is renewed, a broken one stays
    /// listed (the page shows the folder) and answers `root_missing`.
    private func open(path: String, bookmark: Data, into map: inout [String: Root]) {
        var stale = false
        let url = (try? URL(resolvingBookmarkData: bookmark, options: [.withSecurityScope], relativeTo: nil,
                            bookmarkDataIsStale: &stale)) ?? URL(fileURLWithPath: path, isDirectory: true)
        _ = url.startAccessingSecurityScopedResource()
        if stale, url.path == path, let fresh = try? url.bookmarkData(options: [.withSecurityScope]) {
            Keychain.put(path, fresh)
        }
        let r = Root(path: path, url: url)
        map[path] = r
        watch(r)
    }

    /// The root as the page names it — only one the person picked, still where it was picked.
    private func root(_ args: [String: Any]) throws -> Root {
        let name = try Self.str(args, "root")
        guard let r = withRoots({ $0[name] }) else { throw CommandError("root_not_picked") }
        var isDir: ObjCBool = false
        guard r.url.resolvingSymlinksInPath().path == URL(fileURLWithPath: r.path).resolvingSymlinksInPath().path,
              FileManager.default.fileExists(atPath: r.path, isDirectory: &isDir), isDir.boolValue else {
            throw CommandError("root_missing")
        }
        return r
    }

    private func pick(title: String) async throws -> [String: Any]? {
        let picked = await Self.choose(title: title)
        guard let url = picked?.standardizedFileURL else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
            throw CommandError("path_not_a_directory")
        }
        try adopt(url)
        return ["root": url.path, "name": url.lastPathComponent.isEmpty ? url.path : url.lastPathComponent]
    }

    /// A picked folder becomes a root: its bookmark into the keychain, its watch on.
    func adopt(_ url: URL) throws {
        let bookmark: Data
        do { bookmark = try url.bookmarkData(options: [.withSecurityScope]) } catch {
            throw CommandError("bookmark: \(error.localizedDescription)")
        }
        guard Keychain.put(url.path, bookmark) else { throw CommandError("bookmark_not_kept") }
        withRoots { map in
            if map[url.path] == nil { open(path: url.path, bookmark: bookmark, into: &map) }
        }
    }

    private func forget(_ path: String) throws {
        let r: Root? = withRoots { $0.removeValue(forKey: path) }
        Keychain.delete(path)
        guard let r else { return }
        stopWatch(r)
        r.url.stopAccessingSecurityScopedResource()
    }

    #if DEBUG
    /// The probe: drop what is in memory and open every root again from the keychain alone.
    func debugReload() {
        lock.lock()
        let old = Array(roots.values)
        roots = [:]
        loaded = false
        lock.unlock()
        for r in old { stopWatch(r); r.url.stopAccessingSecurityScopedResource() }
    }
    #endif

    // MARK: the watch (FSEvents)

    private func watch(_ r: Root) {
        // The stream holds its root (retain/release): a callback in flight after
        // the folder was forgotten still finds it.
        var context = FSEventStreamContext(
            version: 0, info: Unmanaged.passUnretained(r).toOpaque(),
            retain: { info in
                guard let info else { return nil }
                _ = Unmanaged<Root>.fromOpaque(info).retain()
                return UnsafeRawPointer(info)
            },
            release: { info in
                guard let info else { return }
                Unmanaged<Root>.fromOpaque(info).release()
            },
            copyDescription: nil)
        let callback: FSEventStreamCallback = { _, info, _, _, _, _ in
            guard let info else { return }
            let r = Unmanaged<Root>.fromOpaque(info).takeUnretainedValue()
            FolderHands.shared.lock.lock()
            r.dirty = true
            #if DEBUG
            FolderHands.shared.debugEvents += 1
            #endif
            FolderHands.shared.lock.unlock()
        }
        let flags = FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer
                                             | kFSEventStreamCreateFlagWatchRoot)
        guard let stream = FSEventStreamCreate(nil, callback, &context, [r.url.path] as CFArray,
                                               FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 1.0, flags) else { return }
        FSEventStreamSetDispatchQueue(stream, events)
        if FSEventStreamStart(stream) {
            r.stream = stream
        } else {
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
        }
    }

    private func stopWatch(_ r: Root) {
        guard let stream = r.stream else { return }
        r.stream = nil
        FSEventStreamStop(stream)
        FSEventStreamInvalidate(stream)
        FSEventStreamRelease(stream)
    }

    /// Listed again only when FSEvents saw something move, or when no stream runs.
    private func stamp(_ r: Root) throws -> String {
        lock.lock()
        if r.stream != nil, !r.dirty, let s = r.stamp { lock.unlock(); return s }
        r.dirty = false // before listing: an event during the listing marks it again
        #if DEBUG
        debugListings += 1
        #endif
        lock.unlock()
        let s = Self.stampOf(try Self.listFiles(r.url))
        lock.lock(); r.stamp = s; lock.unlock()
        return s
    }

    // MARK: the files (pure, on a root URL)

    struct LocalFile { let path: String; let size: Int; let mtime: Int }

    /// One segment of a relative path the Nest may carry to every system.
    static func segmentOK(_ seg: String) -> Bool {
        !seg.isEmpty && seg != "." && seg != ".." && !seg.contains("\0") && !seg.contains("\\") && !seg.contains("/")
    }

    private static func isLink(_ path: String) -> Bool {
        var st = stat()
        return lstat(path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFLNK
    }

    /// `a/b/c.txt` below `root`, refusing every way out of it.
    static func resolve(_ root: URL, _ rel: String) throws -> URL {
        guard !rel.isEmpty, rel.utf8.count <= 4096 else { throw CommandError("path_invalid") }
        var out = root
        for seg in rel.split(separator: "/", omittingEmptySubsequences: false).map(String.init) {
            guard segmentOK(seg) else { throw CommandError("path_invalid") }
            out.appendPathComponent(seg)
            // No link on the way: a link inside the folder could point anywhere.
            if isLink(out.path) { throw CommandError("path_link") }
        }
        return out
    }

    /// Every file below `root` (links, part files and system files left out), sorted by path.
    static func listFiles(_ root: URL) throws -> [LocalFile] {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.isSymbolicLinkKey, .isDirectoryKey, .isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        var out: [LocalFile] = []
        var stack: [(URL, String)] = [(root, "")]
        while let next = stack.popLast() {
            let (dir, prefix) = next
            let entries: [URL]
            do {
                entries = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: [])
            } catch {
                // The root itself must be readable; a folder below it that is not is left out.
                if prefix.isEmpty { throw CommandError("list: \(error.localizedDescription)") }
                continue
            }
            for entry in entries {
                let name = entry.lastPathComponent
                guard segmentOK(name), let v = try? entry.resourceValues(forKeys: Set(keys)) else { continue }
                if v.isSymbolicLink == true { continue }
                let rel = prefix.isEmpty ? name : "\(prefix)/\(name)"
                if v.isDirectory == true {
                    stack.append((entry, rel))
                } else if v.isRegularFile == true {
                    if name.hasSuffix(partSuffix) || systemFiles.contains(name) { continue }
                    let mtime = v.contentModificationDate.map { Int(($0.timeIntervalSince1970 * 1000).rounded(.down)) } ?? 0
                    out.append(LocalFile(path: rel, size: v.fileSize ?? 0, mtime: max(0, mtime)))
                    if out.count >= maxFiles { throw CommandError("too_many_files") }
                }
            }
        }
        // Byte order of the UTF-8 path, like Rust's String ordering on the other shells.
        return out.sorted { $0.path.utf8.lexicographicallyPrecedes($1.path.utf8) }
    }

    /// A short stamp of the listing (FNV-1a 64): it moves when a file comes, goes or changes.
    static func stampOf(_ files: [LocalFile]) -> String {
        var h: UInt64 = 0xcbf29ce484222325
        func mix<S: Sequence>(_ bytes: S) where S.Element == UInt8 {
            for b in bytes { h = (h ^ UInt64(b)) &* 0x100000001b3 }
        }
        for f in files {
            mix(f.path.utf8); mix([0])
            mix(withUnsafeBytes(of: UInt64(f.size).littleEndian) { Array($0) })
            mix(withUnsafeBytes(of: UInt64(f.mtime).littleEndian) { Array($0) })
        }
        return "\(files.count)-\(String(format: "%016llx", h))"
    }

    private static func partOf(_ target: URL) -> URL {
        target.deletingLastPathComponent().appendingPathComponent(target.lastPathComponent + partSuffix)
    }

    static func writePiece(_ root: URL, _ rel: String, _ bytes: Data, append: Bool) throws {
        let target = try resolve(root, rel)
        let part = partOf(target)
        do {
            try FileManager.default.createDirectory(at: part.deletingLastPathComponent(), withIntermediateDirectories: true)
        } catch { throw CommandError("mkdir: \(error.localizedDescription)") }
        // The folders just made must not be links either (a race from outside).
        _ = try resolve(root, rel)
        if isLink(part.path) { throw CommandError("path_link") }
        if !append || !FileManager.default.fileExists(atPath: part.path) {
            guard FileManager.default.createFile(atPath: part.path, contents: nil) else { throw CommandError("open: \(part.lastPathComponent)") }
        }
        do {
            let handle = try FileHandle(forWritingTo: part)
            defer { try? handle.close() }
            if append { try handle.seekToEnd() }
            try handle.write(contentsOf: bytes)
        } catch { throw CommandError("write: \(error.localizedDescription)") }
    }

    static func writeFinish(_ root: URL, _ rel: String) throws {
        let target = try resolve(root, rel)
        let part = partOf(target)
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: part.path, isDirectory: &isDir), !isDir.boolValue else { throw CommandError("no_part") }
        if FileManager.default.fileExists(atPath: target.path, isDirectory: &isDir), isDir.boolValue { throw CommandError("target_is_folder") }
        // rename(2): atomic, replaces the old file in one move.
        guard rename(part.path, target.path) == 0 else { throw CommandError("rename: \(String(cString: strerror(errno)))") }
    }

    static func removeFile(_ root: URL, _ rel: String) throws {
        let target = try resolve(root, rel)
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: target.path, isDirectory: &isDir) {
            if isDir.boolValue { throw CommandError("remove: is a folder") }
            guard unlink(target.path) == 0 || errno == ENOENT else { throw CommandError("remove: \(String(cString: strerror(errno)))") }
        }
        // Folders left empty by the deletion go too — up to, never including, the root.
        let rootPath = root.standardizedFileURL.path
        var dir = target.deletingLastPathComponent().standardizedFileURL
        while dir.path != rootPath, dir.path.hasPrefix(rootPath + "/"), rmdir(dir.path) == 0 {
            dir = dir.deletingLastPathComponent().standardizedFileURL
        }
    }

    static func readPiece(_ root: URL, _ rel: String, offset: Int, len: Int) throws -> Data {
        let target = try resolve(root, rel)
        guard offset >= 0, len >= 0 else { throw CommandError("invalid args: offset") }
        do {
            let handle = try FileHandle(forReadingFrom: target)
            defer { try? handle.close() }
            try handle.seek(toOffset: UInt64(offset))
            let capped = min(len, maxChunk)
            var out = Data()
            while out.count < capped, let more = try handle.read(upToCount: capped - out.count), !more.isEmpty {
                out.append(more)
            }
            return out
        } catch let e as CommandError { throw e } catch {
            throw CommandError("read: \(error.localizedDescription)")
        }
    }

    /// Free bytes on the root's volume — what the system would give an important write.
    static func freeBytes(_ root: URL) -> Int? {
        guard let v = try? root.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityKey]) else { return nil }
        if let important = v.volumeAvailableCapacityForImportantUsage, important > 0 { return Int(important) }
        return v.volumeAvailableCapacity
    }

    private static func str(_ args: [String: Any], _ name: String) throws -> String {
        guard let value = args[name] as? String else { throw CommandError("invalid args: \(name)") }
        return value
    }

    private static func int(_ args: [String: Any], _ name: String) throws -> Int {
        guard let value = args[name] as? Int else { throw CommandError("invalid args: \(name)") }
        return value
    }

    // MARK: the keychain (the bookmarks)

    /// One generic-password item per picked folder: account = its path, data =
    /// its security-scoped bookmark. The data protection keychain with the app's
    /// own group first (as MirrorSealKey.swift), the file keychain only for a
    /// build signed without it. This device only, never synced.
    private enum Keychain {
        static let service = "eu.aregoland.folder-roots"

        private static func base(_ dataProtection: Bool) -> [String: Any] {
            var q: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrSynchronizable as String: false,
            ]
            if dataProtection { q[kSecUseDataProtectionKeychain as String] = true }
            return q
        }

        /// The keychain this build may use (data protection, else file).
        private static var dataProtection: Bool = {
            var q = base(true)
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            return SecItemCopyMatching(q as CFDictionary, nil) != errSecMissingEntitlement
        }()

        static func all() -> [(String, Data)] {
            var q = base(dataProtection)
            q[kSecMatchLimit as String] = kSecMatchLimitAll
            q[kSecReturnAttributes as String] = true
            var out: CFTypeRef?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return [] }
            return items.compactMap { item in
                guard let account = item[kSecAttrAccount as String] as? String else { return nil }
                var one = base(dataProtection)
                one[kSecAttrAccount as String] = account
                one[kSecReturnData as String] = true
                one[kSecMatchLimit as String] = kSecMatchLimitOne
                var data: CFTypeRef?
                guard SecItemCopyMatching(one as CFDictionary, &data) == errSecSuccess, let bookmark = data as? Data else { return nil }
                return (account, bookmark)
            }
        }

        @discardableResult
        static func put(_ path: String, _ bookmark: Data) -> Bool {
            var q = base(dataProtection)
            q[kSecAttrAccount as String] = path
            let update = SecItemUpdate(q as CFDictionary, [kSecValueData as String: bookmark] as CFDictionary)
            if update == errSecSuccess { return true }
            guard update == errSecItemNotFound else { return false }
            q[kSecValueData as String] = bookmark
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            q[kSecAttrLabel as String] = "Aregoland: Ordner im Abgleich mit dem Nest"
            return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
        }

        static func delete(_ path: String) {
            var q = base(dataProtection)
            q[kSecAttrAccount as String] = path
            SecItemDelete(q as CFDictionary)
        }
    }
}

extension FolderHands {
    /// NSOpenPanel for one folder — as a sheet on the app's window (the page
    /// keeps running), alone when there is none.
    @MainActor static func choose(title: String) async -> URL? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.message = title
        return await withCheckedContinuation { (done: CheckedContinuation<URL?, Never>) in
            let finish: (NSApplication.ModalResponse) -> Void = { response in
                done.resume(returning: response == .OK ? panel.url : nil)
            }
            if let window = NSApp.keyWindow ?? NSApp.mainWindow ?? NSApp.windows.first(where: { $0.isVisible }) {
                panel.beginSheetModal(for: window, completionHandler: finish)
            } else {
                panel.begin(completionHandler: finish)
            }
        }
    }
}
#endif
