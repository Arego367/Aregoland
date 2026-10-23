import Foundation
import WebKit
#if os(iOS)
import UIKit
#endif

/// The test app (3653d, card 0.130; Aras 3653a: „die Test-App nur nachbauen vom
/// Original und diese eine Funktion einfügen"). The target `AregolandTest`
/// (project.yml) compiles this shell with `TEST_APP`: its own bundle id
/// (`eu.aregoland.app.test`), so the system keeps it apart from the real app —
/// its own sandbox, keychain group and push token. The one function: its page
/// is https://dev.aregoland.eu, the test server's, never the embedded bundle,
/// and `get_world` answers `test`. A test device is read from a distance: the
/// page is inspectable from the Mac, and the iPhone does not lock itself.
///
/// The store target `Aregoland` compiles none of that; it only clears, once
/// per start, what the switch „Testumgebung" (3461x, gone) left behind.
enum TestApp {
    #if TEST_APP
    static let startURL = URL(string: "https://dev.aregoland.eu/")!

    static func matches(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == "dev.aregoland.eu" && (url.port == nil || url.port == 443)
    }

    static func matches(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == "https" && origin.host == "dev.aregoland.eu" && (origin.port == 0 || origin.port == 443)
    }

    /// 3489go: the page can be read from the Mac's Safari Web Inspector (cable,
    /// Develop menu), so a test device that falls silent shows its console.
    static func applyInspectable(_ view: WKWebView) {
        if #available(iOS 16.4, macOS 13.3, *) {
            DispatchQueue.main.async { view.isInspectable = true }
        }
    }

    /// 3489fw/3624: a test device stays awake — the page's wake lock does
    /// nothing inside this WebView, and WebKit turns the auto-lock flag back on
    /// after its own media ends; a keeper sets it again while the app is in front.
    static func applyScreenStaysOn() {
        #if os(iOS)
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = true
            guard screenKeeper == nil else { return }
            screenKeeper = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in
                if !UIApplication.shared.isIdleTimerDisabled { UIApplication.shared.isIdleTimerDisabled = true }
            }
        }
        #endif
    }

    #if os(iOS)
    private static var screenKeeper: Timer?
    #endif
    #else
    /// What the switch left in this install: the test world's file store (it
    /// may hold the own-data copy), the world word and dev's web storage. A
    /// no-op once they are gone.
    static func forgetTestWorld() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: support.appendingPathComponent("\(AppStore.dirName)-test", isDirectory: true))
        UserDefaults.standard.removeObject(forKey: "aregoland.world")
        DispatchQueue.main.async {
            let store = WKWebsiteDataStore.default()
            store.fetchDataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes()) { records in
                let dev = records.filter { $0.displayName.contains("dev.aregoland") }
                if !dev.isEmpty { store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: dev) {} }
            }
        }
    }
    #endif
}
