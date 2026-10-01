// iOS shell — stage 1 skeleton (cover sheet 2711).
//
// The same design as the Android stage-1 shell (native/android): one WebView
// carrying the embedded bundle, the seam (`__TAURI_INTERNALS__`, card 0.91)
// given by native/shared/ipc-shim.js, a closed list of commands behind it.
// Plan, stages and the open questions (Q1: Kotlin Multiplatform or Swift for
// this host): Doku/Operations/Native-Shells.md. NOT BUILT on a Mac yet — see
// native/ios/README.md for how the Xcode project is made from these files.

import SwiftUI

@main
struct AregolandShellApp: App {
    var body: some Scene {
        WindowGroup {
            ShellWebView()
                .ignoresSafeArea()
        }
    }
}
