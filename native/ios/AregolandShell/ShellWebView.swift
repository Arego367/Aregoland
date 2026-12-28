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
    func makeUIView(context: Context) -> ShellHost { ShellHost(context.coordinator) }
    func updateUIView(_ uiView: ShellHost, context: Context) {}
}
typealias ShellPlatformView = UIView
#else
struct ShellWebView: NSViewRepresentable {
    func makeCoordinator() -> ShellCoordinator { ShellCoordinator() }
    func makeNSView(context: Context) -> ShellHost { ShellHost(context.coordinator) }
    func updateNSView(_ nsView: ShellHost, context: Context) {}
}
typealias ShellPlatformView = NSView
#endif

/// Holds the page's web view (5496) so the shell can put a fresh one in its
/// place: WebKit keeps the page's process across the page's own reloads and
/// that process grows over days until the system kills it (PageReturn
/// `renewAfterSeconds`). A new web view is a new process; it shares the old
/// one's data store, so the page finds its storage as it left it.
final class ShellHost: ShellPlatformView {
    private let coordinator: ShellCoordinator
    private(set) var webView: WKWebView

    init(_ coordinator: ShellCoordinator) {
        self.coordinator = coordinator
        webView = makeShellWebView(coordinator, store: nil, url: ShellOrigin.startURL)
        super.init(frame: .zero)
        place(webView)
        coordinator.host = self
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    private func place(_ view: WKWebView) {
        view.frame = bounds
        #if os(iOS)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        #else
        view.autoresizingMask = [.width, .height]
        #endif
        addSubview(view)
    }

    /// The page in a fresh web view (a fresh process) at `url`; the old view
    /// is let go, and with it its process.
    ///
    /// 6620: letting go of the view was not enough. On 18.12 the Mac test app's
    /// old view outlived its removal, its page (cancelled reload) asked for the
    /// new build again, and with no delegate left that load went through: an
    /// invisible page without the seam (`ipc_unavailable`, no frames) held the
    /// app's one-instance lock for hours while the window showed „Aregoland ist
    /// in einem anderen Fenster offen". So the old page's document is ended
    /// first (a blank page — its unload frees the lock and stops its code), and
    /// a retired delegate refuses every further navigation of that view.
    ///
    /// 6694: also the way back after the system ended the page's process
    /// (`ended` — no document is left to end) or a page of ours never spoke;
    /// `why` and `counted` as in `ShellCoordinator.loadStart`.
    func renew(at url: URL, why: String = "renewed", counted: Bool = false, ended: Bool = false) {
        let old = webView
        old.navigationDelegate = RetiredPage.shared
        old.uiDelegate = nil
        old.stopLoading()
        old.configuration.userContentController.removeAllScriptMessageHandlers()
        if !ended { old.loadHTMLString("", baseURL: nil) }
        let fresh = makeShellWebView(coordinator, store: old.configuration.websiteDataStore, url: url, why: why, counted: counted)
        place(fresh)
        webView = fresh
        old.removeFromSuperview()
    }
}

/// 6620: the delegate of a web view `ShellHost.renew` let go — only the blank
/// page that ends the old document loads; any other navigation is refused, so a
/// view that outlives its removal never runs the app a second time unseen.
final class RetiredPage: NSObject, WKNavigationDelegate {
    static let shared = RetiredPage()

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? "about:blank"
        decisionHandler(url == "about:blank" ? .allow : .cancel)
    }
}

/// A web view with the shell's settings, loading `url`. `store` is the data
/// store of the view it replaces (5496); nil = the app's first view.
private func makeShellWebView(_ coordinator: ShellCoordinator, store: WKWebsiteDataStore?, url: URL,
                              why: String = "start", counted: Bool = false) -> WKWebView {
    let config = WKWebViewConfiguration()
    if let store {
        config.websiteDataStore = store
        // 6694: this page replaces one the shell retired — it may take the
        // app's one-instance lock when that one's hung process still holds it
        // (src/app/lib/app-instance.ts).
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__aregolandPageReplaced = true;",
            injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
    } else {
        #if DEBUG
        if DebugDriver.fresh { DebugDriver.freshStart(config) }
        #endif
    }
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
    coordinator.loadStart(view, url: url, why: why, armWatchdog: store != nil, counted: counted)
    #if DEBUG
    DebugStage.note("web view made, loading \(url.absoluteString)")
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
    /// 5496: the page's aged process renewed at its own reload (`webRenewals`).
    static var renewals = 0
    /// 5496: when the page's current process started — with its web view, or
    /// after the system ended the one before (the next load starts a new one).
    /// 6694: here, so that the test page can read its age (`webProcessMin`).
    static var processSince = Date()
}

final class ShellCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    let ipc = IpcHandler()

    /// 5492: when the page is loaded again (PageReturn.swift).
    private var pageReturn = PageReturn()
    private var pending: DispatchWorkItem?
    private weak var view: WKWebView?
    private var activeObserver: NSObjectProtocol?
    /// 5496: the view that can put a fresh web view in place of this one.
    weak var host: ShellHost?
    /// 6694: asks the page whether it still answers (PageReturn `askEverySeconds`).
    private var asking: Timer?
    /// 6694: since when a question to the page stands unanswered.
    private var askedSince: Date?

    override init() {
        super.init()
        ipc.heard = { [weak self] in self?.pageSpoke() }
    }

    /// The app coming to the front looks whether the page is still broken.
    /// A renewed web view (5496) is watched in place of the old one.
    func watch(_ webView: WKWebView) {
        view = webView
        PageCounts.processSince = Date()
        askedSince = nil
        guard activeObserver == nil else { return }
        asking = Timer.scheduledTimer(withTimeInterval: PageReturn.askEverySeconds, repeats: true) { [weak self] _ in
            self?.askPage()
        }
        #if os(iOS)
        let name = UIApplication.didBecomeActiveNotification
        #else
        let name = NSApplication.didBecomeActiveNotification
        #endif
        activeObserver = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            guard let self, let view = self.view else { return }
            self.askedSince = nil // the page could not answer while the app was away
            self.act(self.pageReturn.on(.becameActive), view, why: "came to the front", fresh: true)
        }
    }

    /// 6694: one question to the page, only while the app is in front. The
    /// system ending the page's process should reach us as a callback; on
    /// 19.12 and 21.12 the page stayed away and no later sign was looked for.
    private func askPage() {
        #if os(iOS)
        let front = UIApplication.shared.applicationState == .active
        #else
        let front = NSApplication.shared.isActive
        #endif
        guard front, let view, !pageReturn.returning else {
            askedSince = nil
            return
        }
        if let since = askedSince {
            guard Date().timeIntervalSince(since) >= PageReturn.noAnswerSeconds else { return }
            askedSince = nil
            NSLog("KZPAGE the page does not answer")
            act(pageReturn.on(.noAnswer), view, why: "no answer", fresh: true)
            return
        }
        askedSince = Date()
        view.evaluateJavaScript("1") { [weak self, weak view] _, error in
            guard let self, let view, view === self.view else { return }
            // An error that names the ended process is no answer: the question stays open.
            if let error = error as? WKError, error.code == .webContentProcessTerminated { return }
            self.askedSince = nil
        }
    }

    deinit {
        asking?.invalidate()
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }

    /// Loads the start page; a load of ours (not the first) gets a watchdog:
    /// no commit within `PageReturn.watchdogSeconds` → again; `didCommit` arms
    /// it once more for the page's first word (6694).
    func loadStart(_ webView: WKWebView, url: URL = ShellOrigin.startURL, why: String,
                   armWatchdog: Bool = true, counted: Bool = true) {
        pending?.cancel()
        pending = nil
        NSLog("KZPAGE load %@ (%@, try %ld)", url.absoluteString, why, pageReturn.tries)
        _ = pageReturn.on(.loadAsked(watched: armWatchdog))
        webView.load(URLRequest(url: url))
        guard armWatchdog else { return }
        if counted { PageCounts.reloads += 1 }
        lookAgain(webView, why: "no page")
    }

    /// The watchdog of a load of ours: still no commit, or no word, when it runs out → again.
    private func lookAgain(_ webView: WKWebView, why: String) {
        pending?.cancel()
        let work = DispatchWorkItem { [weak self, weak webView] in
            guard let self, let webView else { return }
            self.act(self.pageReturn.on(.watchdog), webView, why: "\(why) after \(Int(PageReturn.watchdogSeconds)) s", fresh: true)
        }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + PageReturn.watchdogSeconds, execute: work)
    }

    /// `fresh`: in a new web view (6694) — the old one lost its process
    /// (`ended`) or its page never came or never spoke.
    private func act(_ action: PageReturn.Action, _ webView: WKWebView, why: String, fresh: Bool = false, ended: Bool = false) {
        let seconds: Double
        switch action {
        case .none: return
        case .loadNow: seconds = 0
        case .loadAfter(let s): seconds = s
        }
        pending?.cancel()
        NSLog("KZPAGE again in %.0f s (%@)", seconds, why)
        // Never inside the callback: `renew` lets go of the very view that calls.
        let work = DispatchWorkItem { [weak self, weak webView] in
            guard let self, let webView else { return }
            if fresh, let host = self.host, host.webView === webView {
                host.renew(at: ShellOrigin.startURL, why: why, counted: true, ended: ended)
            } else {
                self.loadStart(webView, why: why)
            }
        }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    /// 6694: the page called the shell — a load of ours is back.
    private func pageSpoke() {
        guard pageReturn.unheard else { return }
        _ = pageReturn.on(.spoke)
        pending?.cancel()
        pending = nil
        NSLog("KZPAGE the page speaks again")
    }

    /// A new document in the main frame: the old one's listeners are gone.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        _ = pageReturn.on(.committed)
        pending?.cancel()
        pending = nil
        if pageReturn.unheard { lookAgain(webView, why: "no word from the page") }
        ShellEvents.shared.pageStarted()
        #if os(iOS)
        ScreenCapture.shared.stopAll() // 5060: what the old page shared ends
        #endif
    }

    /// 3567: the system ends the page's process (memory, a long time in the
    /// background); without a new load the window stays black for good. 5492:
    /// that one load is not trusted — PageReturn tries again until a page speaks (6694), each time in a fresh web view.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        PageCounts.ends += 1
        PageCounts.processSince = Date()
        NSLog("KZPAGE the page's process ended")
        act(pageReturn.on(.terminated), webView, why: "process ended", fresh: true, ended: true)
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
        if ShellDownloads.takes(navigationAction) {
            decisionHandler(.download)
            return
        }
        if mainFrame, navigationAction.navigationType == .reload, let url, ShellOrigin.matches(url),
           let host, host.webView === webView, renewAtReload(webView) {
            decisionHandler(.cancel)
            PageCounts.renewals += 1
            NSLog("KZPAGE renewing the page's process at its reload (%.1f h old)", Date().timeIntervalSince(PageCounts.processSince) / 3600)
            DispatchQueue.main.async { host.renew(at: url) }
            return
        }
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

    /// 7169: a file the page saves (ShellDownloads.swift).
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = ShellDownloads.shared
    }

    /// 5496: the page's own reload goes to a fresh process once its process aged.
    private func renewAtReload(_ webView: WKWebView) -> Bool {
        let capturing = webView.cameraCaptureState != .none || webView.microphoneCaptureState != .none
        return PageReturn.renewAtReload(processAgeSeconds: Date().timeIntervalSince(PageCounts.processSince), capturing: capturing)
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
        if !pageReturn.unheard {
            pending?.cancel()
            pending = nil
        }
        #if DEBUG
        DebugStage.note("page finished: \(webView.url?.absoluteString ?? "-")")
        if DebugProbe.wanted { DebugProbe.run(in: webView) }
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
