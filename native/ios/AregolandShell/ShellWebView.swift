import SwiftUI
import WebKit

/// The page's origin on iOS. There is no Tauri iOS app, so there is no origin to
/// keep (0.91 „The origin") — but it must not be `localhost`: the bundle's
/// `isEmbeddedShell()` treats that host as the backend and would stop sending
/// its calls through `native_http_request`.
enum ShellOrigin {
    static let scheme = "aregoland"
    static let host = "app.localhost"
    static let startURL = URL(string: "\(scheme)://\(host)/")!

    static func matches(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == scheme && url.host == host && url.port == nil
    }

    static func matches(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == scheme && origin.host == host && origin.port == 0
    }
}

struct ShellWebView: UIViewRepresentable {

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: ShellOrigin.scheme)
        // Calls start audio and video without a tap on the element.
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        // The shim: main frame only, at document start, in the page's world.
        if let shimURL = Bundle.main.url(forResource: "ipc-shim", withExtension: "js"),
           let shim = try? String(contentsOf: shimURL, encoding: .utf8) {
            config.userContentController.addUserScript(
                WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        }
        config.userContentController.addScriptMessageHandler(
            context.coordinator.ipc, contentWorld: .page, name: IpcHandler.name)

        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.load(URLRequest(url: ShellOrigin.startURL))
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let ipc = IpcHandler()

        /// The main frame stays on the bundle's origin; any other link opens outside.
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let url = navigationAction.request.url
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            if !mainFrame || ShellOrigin.matches(url) {
                decisionHandler(.allow)
                return
            }
            if let url, ["https", "http", "mailto", "tel"].contains(url.scheme ?? "") {
                UIApplication.shared.open(url)
            }
            decisionHandler(.cancel)
        }
    }
}
