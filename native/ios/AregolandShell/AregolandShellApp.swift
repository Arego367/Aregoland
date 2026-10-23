// The Apple shell — one app for iPhone, iPad and Mac (cover sheets 2711, 3375).
//
// The same design as the Android shell (native/android): one WebView carrying
// the embedded bundle, the seam (`__TAURI_INTERNALS__`, card 0.91) given by
// native/shared/ipc-shim.js, a closed list of commands behind it. Built on the
// Mac through the device jobs — native/ios/README.md.

import SwiftUI

@main
struct AregolandShellApp: App {
    #if os(iOS)
    /// The APNs and PushKit registration at start (PushWake.swift); the notification
    /// permission is asked on use (3412d).
    @UIApplicationDelegateAdaptor(ShellAppDelegate.self) private var appDelegate
    #endif

    init() {
        // 3653d: the store app clears what the switch „Testumgebung" left (TestApp.swift).
        #if !TEST_APP
        TestApp.forgetTestWorld()
        #endif
        #if DEBUG
        setvbuf(stdout, nil, _IOLBF, 0) // the device checks read the console line by line (3375)
        #if TEST_APP
        let variant = "test app"
        #else
        let variant = "store app"
        #endif
        DebugStage.note("app init, \(variant) probe=\(DebugProbe.wanted) fresh=\(DebugDriver.fresh)")
        DebugStage.watchWindows()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            // 3435aj: no modifier beyond this one on the window's content. Since the
            // appear hook of 3489fw stood here, the Mac app opened no window at all
            // (bisected on the Mac: 8ee30cf3 green twice, d34fe5e99 and every later
            // commit with zero windows, no crash). The iPhone's stay-awake call
            // lives in ShellAppDelegate (PushWake.swift), on every activation.
            ShellWebView()
                .ignoresSafeArea()
        }
    }
}
