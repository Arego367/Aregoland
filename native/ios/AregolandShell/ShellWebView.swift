import SwiftUI
import WebKit

/// The page's origin on iOS. There is no Tauri iOS app, so there is no origin to
/// keep (0.91 „The origin") — but it must not be `localhost`: the bundle's
/// `isEmbeddedShell()` treats that host as the backend and would stop sending
/// its calls through `native_http_request`.
///
/// 3653d: in the test app (TestApp.swift) the page is https://dev.aregoland.eu,
/// and `matches` answers for that origin alone — the store app's for the bundle's.
enum ShellOrigin {
    static let scheme = "aregoland"
    static let host = "app.localhost"
    static let bundleStartURL = URL(string: "\(scheme)://\(host)/")!

    #if TEST_APP
    static var startURL: URL { TestApp.startURL }
    #else
    static var startURL: URL { bundleStartURL }
    #endif

    static func matches(_ url: URL?) -> Bool {
        guard let url else { return false }
        #if TEST_APP
        return TestApp.matches(url)
        #else
        return url.scheme == scheme && url.host == host && url.port == nil
        #endif
    }

    static func matches(_ origin: WKSecurityOrigin) -> Bool {
        #if TEST_APP
        return TestApp.matches(origin)
        #else
        return origin.protocol == scheme && origin.host == host && origin.port == 0
        #endif
    }
}

/// One view for iPhone, iPad and Mac (3375): the WebView and everything around
/// it is shared; only the SwiftUI wrapper and opening a link outside differ.
#if os(iOS)
struct ShellWebView: UIViewRepresentable {
    func makeCoordinator() -> ShellCoordinator { ShellCoordinator() }
    func makeUIView(context: Context) -> WKWebView { makeShellWebView(context.coordinator) }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
#else
struct ShellWebView: NSViewRepresentable {
    func makeCoordinator() -> ShellCoordinator { ShellCoordinator() }
    func makeNSView(context: Context) -> WKWebView { makeShellWebView(context.coordinator) }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
#endif

private func makeShellWebView(_ coordinator: ShellCoordinator) -> WKWebView {
    let config = WKWebViewConfiguration()
    #if DEBUG
    if DebugDriver.fresh { DebugDriver.freshStart(config) }
    #endif
    config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: ShellOrigin.scheme)
    // Calls start audio and video without a tap on the element.
    #if os(iOS)
    config.allowsInlineMediaPlayback = true
    #endif
    config.mediaTypesRequiringUserActionForPlayback = []

    // The shim: main frame only, at document start, in the page's world.
    if let shimURL = Bundle.main.url(forResource: "ipc-shim", withExtension: "js"),
       let shim = try? String(contentsOf: shimURL, encoding: .utf8) {
        config.userContentController.addUserScript(
            WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
    }
    #if DEBUG
    // The device checks see whether the page registered its push tokens (3375cn).
    if DebugDriver.scenario != nil {
        config.userContentController.addUserScript(WKUserScript(
            source: "window.addEventListener('aregoland-push-register', (e) => { (window.__kzPushRegister = window.__kzPushRegister || []).push(!!(e.detail && e.detail.ok)); });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
    }
    #endif
    config.userContentController.addScriptMessageHandler(
        coordinator.ipc, contentWorld: .page, name: IpcHandler.name)

    let view = WKWebView(frame: .zero, configuration: config)
    ShellEvents.shared.webView = view
    #if TEST_APP
    TestApp.applyInspectable(view)
    #endif
    view.navigationDelegate = coordinator
    view.uiDelegate = coordinator
    coordinator.watch(view)
    coordinator.loadStart(view, why: "start", armWatchdog: false)
    #if DEBUG
    DebugStage.note("web view made, loading \(ShellOrigin.startURL.absoluteString)")
    #endif
    return view
}

/// What the page went through since the app started (5492) — the test app's
/// `device_metrics` reports it (`webEnds`, `webLoadFails`, `webReloads`).
/// Written and read on the main thread only.
enum PageCounts {
    static var ends = 0
    static var loadFails = 0
    static var reloads = 0
}

final class ShellCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    let ipc = IpcHandler()

    /// 5492: when the page is loaded again (PageReturn.swift).
    private var pageReturn = PageReturn()
    private var pending: DispatchWorkItem?
    private weak var view: WKWebView?
    private var activeObserver: NSObjectProtocol?

    /// The app coming to the front looks whether the page is still broken.
    func watch(_ webView: WKWebView) {
        view = webView
        #if os(iOS)
        let name = UIApplication.didBecomeActiveNotification
        #else
        let name = NSApplication.didBecomeActiveNotification
        #endif
        activeObserver = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            guard let self, let view = self.view else { return }
            self.act(self.pageReturn.on(.becameActive), view, why: "came to the front")
        }
    }

    deinit {
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }

    /// Loads the start page; a load of ours (not the first) gets a watchdog:
    /// no commit within `PageReturn.watchdogSeconds` → again.
    func loadStart(_ webView: WKWebView, why: String, armWatchdog: Bool = true) {
        pending?.cancel()
        pending = nil
        NSLog("KZPAGE load %@ (%@, try %ld)", ShellOrigin.startURL.absoluteString, why, pageReturn.tries)
        _ = pageReturn.on(.loadAsked)
        webView.load(URLRequest(url: ShellOrigin.startURL))
        guard armWatchdog else { return }
        PageCounts.reloads += 1
        let work = DispatchWorkItem { [weak self, weak webView] in
            guard let self, let webView else { return }
            self.act(self.pageReturn.on(.watchdog), webView, why: "no page after \(Int(PageReturn.watchdogSeconds)) s")
        }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + PageReturn.watchdogSeconds, execute: work)
    }

    private func act(_ action: PageReturn.Action, _ webView: WKWebView, why: String) {
        switch action {
        case .none:
            return
        case .loadNow:
            loadStart(webView, why: why)
        case .loadAfter(let seconds):
            pending?.cancel()
            NSLog("KZPAGE again in %.0f s (%@)", seconds, why)
            let work = DispatchWorkItem { [weak self, weak webView] in
                guard let self, let webView else { return }
                self.loadStart(webView, why: why)
            }
            pending = work
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
        }
    }

    /// A new document in the main frame: the old one's listeners are gone.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        _ = pageReturn.on(.committed)
        pending?.cancel()
        pending = nil
        ShellEvents.shared.pageStarted()
        #if os(iOS)
        ScreenCapture.shared.stopAll() // 5060: what the old page shared ends
        #endif
    }

    /// 3567: the system ends the page's process (memory, a long time in the
    /// background); without a new load the window stays black for good. 5492:
    /// that one load is not trusted — PageReturn tries again until a page finishes.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        PageCounts.ends += 1
        NSLog("KZPAGE the page's process ended")
        act(pageReturn.on(.terminated), webView, why: "process ended")
    }

    /// 5492: a main-frame load that failed — before its commit (no network,
    /// refused) or after it. Our own next load cancels the one before: no failure.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        loadFailed(webView, error, phase: "before commit")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        loadFailed(webView, error, phase: "after commit")
    }

    private func loadFailed(_ webView: WKWebView, _ error: Error, phase: String) {
        let e = error as NSError
        let cancelled = (e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled)
            || (e.domain == "WebKitErrorDomain" && e.code == 102) // frame load interrupted by a policy change
        if !cancelled { PageCounts.loadFails += 1 }
        NSLog("KZPAGE load failed %@: %@ %ld%@", phase, e.domain, e.code, cancelled ? " (replaced)" : "")
        act(pageReturn.on(.loadFailed(cancelled: cancelled)), webView, why: "load failed \(phase)")
    }

    /// The main frame stays on the bundle's origin; any other link opens outside.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if !mainFrame || ShellOrigin.matches(url) {
            decisionHandler(.allow)
            return
        }
        // 3304q: `openid4vp` hands the EU-wallet request to the wallet app.
        if let url, ["https", "http", "mailto", "tel", "openid4vp"].contains(url.scheme ?? "") {
            #if os(iOS)
            UIApplication.shared.open(url)
            #else
            NSWorkspace.shared.open(url)
            #endif
        }
        decisionHandler(.cancel)
    }

    /// Camera and microphone only for the bundle's own page (calls, photos);
    /// the system still asks the person once with the texts of Info.plist.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(frame.isMainFrame && ShellOrigin.matches(origin) ? .grant : .deny)
    }

    /// The page finished: the tries in a row start again from nothing (5492).
    /// In Debug also the device checks' probe and driver (DebugProbe.swift, DebugDriver.swift).
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        _ = pageReturn.on(.finished)
        pending?.cancel()
        pending = nil
        #if DEBUG
        DebugStage.note("page finished: \(webView.url?.absoluteString ?? "-")")
        if DebugProbe.wanted { DebugProbe.run(in: webView) }
        #if os(macOS)
        if FolderProbe.wanted { FolderProbe.run(in: webView) } // 4238
        #endif
        DebugDriver.run(in: webView)
        #endif
    }

    #if os(macOS)
    /// The Mac's WebView shows no file picker by itself for <input type=file>.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    #endif
}
