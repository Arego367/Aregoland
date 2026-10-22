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
        #if DEBUG
        setvbuf(stdout, nil, _IOLBF, 0) // the device checks read the console line by line (3375)
        DebugStage.note("app init, world=\(ShellWorld.current.rawValue) probe=\(DebugProbe.wanted) fresh=\(DebugDriver.fresh)")
        DebugStage.watchWindows()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            ShellWebView()
                .ignoresSafeArea()
                .onAppear {
                    ShellWorld.applyScreenStaysOn() // 3489fw: a test device stays awake
                    #if DEBUG
                    DebugStage.note("window content appeared")
                    #endif
                }
        }
    }
}
