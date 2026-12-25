import Foundation
import WebKit
#if os(iOS)
import UIKit
import MetricKit
import os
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

    /// 3653aa: the same names as every shell's `device_metrics` (card 0.130):
    /// `memFootprint` (phys_footprint, bytes), `memAvail` (os_proc_available_memory,
    /// iPhone), `cpuMs` (process CPU time), `thermal` (ProcessInfo 0 nominal …
    /// 3 critical), `battery` 0–100 and `charging` (iPhone), `crashes`/`hangs`
    /// MetricKit reported since the last row (iPhone; MetricKit sends its
    /// diagnostics up to a day late); 5492 (iPhone and Mac since 6683): `webEnds`, `webLoadFails`,
    /// `webReloads` since the app started (PageReturn.swift), 5496 `webRenewals` and `shellBuild` (the build's UTC minute), and `memSysFree`
    /// — the phone's free and reclaimable memory (bytes), the one sign of the
    /// page's own process growing: its heap is no figure the app can read.
    static func deviceMetrics() async -> [String: Any] {
        var out: [String: Any] = [:]
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        if kr == KERN_SUCCESS { out["memFootprint"] = Int(info.phys_footprint) }
        var usage = rusage()
        if getrusage(RUSAGE_SELF, &usage) == 0 {
            let ms = { (t: timeval) in Int(t.tv_sec) * 1000 + Int(t.tv_usec) / 1000 }
            out["cpuMs"] = ms(usage.ru_utime) + ms(usage.ru_stime)
        }
        out["thermal"] = ProcessInfo.processInfo.thermalState.rawValue
        // 5492: the page's process ended, its loads failed, the shell loaded it again — since the app started.
        // 6683: on the Mac too — its shell renews the aged page (5496) as the iPhone's
        // does; without `webRenewals` the page counted each renewal as a restart
        // (grosseltern's neustart alarm, 20.12) and no row told a renewal, a
        // process end or the page's own reload apart.
        let page = await MainActor.run { (PageCounts.ends, PageCounts.loadFails, PageCounts.reloads, PageCounts.renewals, PageCounts.processSince) }
        out["webEnds"] = page.0
        out["webLoadFails"] = page.1
        out["webReloads"] = page.2
        // 5496: the page's aged process renewed at its reload — the page's
        // start counter (testmode/metrics.ts) reads it as the Linux shell's.
        out["webRenewals"] = page.3
        // 6694: from which process age (minutes) a reload is made in a fresh
        // process — the test page reloads itself past it (testmode/new-code.ts).
        out["webRenewAfterMin"] = Int(PageReturn.renewAfterSeconds / 60)
        // … and how old that process is: it outlives the page's own reloads.
        out["webProcessMin"] = Int(Date().timeIntervalSince(page.4) / 60)
        // 5496d: which shell runs — the build's UTC minute (apple-common.sh
        // APPLE_BUILD); the version beside the page's build hash stays 0.0.4
        // for every shell, so a tester could not tell an old shell from a new.
        if let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String {
            out["shellBuild"] = build
        }
        #if os(iOS)
        out["memAvail"] = Int(os_proc_available_memory())
        var vm = vm_statistics64_data_t()
        var vmCount = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.size / MemoryLayout<integer_t>.size)
        let vmKr = withUnsafeMutablePointer(to: &vm) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(vmCount)) {
                host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &vmCount)
            }
        }
        if vmKr == KERN_SUCCESS {
            out["memSysFree"] = (Int(vm.free_count) + Int(vm.inactive_count) + Int(vm.speculative_count)) * Int(vm_kernel_page_size)
        }
        let battery = await MainActor.run { () -> (Float, UIDevice.BatteryState) in
            UIDevice.current.isBatteryMonitoringEnabled = true
            return (UIDevice.current.batteryLevel, UIDevice.current.batteryState)
        }
        if battery.0 >= 0 { out["battery"] = Int((battery.0 * 100).rounded()) }
        out["charging"] = battery.1 == .charging || battery.1 == .full
        let counted = Diagnostics.shared.take()
        out["crashes"] = counted.crashes
        out["hangs"] = counted.hangs
        #endif
        return out
    }

    #if os(iOS)
    /// MetricKit's diagnostics, counted until the next row asks (3653aa).
    final class Diagnostics: NSObject, MXMetricManagerSubscriber {
        static let shared = Diagnostics()
        private let lock = NSLock()
        private var crashes = 0
        private var hangs = 0
        private var listening = false

        func start() {
            lock.lock(); defer { lock.unlock() }
            guard !listening else { return }
            listening = true
            MXMetricManager.shared.add(self)
        }

        func didReceive(_ payloads: [MXDiagnosticPayload]) {
            lock.lock(); defer { lock.unlock() }
            for p in payloads {
                crashes += p.crashDiagnostics?.count ?? 0
                hangs += p.hangDiagnostics?.count ?? 0
            }
        }

        func take() -> (crashes: Int, hangs: Int) {
            lock.lock(); defer { lock.unlock() }
            let out = (crashes, hangs)
            crashes = 0; hangs = 0
            return out
        }
    }
    #endif
    #else
    /// What the switch left in this install: the test world's file store (it
    /// may hold the own-data copy), the world word and dev's web storage. A
    /// no-op once they are gone.
    ///
    /// 3771: WebKit names a data record by the registrable domain, so dev's
    /// storage sits in the record `aregoland.eu`, not `dev.aregoland.eu`. Asked
    /// only for storage a page of that domain writes itself — in the store app
    /// no such page runs but dev's from the switch (its own page is the bundle
    /// scheme) — so live's HTTP cache alone never makes a record here; with
    /// dev's storage it goes once, with every type.
    static func forgetTestWorld() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: support.appendingPathComponent("\(AppStore.dirName)-test", isDirectory: true))
        UserDefaults.standard.removeObject(forKey: "aregoland.world")
        DispatchQueue.main.async {
            let store = WKWebsiteDataStore.default()
            let pageStorage: Set<String> = [
                WKWebsiteDataTypeLocalStorage, WKWebsiteDataTypeSessionStorage, WKWebsiteDataTypeIndexedDBDatabases,
                WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeFetchCache,
            ]
            store.fetchDataRecords(ofTypes: pageStorage) { records in
                let dev = records.filter { $0.displayName == "aregoland.eu" || $0.displayName == "dev.aregoland.eu" }
                if !dev.isEmpty { store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: dev) {} }
            }
        }
    }
    #endif
}
