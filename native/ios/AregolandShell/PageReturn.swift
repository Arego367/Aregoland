import Foundation

/// When the shell loads its page again (5492) — pure Swift, Foundation only,
/// so `native/ios/checks/PageReturnCheck.swift` compiles it alone on the Mac
/// before every Apple build (`page_return_check` in devices/apple-common.sh).
///
/// 3567 loaded the start page once when the system ended the page's process.
/// On 29.11.2026 the test iPhone's WebContent process was killed for memory
/// (jetsam highwater, 1.8 GB) and the page stood black for 2 h 20 min with the
/// app alive: that one load brought nothing back, and nothing tried again —
/// there was no handler for a failed load and no second look. The rule now:
/// a page that has not drawn since its process ended or its load failed is
/// loaded again, with a growing pause, until one finishes; and the shell looks
/// again when the app comes to the front.
struct PageReturn: Equatable {
    enum Event: Equatable {
        /// The shell just asked for the start page (the first load or one of ours).
        case loadAsked
        /// The main frame committed a new document — the page draws.
        case committed
        /// The page finished loading.
        case finished
        /// The main frame's load failed before or after commit; `cancelled` is
        /// our own next load replacing it (NSURLErrorCancelled) — no failure.
        case loadFailed(cancelled: Bool)
        /// The system ended the page's process (memory, a crash, long background).
        case terminated
        /// The look-again timer of a load of ours ran out with no commit.
        case watchdog
        /// The app came to the front.
        case becameActive
    }

    enum Action: Equatable {
        case none
        /// Load the start page now (and arm the watchdog).
        case loadNow
        /// Load the start page after this many seconds (and arm the watchdog then).
        case loadAfter(Double)
    }

    /// A load of ours that has not committed after this long is made again.
    static let watchdogSeconds: Double = 60

    /// The pause before the n-th try in a row (n from 1): the first at once —
    /// a page killed for memory once comes straight back — then growing, so a
    /// page that dies on every load does not reload without pause.
    static func pause(forTry n: Int) -> Double {
        let steps: [Double] = [0, 2, 5, 15, 30]
        return n <= 0 ? 0 : (n <= steps.count ? steps[n - 1] : 60)
    }

    /// 5496: the age of the page's process above which the shell renews it at
    /// the page's own next reload. On the test iPhone the one WebContent
    /// process kept growing across the page's reloads (~40 MB/h; 1.07 GB at
    /// 18 h, 1.8–2.5 GB and killed for memory at 42–63 h, the page itself only
    /// 12 min old) — WebKit keeps the process across a same-origin reload and
    /// what the old page let go does not come back. 12 h stays near 0.5 GB.
    static let renewAfterSeconds: Double = 12 * 60 * 60

    /// 5496: whether the page's own reload is made in a fresh process instead
    /// (a new web view on the same data store). Only at a reload — the old page
    /// is leaving anyway, nothing typed is lost — and not while the camera or
    /// the microphone runs.
    static func renewAtReload(processAgeSeconds: Double, capturing: Bool) -> Bool {
        !capturing && processAgeSeconds >= renewAfterSeconds
    }

    /// Tries in a row since the page last finished.
    private(set) var tries = 0
    /// The page has not drawn since its process ended or a load failed.
    private(set) var broken = false
    /// A load is out and no document committed yet.
    private(set) var waiting = false

    mutating func on(_ event: Event) -> Action {
        switch event {
        case .loadAsked:
            waiting = true
            return .none
        case .committed:
            waiting = false
            broken = false
            return .none
        case .finished:
            waiting = false
            broken = false
            tries = 0
            return .none
        case .loadFailed(let cancelled):
            if cancelled { return .none }
            waiting = false
            return again()
        case .terminated:
            waiting = false
            return again()
        case .watchdog:
            guard waiting else { return .none }
            return again()
        case .becameActive:
            // A timer does not run while the app is away; a page still broken
            // when it comes back is loaded at once.
            return broken ? .loadNow : .none
        }
    }

    private mutating func again() -> Action {
        broken = true
        tries += 1
        let p = PageReturn.pause(forTry: tries)
        return p == 0 ? .loadNow : .loadAfter(p)
    }
}
