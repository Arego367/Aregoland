#if DEBUG && os(macOS)
import Foundation
import WebKit

/// The measurement of the Mac's folder hands (4238, card 10 10.61) — Debug
/// builds only, and only when started with `-KZFolderProbe YES` (the UI test
/// FolderTests does that in `mac-build`). Picking needs a person, so the probe
/// takes a fresh folder in the app's own temporary folder as if it had been
/// picked (`adopt`: bookmark into the keychain, watch on), drops everything in
/// memory and opens it again from the keychain alone, and then drives the
/// commands **through the page** (`__TAURI_INTERNALS__.invoke`, the way the
/// runner calls them): the guard, a download in two pieces, the read back, the
/// stamp after FSEvents, links and `..` refused, free space, removal, forget.
/// The answer is printed (`KZFOLDER {…}`) and laid over the page as one line
/// the UI test reads.
enum FolderProbe {
    static var wanted: Bool { ProcessInfo.processInfo.arguments.contains("-KZFolderProbe") }

    static func run(in webView: WKWebView) {
        DebugStage.note("folder probe started")
        let fm = FileManager.default
        let tag = UUID().uuidString.prefix(8)
        let root = fm.temporaryDirectory.appendingPathComponent("kz-folder-probe-\(tag)", isDirectory: true).standardizedFileURL
        let outside = fm.temporaryDirectory.appendingPathComponent("kz-folder-outside-\(tag)", isDirectory: true).standardizedFileURL
        var native: [String: Any] = ["root": root.path]
        do {
            try fm.createDirectory(at: root, withIntermediateDirectories: true)
            try fm.createDirectory(at: outside, withIntermediateDirectories: true)
            try Data("geheim".utf8).write(to: outside.appendingPathComponent("secret.txt"))
            try fm.createSymbolicLink(at: root.appendingPathComponent("out"), withDestinationURL: outside)
            try FolderHands.shared.adopt(root)
            native["adopted"] = true
        } catch {
            native["adopted"] = "\(error)"
        }
        // The bookmark must carry the folder alone: memory gone, the keychain opens it.
        FolderHands.shared.debugReload()
        let events0 = FolderHands.shared.debugEvents, listings0 = FolderHands.shared.debugListings
        webView.callAsyncJavaScript(script, arguments: ["root": root.path], in: nil, in: .page) { result in
            var r: [String: Any] = [:]
            switch result {
            case .success(let value):
                if let text = value as? String, let data = text.data(using: .utf8),
                   let page = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { r = page }
                else { r["pageError"] = "no answer: \(String(describing: value))" }
            case .failure(let error):
                r["pageError"] = error.localizedDescription
            }
            native["fsEvents"] = FolderHands.shared.debugEvents - events0
            native["listings"] = FolderHands.shared.debugListings - listings0
            native["emptyFolderGone"] = !fm.fileExists(atPath: root.appendingPathComponent("sub").path)
            native["rootKept"] = fm.fileExists(atPath: root.path)
            native["outsideUntouched"] = !fm.fileExists(atPath: outside.appendingPathComponent("new.txt").path)
            // After folder_forget: the keychain no longer opens it either.
            FolderHands.shared.debugReload()
            let measured = native, page = r
            Task {
                var native = measured, r = page
                let roots = (try? await FolderHands.shared.dispatch("folder_roots", [:])) as? [String] ?? []
                native["forgottenInKeychain"] = !roots.contains(root.path)
                try? fm.removeItem(at: root)
                try? fm.removeItem(at: outside)
                r["native"] = native
                let json = (try? JSONSerialization.data(withJSONObject: r)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                let line = "KZFOLDER \(json)"
                print(line)
                DebugStage.note(line)
                await MainActor.run {
                    webView.callAsyncJavaScript(overlay, arguments: ["line": line], in: nil, in: .page) { _ in }
                }
            }
        }
    }

    private static let overlay = """
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.textContent = line;
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#fff;color:#000;font:11px monospace;word-break:break-all;padding:6px';
    document.body.appendChild(el);
    """

    private static let script = """
    const call = (cmd, args) => Promise.race([window.__TAURI_INTERNALS__.invoke(cmd, args),
        new Promise((_, no) => setTimeout(() => no(new Error(cmd + ': no answer after 10000 ms')), 10000))]);
    const err = (p) => p.then(() => 'answered', (e) => String(e));
    const b64 = (t) => btoa(String.fromCharCode(...new TextEncoder().encode(t)));
    const r = {};
    let stampCalls = 0;
    const stamp = () => { stampCalls += 1; return call('folder_stamp', { root }); };
    try {
        r.known = (await call('folder_roots', {})).includes(root);
        r.guard = await err(call('folder_list', { root: '/etc' }));
        const s0 = await stamp();
        r.stampRests = (await stamp()) === s0 && (await stamp()) === s0;
        await call('folder_write_chunk', { root, path: 'sub/a.txt', dataB64: b64('eins'), append: false });
        r.partHidden = (await call('folder_list', { root })).length === 0;
        await call('folder_write_chunk', { root, path: 'sub/a.txt', dataB64: b64('zwei'), append: true });
        await call('folder_write_done', { root, path: 'sub/a.txt' });
        const listed = await call('folder_list', { root });
        r.listed = listed.map((f) => f.path + ':' + f.size).join(',');
        r.mtime = listed.length === 1 && listed[0].mtime > 1600000000000;
        r.readBack = atob(await call('folder_read_chunk', { root, path: 'sub/a.txt', offset: 4, len: 100 }));
        const t0 = Date.now();
        let moved = false;
        while (!moved && Date.now() - t0 < 15000) {
            moved = (await stamp()) !== s0;
            if (!moved) await new Promise((done) => setTimeout(done, 500));
        }
        r.stampMoved = moved;
        r.stampMovedMs = Date.now() - t0;
        r.linkRead = await err(call('folder_read_chunk', { root, path: 'out/secret.txt', offset: 0, len: 10 }));
        r.linkWrite = await err(call('folder_write_chunk', { root, path: 'out/new.txt', dataB64: b64('x'), append: false }));
        r.dotdot = await err(call('folder_read_chunk', { root, path: '../x', offset: 0, len: 10 }));
        r.empty = await err(call('folder_read_chunk', { root, path: 'a//b', offset: 0, len: 10 }));
        r.free = await call('folder_free_space', { root });
        await call('folder_remove', { root, path: 'sub/a.txt' });
        r.removed = (await call('folder_list', { root })).length === 0;
        await call('folder_remove', { root, path: 'sub/a.txt' });
        r.removeTwice = true;
        await call('folder_forget', { root });
        r.forgotten = !(await call('folder_roots', {})).includes(root);
        r.afterForget = await err(call('folder_list', { root }));
    } catch (e) { r.error = String(e); }
    r.stampCalls = stampCalls;
    return JSON.stringify(r);
    """
}
#endif
