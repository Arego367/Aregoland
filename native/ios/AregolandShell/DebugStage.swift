#if DEBUG
import Foundation
#if os(macOS)
import AppKit
#endif

/// Where a Debug start stands, into the system log (3435ag). A UI test's app
/// writes its stdout nowhere the job can read, and the Mac probe launch came up
/// with no window and no trace; `log show` reads these lines back after the
/// tests (devices/mac-build.sh). NSLog because print does not reach the log.
enum DebugStage {
    static func note(_ what: String) {
        NSLog("KZSTAGE %@", what)
    }

    /// The windows the app holds a few seconds after start — the one thing the
    /// probe run could not see from outside.
    static func watchWindows() {
        #if os(macOS)
        for delay in [2.0, 10.0, 30.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                let wins = NSApp.windows.map { w in
                    "\(type(of: w)) visible=\(w.isVisible) mini=\(w.isMiniaturized) frame=\(Int(w.frame.width))x\(Int(w.frame.height))@\(Int(w.frame.minX)),\(Int(w.frame.minY)) screen=\(w.screen != nil)"
                }
                note("windows after \(Int(delay)) s: \(wins.count) [\(wins.joined(separator: "; "))] active=\(NSApp.isActive) args=\(ProcessInfo.processInfo.arguments.dropFirst().joined(separator: " "))")
            }
        }
        #endif
    }
}
#endif
