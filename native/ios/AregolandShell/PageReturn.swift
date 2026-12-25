import Foundation

/// When the shell loads its page again (5492) — pure Swift, Foundation only.
///
/// 3567 loaded the start page once when the system ended the page's process.
/// On 29.11.2026 the test iPhone's WebContent process was killed for memory
/// (jetsam highwater, 1.8 GB) and the page stood black for 2 h 20 min with the
/// app alive: that one load brought nothing back, and nothing tried again —
/// there was no handler for a failed load and no second look. The rule now:
/// a page that has not drawn since its process ended or its load failed is
/// loaded again, with a growing pause, until one finishes; and the shell looks
/// again when the app comes to the front.
///
/// 6694: on 19.12 and 21.12.2026 the same phone's page was killed for memory
/// again (1.7 GB) and stayed away until the keeper restarted the app 20 min
/// later. A document that committed or finished was taken for a page that
/// runs; nobody looked whether it did. Now a load of ours counts as back only
/// once the page has spoken to the shell (IpcHandler `heard`), and a page whose
/// process ended or that stayed silent comes back in a fresh web view
/// (`ShellHost.renew`), not in the one that lost its process.
struct PageReturn: Equatable {
    enum Event: Equatable {
        /// The shell just asked for the start page; `watched` = a load of ours
        /// after the first — it must commit, and then the page must speak.
        case loadAsked(watched: Bool)
        /// The main frame committed a new document — the page draws.
        case committed
        /// The page finished loading.
        case finished
        /// The page called the shell — its code runs.
        case spoke
        /// The main frame's load failed before or after commit; `cancelled` is
        /// our own next load replacing it (NSURLErrorCancelled) — no failure.
        case loadFailed(cancelled: Bool)
        /// The system ended the page's process (memory, a crash, long background).
        case terminated
        /// The look-again timer of a load of ours ran out: no commit, or no word after it.
        case watchdog
        /// 6694: the page on screen did not answer the shell for `noAnswerSeconds`.
        case noAnswer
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

    /// A load of ours that has not committed after this long is made again;
    /// the page that did commit has as long once more to speak (6694).
    static let watchdogSeconds: Double = 60

    /// 6694: while the app is in front the shell asks its page this often
    /// whether it still answers — the system's word that a process ended is not
    /// the only sign …
    static let askEverySeconds: Double = 60
    /// … and a page that answered nothing for this long is loaded again. Long
    /// enough for a page that is only busy.
    static let noAnswerSeconds: Double = 180

    /// 6694: pages in a row that drew but never spoke, after which the shell
    /// stops loading: a start screen that says why it cannot go on (the vault
    /// does not open) calls nothing, and a person must be able to read it.
    static let silentPagesMax = 3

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
    /// what the old page let go does not come back.
    /// 6694: 12 h was too late. From 23 to 25.12.2026 the phone's page process
    /// ended after 7 to 11 h each time (1450 MiB seen at 7.6 h), so no renewal
    /// ever came first. 4 h lies well before the earliest end. The test page
    /// reads this bound (`webRenewAfterMin`) and reloads itself past it.
    static let renewAfterSeconds: Double = 4 * 60 * 60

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
    /// The load that is out is one of ours after the first.
    private var watched = false
    /// 6694: a page of ours has committed and not spoken yet.
    private(set) var unheard = false
    /// 6694: pages in a row that never spoke.
    private var silentPages = 0

    mutating func on(_ event: Event) -> Action {
        switch event {
        case .loadAsked(let watched):
            waiting = true
            unheard = false
            self.watched = watched
            return .none
        case .committed:
            waiting = false
            broken = false
            unheard = watched
            watched = false
            return .none
        case .finished:
            waiting = false
            broken = false
            if !unheard { tries = 0 }
            return .none
        case .spoke:
            // Before the commit it is the old document that speaks.
            guard unheard else { return .none }
            unheard = false
            tries = 0
            silentPages = 0
            return .none
        case .loadFailed(let cancelled):
            if cancelled { return .none }
            waiting = false
            unheard = false
            return again()
        case .terminated:
            waiting = false
            unheard = false
            return again()
        case .noAnswer:
            // A load that is out, or a try that waits its pause, is watched already.
            guard !returning else { return .none }
            return again()
        case .watchdog:
            if unheard {
                unheard = false
                silentPages += 1
                return silentPages < PageReturn.silentPagesMax ? again() : .none
            }
            guard waiting else { return .none }
            return again()
        case .becameActive:
            // A timer does not run while the app is away; a page still broken
            // when it comes back is loaded at once.
            return broken ? .loadNow : .none
        }
    }

    /// A load is out, its page has not spoken yet, or the next try waits its pause.
    var returning: Bool { waiting || unheard || broken }

    private mutating func again() -> Action {
        broken = true
        tries += 1
        let p = PageReturn.pause(forTry: tries)
        return p == 0 ? .loadNow : .loadAfter(p)
    }
}
