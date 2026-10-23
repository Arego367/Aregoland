import Foundation
import WebKit
#if os(iOS)
import UIKit
#endif

/// The two worlds of one install (3461x; the Android twin is
/// native/android/.../core/ShellWorld.kt, contract 0.91 `get_world`/`set_world`).
/// Aras 3461l: the switch „Testumgebung“ only changes the server, and nothing
/// done in the test world ever touches the real one.
///
///  - `.live`: the embedded bundle under aregoland://app.localhost, as always.
///  - `.test`: the page of https://dev.aregoland.eu, loaded from dev — so the
///    device runs dev's code, not its release's. Its own origin gives it its
///    own WebKit storage.
///
/// What WebKit does not separate by origin, the shell separates here: the file
/// store gets its own folder, and the test world gets only the plugin commands
/// that neither read nor write state the real world keeps (the wake key, call
/// contacts, queued call events, notification texts, quiet hours and switches).
/// Any other name is refused as missing, so the page falls back exactly as on a
/// shell without it.
enum ShellWorld: String {
    case live
    case test

    private static let key = "aregoland.world"

    /// Read once at start; changed only by `set_world` (never by a link or a push).
    static var current: ShellWorld = {
        #if DEBUG
        // 3435i: a fresh drive run (`-KZFresh`, DebugDriver) is a new device in the
        // real world. The test devices stand in the test world for good (3461ec),
        // and the fresh run's scenarios start at the language choice of the
        // embedded bundle — so this start reads live, and the stored word stays
        // for the device's next normal start.
        // 3435x: the same for the page probe (`-KZProbe`, ProbeTests): it measures
        // the embedded bundle, and a test device's stored word sent it into the
        // test run instead — no probe line, the check red.
        if DebugDriver.fresh || DebugProbe.wanted { return .live }
        #endif
        return ShellWorld(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .live
    }()

    static func save(_ world: ShellWorld) {
        UserDefaults.standard.set(world.rawValue, forKey: key)
        current = world
        applyScreenStaysOn()
        if let view = ShellEvents.shared.webView { applyInspectable(view) }
    }

    /// 3489fw: a test device stays awake. The test world's page asks for a screen
    /// wake lock, but inside this WebView that does nothing — the iPhone locked
    /// itself, iOS suspended the page, and the test device fell silent (the same
    /// way as 3489a/d). In the test world the shell turns the auto-lock off
    /// itself; back in the real world it is the person's setting again.
    static func applyScreenStaysOn() {
        #if os(iOS)
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = (current == .test)
            startScreenKeeper()
        }
        #endif
    }

    #if os(iOS)
    /// 3624: the auto-lock came back on by itself — the iPhone stood locked with
    /// its code while the test run was due, and every partner's pair room waited
    /// on it. The flag is the app's, but WebKit sets it too (its own media and
    /// call playback) and leaves it off when that ends. In the test world the
    /// shell sets it again whenever it finds it off; the timer runs only while
    /// the app is in front, which is exactly when the screen must stay on.
    private static var screenKeeper: Timer?

    private static func startScreenKeeper() {
        guard screenKeeper == nil else { return }
        screenKeeper = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in
            if current == .test && !UIApplication.shared.isIdleTimerDisabled {
                UIApplication.shared.isIdleTimerDisabled = true
            }
        }
    }
    #endif

    /// 3489go: the test world's page can be read from the Mac's Safari Web
    /// Inspector (cable, Develop menu), so a test device that falls silent shows
    /// its console and where its run stands. The real world's page never is.
    static func applyInspectable(_ view: WKWebView) {
        if #available(iOS 16.4, macOS 13.3, *) {
            DispatchQueue.main.async { view.isInspectable = (current == .test) }
        }
    }

    static let testScheme = "https"
    static let testHost = "dev.aregoland.eu"
    static let testStartURL = URL(string: "https://dev.aregoland.eu/")!

    func storeDir(_ base: String) -> String { self == .live ? base : "\(base)-test" }

    /// The same list as Android's TEST_PLUGIN_COMMANDS, as far as this shell has them.
    static let testPluginCommands: Set<String> = [
        "shell_info",
        "get_fcm_token",
        "request_notification_permission",
        "notification_permission_state",
        "open_notification_settings",
        "set_incoming_caller_name",
        "notify_call_screen_visible",
        "notify_call_ended",
        "cancel_incoming_call_notification",
        "register_listener",
        "remove_listener",
    ]

    func allowsPlugin(_ name: String) -> Bool { self == .live || ShellWorld.testPluginCommands.contains(name) }
}
