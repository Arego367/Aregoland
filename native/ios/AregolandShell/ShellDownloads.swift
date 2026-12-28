import Foundation
import WebKit
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// 7169: a file the page saves (a recorded call, a file from the cloud, a data
/// export). A WKWebView whose delegate names no download drops every save
/// without a word (measured 28.12.2026 on the Mac: three saves, no file).
///
/// THE PLACE. On the Mac the person's Downloads folder. On iPhone and iPad an
/// app has no such folder; there it is the app's own folder in „Files", under
/// „On My iPhone" (Info.plist UIFileSharingEnabled and
/// LSSupportsOpeningDocumentsInPlace show it). Nothing else of the app lies in
/// it: its store and WebKit's data are under Library. A file is kept out of the
/// device backup, as the app's store is, so a recording leaves the phone only
/// by the person's own hand.
///
/// WebKit writes into the app's own temporary folder, and only the whole file
/// is put in its place, off the main thread. Given the Downloads folder itself,
/// WebKit asks the system for it on the main thread, and the app stood still
/// (measured 28.12.2026 on macOS 27: `sandbox_extension_issue` did not return).
///
/// HOW IT ENDED. `ended` and `openFolder` answer the page as the Linux shell's
/// `download_ended` and `download_folder_open` do (desktop/src-tauri/src/
/// linux_downloads.rs). Both name the save by its address, never by a path: the
/// page learns the folder's name only.
@MainActor
final class ShellDownloads: NSObject, WKDownloadDelegate {
    static let shared = ShellDownloads()

    private struct Save {
        let url: String
        var name = ""
        /// Where WebKit writes it.
        var part: URL?
        /// Where it lies.
        var file: URL?
        /// Whether the file is there; nil while it is being written.
        var saved: Bool?
        var waiting: [CheckedContinuation<Void, Never>] = []
    }

    /// So many saves are remembered; the oldest ended one goes first.
    private static let remembered = 50
    private var saves: [Save] = []

    /// Is this the page's own save? Only what the page itself holds; a link to
    /// another server opens outside, as before.
    static func takes(_ action: WKNavigationAction) -> Bool {
        action.shouldPerformDownload && action.sourceFrame.isMainFrame
            && ["blob", "data"].contains(action.request.url?.scheme ?? "")
    }

    private func at(_ url: String) -> Int {
        if let known = saves.firstIndex(where: { $0.url == url }) { return known }
        if saves.count >= Self.remembered, let oldest = saves.firstIndex(where: { $0.saved != nil }) { saves.remove(at: oldest) }
        saves.append(Save(url: url))
        return saves.count - 1
    }

    // MARK: the download

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let box = FileManager.default.temporaryDirectory.appendingPathComponent("save-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: box, withIntermediateDirectories: true)
        let part = box.appendingPathComponent("file")
        let i = at(Self.address(download))
        saves[i].name = suggestedFilename
        saves[i].part = part
        completionHandler(part)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let url = Self.address(download)
        let save = saves[at(url)]
        guard let part = save.part else { return end(url, file: nil) }
        Task.detached {
            var file: URL?
            do {
                file = try Self.put(part, name: save.name)
            } catch {
                Self.log(error)
            }
            await self.end(url, file: file)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        Self.log(error)
        end(Self.address(download), file: nil)
    }

    private func end(_ url: String, file: URL?) {
        let i = at(url)
        guard saves[i].saved == nil else { return }
        if let part = saves[i].part { try? FileManager.default.removeItem(at: part.deletingLastPathComponent()) }
        saves[i].file = file
        saves[i].saved = file != nil
        let waiting = saves[i].waiting
        saves[i].waiting = []
        waiting.forEach { $0.resume() }
    }

    /// No name: it can tell who was called.
    private nonisolated static func log(_ error: Error) {
        let e = error as NSError
        NSLog("AregoSave a file could not be saved: %@ %ld", e.domain, e.code)
    }

    private static func address(_ download: WKDownload) -> String {
        download.originalRequest?.url?.absoluteString ?? ""
    }

    // MARK: what the page asks

    /// Waits for the end: the folder's name as the person reads it, nil when the file could not be saved.
    func ended(_ url: String) async -> String? {
        let i = at(url)
        if saves[i].saved == nil {
            await withCheckedContinuation { saves[i].waiting.append($0) }
        }
        guard let save = saves.first(where: { $0.url == url }), save.saved == true, let file = save.file else { return nil }
        #if os(iOS)
        // „Files" shows the folder under the app's name.
        return Bundle.main.infoDictionary?["CFBundleDisplayName"] as? String ?? file.deletingLastPathComponent().lastPathComponent
        #else
        return FileManager.default.displayName(atPath: file.deletingLastPathComponent().path)
        #endif
    }

    func openFolder(_ url: String) async throws {
        guard let file = saves.first(where: { $0.url == url && $0.saved == true })?.file else {
            throw CommandError("nothing saved from this address")
        }
        let folder = file.deletingLastPathComponent()
        #if os(iOS)
        var place = URLComponents()
        place.scheme = "shareddocuments"
        place.host = ""
        place.path = folder.path
        guard let target = place.url, await UIApplication.shared.open(target) else { throw CommandError("Files does not open") }
        #else
        if FileManager.default.fileExists(atPath: file.path) {
            NSWorkspace.shared.activateFileViewerSelecting([file])
        } else if !NSWorkspace.shared.open(folder) {
            throw CommandError("the folder is gone")
        }
        #endif
    }

    // MARK: the place

    /// Puts the whole file into the person's folder under its name.
    private nonisolated static func put(_ part: URL, name: String) throws -> URL {
        #if os(iOS)
        let place = FileManager.SearchPathDirectory.documentDirectory
        #else
        let place = FileManager.SearchPathDirectory.downloadsDirectory
        #endif
        let folder = try FileManager.default.url(for: place, in: .userDomainMask, appropriateFor: nil, create: true)
        var file = freeName(in: folder, for: name)
        try FileManager.default.moveItem(at: part, to: file)
        #if os(iOS)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
        #endif
        return file
    }

    /// A taken name gets a number.
    private nonisolated static func freeName(in folder: URL, for suggested: String) -> URL {
        var name = (suggested as NSString).lastPathComponent
        while name.hasPrefix(".") { name.removeFirst() }
        if name.isEmpty || name == "/" { name = "Aregoland" }
        let stem = (name as NSString).deletingPathExtension
        let ending = (name as NSString).pathExtension
        var file = folder.appendingPathComponent(name)
        var n = 1
        while FileManager.default.fileExists(atPath: file.path) {
            file = folder.appendingPathComponent(ending.isEmpty ? "\(stem) (\(n))" : "\(stem) (\(n)).\(ending)")
            n += 1
        }
        return file
    }
}
