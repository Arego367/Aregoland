import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves the bundle built into the app (folder `web` in the app bundle, filled
/// from the repo's dist/ by scripts/embed-web-bundle.sh) under the shell's
/// origin — 0.91 „Serving the bundle". Stage 1 has one source only; the
/// over-the-air folder in front of it comes with stage 3.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {

    private let root = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
    /// The same policy as in Tauri, written into the bundle at build time from
    /// app.security.csp in tauri.conf.json — never a value of this file.
    private lazy var contentSecurityPolicy: String = {
        guard let url = Bundle.main.url(forResource: "content-security-policy", withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "default-src 'none'" }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, ShellOrigin.matches(url), let path = normalize(url.path) else {
            respond(task, status: 404, mime: "text/plain", data: Data(), url: task.request.url)
            return
        }
        var file = root.appendingPathComponent(path)
        if !FileManager.default.fileExists(atPath: file.path), !(path.split(separator: "/").last ?? "").contains(".") {
            file = root.appendingPathComponent("index.html") // a route of the single-page app
        }
        guard let data = try? Data(contentsOf: file) else {
            respond(task, status: 404, mime: "text/plain", data: Data(), url: url)
            return
        }
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        respond(task, status: 200, mime: file.pathExtension == "wasm" ? "application/wasm" : mime, data: data, url: url)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    /// Plain segments only; `..`, empty and NUL segments are not served (0.91 „Path safety").
    private func normalize(_ raw: String) -> String? {
        let trimmed = raw.hasPrefix("/") ? String(raw.dropFirst()) : raw
        if trimmed.isEmpty { return "index.html" }
        for segment in trimmed.split(separator: "/", omittingEmptySubsequences: false) {
            if segment.isEmpty || segment == "." || segment == ".." || segment.contains("\0") { return nil }
        }
        return trimmed
    }

    private func respond(_ task: WKURLSchemeTask, status: Int, mime: String, data: Data, url: URL?) {
        var headers = ["Content-Type": mime, "Content-Length": String(data.count)]
        if mime == "text/html" {
            headers["Content-Security-Policy"] = contentSecurityPolicy
            headers["Cache-Control"] = "no-store"
        }
        let response = HTTPURLResponse(url: url ?? ShellOrigin.bundleStartURL, statusCode: status,
                                       httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
}
