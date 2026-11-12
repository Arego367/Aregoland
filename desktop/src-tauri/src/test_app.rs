//! The test app (3653d, card 0.130; Aras 3653a: „die Test-App nur nachbauen vom
//! Original und diese eine Funktion einfügen").
//!
//! Compiled only when the build had `AREGOLAND_TEST_APP=1` (build.rs sets the
//! cfg `test_app`); the store app carries none of this file. The test app is
//! the same shell under its own identifier (`tauri.test.conf.json`,
//! `tauri.android-test.conf.json`), so the system keeps it apart from the real
//! app — its own data folder, Keystore and push token. What it adds is the one
//! function: its window shows https://dev.aregoland.eu, the test server's page,
//! instead of the embedded bundle, and that page may call the shell's commands
//! (a capability added at start, `test-app/*.json`). `get_world` answers `test`,
//! so the page knows it is the test mode.

use std::sync::atomic::Ordering;

pub const TEST_START_URL: &str = "https://dev.aregoland.eu/";

/// The capability for dev's page: what the store app's own page may call, from
/// dev's origin — never the self-updater (it would install the store app).
#[cfg(desktop)]
pub const CAPABILITY: &str = include_str!("../test-app/desktop.json");
#[cfg(mobile)]
pub const CAPABILITY: &str = include_str!("../test-app/android.json");

/// 3653ar: the start page for this start — with `--einrichten <role>` on the
/// command line the page sets the test app up for that role by itself
/// (testmode/setup-drive.ts); without it, dev's plain start page.
pub fn start_url<I: IntoIterator<Item = String>>(args: I) -> String {
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        let role = if a == "--einrichten" { it.next() } else { a.strip_prefix("--einrichten=").map(str::to_string) };
        if let Some(role) = role {
            let ok = !role.is_empty() && role.len() <= 30 && role.starts_with(|c: char| c.is_ascii_lowercase())
                && role.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
            if ok {
                return format!("{TEST_START_URL}#testwelt=1&einrichten={role}");
            }
        }
    }
    TEST_START_URL.to_string()
}

/// Is this the test server's page? https, dev.aregoland.eu, the default port.
pub fn is_test_url(scheme: &str, host: Option<&str>, port: Option<u16>) -> bool {
    scheme == "https" && host == Some("dev.aregoland.eu") && matches!(port, None | Some(443))
}

/// Where a page that starts to load must go: anything but dev's page goes to
/// dev (the embedded bundle stands for a moment at start; on Android the
/// setup's navigation did not always hold, 3461ef). `None` = it is right.
pub fn page_target(page_is_test: bool) -> Option<&'static str> {
    if page_is_test { None } else { Some(START.get().map(String::as_str).unwrap_or(TEST_START_URL)) }
}

/// 3653az: this start's own start page (`start_url`), kept for the correction
/// above — on Linux the setup's navigation did not hold, the correction loaded
/// dev's plain page, and the setup wish in the fragment was lost (the Linux test
/// app stood at the language choice and never took its role).
static START: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// This start's start page, computed once from the command line.
pub fn start_page() -> &'static str {
    START.get_or_init(|| start_url(std::env::args())).as_str()
}

/// 3653bf: the test app's own lines on stderr (the start job keeps them in
/// ~/Applications/aregoland-test.log and prints them): where the window went,
/// what the setup answered. The test app only; nothing of a person is in them.
pub fn log(line: &str) {
    eprintln!("[test-app] {line}");
}

/// A page address without its query — the fragment (`#testwelt=1&einrichten=…`) stays, it is what is looked for.
pub fn loggable(url: &str) -> String {
    match url.split_once('?') {
        Some((head, rest)) => format!("{head}?…{}", rest.find('#').map(|i| &rest[i..]).unwrap_or("")),
        None => url.to_string(),
    }
}

static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The first `get_world` of a start in the log: dev's page reached the shell.
pub fn log_once_asked() {
    if !ASKED.swap(true, Ordering::SeqCst) {
        log("get_world asked: the page reached the shell");
    }
}

/// At most a few such corrections in a while — a dev that does not load must
/// not turn into a loop of navigations.
///
/// 4848: a RATE, no longer a count per start. Six for the whole life of the
/// process let a test app that runs for weeks (the Galaxy: 21 days) use them
/// up on ordinary reloads; after Aras' power cut of 12.11 its window then stood
/// off dev's page for good — on the embedded bundle, whose own storage and
/// account talk to live — and showed „Dein Konto gibt es nicht mehr" while the
/// kind account on dev was untouched (dev had no tombstone for it).
pub const CORRECTIONS_PER_WINDOW: u32 = 6;
pub const CORRECTION_WINDOW_MS: u64 = 10 * 60 * 1000;
static CORRECTIONS: std::sync::Mutex<(u64, u32)> = std::sync::Mutex::new((0, 0));

pub fn take_correction() -> bool {
    take_correction_at(now_ms())
}

/// The rate behind [`take_correction`]: a window opens with the first
/// correction and allows [`CORRECTIONS_PER_WINDOW`] until it is
/// [`CORRECTION_WINDOW_MS`] old.
pub fn take_correction_at(now: u64) -> bool {
    let mut w = match CORRECTIONS.lock() { Ok(w) => w, Err(p) => p.into_inner() };
    if w.1 == 0 || now.saturating_sub(w.0) >= CORRECTION_WINDOW_MS {
        *w = (now, 0);
    }
    if w.1 >= CORRECTIONS_PER_WINDOW {
        return false;
    }
    w.1 += 1;
    true
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 4848: how often the watch looks whether the window still shows dev's page.
/// A page that starts to load is corrected at once (`on_page_load`); this
/// catches the window that loads nothing any more — a dev that was not there
/// when the last correction ran (an outage), so nothing starts again by itself.
pub const WATCH_EVERY_MS: u64 = 60 * 1000;

/// 3653aa: the test app's own figures for the page's minute row
/// (`device_metrics`, card 0.130; the page's part is testmode/metrics.ts).
/// Flat names, the same on every shell: `memFootprint` (bytes the process
/// holds), `cpuMs` (process CPU time so far), `battery` (0–100) and `charging`
/// where the system tells them, and on Linux `webRenewals` (4681). What a
/// platform does not give stays out.
pub fn device_metrics() -> serde_json::Map<String, serde_json::Value> {
    let mut m = serde_json::Map::new();
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
            if let Some(kb) = proc_status_kb(&status, "VmRSS:") {
                m.insert("memFootprint".into(), (kb * 1024).into());
            }
        }
        if let Ok(stat) = std::fs::read_to_string("/proc/self/stat") {
            if let Some(ms) = proc_stat_cpu_ms(&stat, 100) {
                m.insert("cpuMs".into(), ms.into());
            }
        }
        if let Some((level, charging)) = linux_battery() {
            m.insert("battery".into(), level.into());
            m.insert("charging".into(), charging.into());
        }
    }
    // 4681: the shell's renewals of its aged web process (linux_webrtc.rs) —
    // the page that starts after one is not a restart.
    #[cfg(target_os = "linux")]
    m.insert("webRenewals".into(), crate::linux_webrtc::renewals().into());
    #[cfg(target_os = "windows")]
    windows_figures(&mut m);
    m
}

/// `VmRSS:   12345 kB` → 12345.
pub fn proc_status_kb(status: &str, field: &str) -> Option<u64> {
    status.lines().find(|l| l.starts_with(field))?.split_whitespace().nth(1)?.parse().ok()
}

/// utime + stime of /proc/self/stat (fields 14 and 15, after the command in
/// parentheses) in ms, at `ticks` clock ticks a second.
pub fn proc_stat_cpu_ms(stat: &str, ticks: u64) -> Option<u64> {
    let rest = &stat[stat.rfind(')')? + 1..];
    let f: Vec<&str> = rest.split_whitespace().collect();
    let utime: u64 = f.get(11)?.parse().ok()?;
    let stime: u64 = f.get(12)?.parse().ok()?;
    Some((utime + stime) * 1000 / ticks.max(1))
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn linux_battery() -> Option<(u64, bool)> {
    for entry in std::fs::read_dir("/sys/class/power_supply").ok()?.flatten() {
        let p = entry.path();
        if std::fs::read_to_string(p.join("type")).ok()?.trim() != "Battery" {
            continue;
        }
        let level: u64 = std::fs::read_to_string(p.join("capacity")).ok()?.trim().parse().ok()?;
        let status = std::fs::read_to_string(p.join("status")).unwrap_or_default();
        return Some((level.min(100), matches!(status.trim(), "Charging" | "Full")));
    }
    None
}

#[cfg(target_os = "windows")]
fn windows_figures(m: &mut serde_json::Map<String, serde_json::Value>) {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    unsafe {
        let process = GetCurrentProcess();
        let mut counters = PROCESS_MEMORY_COUNTERS::default();
        if GetProcessMemoryInfo(process, &mut counters, std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32).is_ok() {
            m.insert("memFootprint".into(), (counters.WorkingSetSize as u64).into());
        }
        let (mut c, mut e, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        if GetProcessTimes(process, &mut c, &mut e, &mut k, &mut u).is_ok() {
            let t = |f: FILETIME| ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64;
            m.insert("cpuMs".into(), ((t(k) + t(u)) / 10_000).into());
        }
        let mut power = SYSTEM_POWER_STATUS::default();
        if GetSystemPowerStatus(&mut power).is_ok() && power.BatteryLifePercent <= 100 {
            m.insert("battery".into(), (power.BatteryLifePercent as u64).into());
            m.insert("charging".into(), (power.ACLineStatus == 1).into());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_dev_over_https_is_the_test_page() {
        assert!(is_test_url("https", Some("dev.aregoland.eu"), None));
        assert!(is_test_url("https", Some("dev.aregoland.eu"), Some(443)));
        assert!(!is_test_url("http", Some("dev.aregoland.eu"), None));
        assert!(!is_test_url("https", Some("dev.aregoland.com"), None));
        assert!(!is_test_url("https", Some("app.aregoland.eu"), None));
        assert!(!is_test_url("https", Some("dev.aregoland.eu"), Some(8443)));
        assert!(!is_test_url("tauri", Some("localhost"), None));
    }

    #[test]
    fn every_other_page_goes_to_dev() {
        assert_eq!(page_target(false), Some(start_page()));
        assert_eq!(page_target(true), None);
    }

    #[test]
    fn corrections_are_a_rate_not_a_count_per_start() {
        // one test holds the shared window, so the steps run in order here
        let t0 = 5_000_000;
        assert!((0..CORRECTIONS_PER_WINDOW).all(|i| take_correction_at(t0 + i as u64)));
        assert!(!take_correction_at(t0 + 100), "a seventh in the same window");
        assert!(!take_correction_at(t0 + CORRECTION_WINDOW_MS - 1), "still the same window");
        // 4848: after the window the test app may correct again — a run of weeks never uses them up
        assert!(take_correction_at(t0 + CORRECTION_WINDOW_MS));
        assert!((1..CORRECTIONS_PER_WINDOW).all(|_| take_correction_at(t0 + CORRECTION_WINDOW_MS + 1)));
        assert!(!take_correction_at(t0 + CORRECTION_WINDOW_MS + 2));
    }

    #[test]
    fn a_role_wish_rides_in_the_fragment() {
        let v = |a: &[&str]| start_url(a.iter().map(|s| s.to_string()));
        assert_eq!(v(&["app", "--einrichten", "kind2"]), format!("{TEST_START_URL}#testwelt=1&einrichten=kind2"));
        assert_eq!(v(&["app", "--einrichten=freund"]), format!("{TEST_START_URL}#testwelt=1&einrichten=freund"));
        assert_eq!(v(&["app"]), TEST_START_URL);
        assert_eq!(v(&["app", "--einrichten", "x&evil=1"]), TEST_START_URL);
        assert_eq!(v(&["app", "--einrichten"]), TEST_START_URL);
    }

    #[test]
    fn the_log_drops_a_query_but_keeps_the_fragment() {
        assert_eq!(loggable("https://dev.aregoland.eu/#testwelt=1&einrichten=kind2"), "https://dev.aregoland.eu/#testwelt=1&einrichten=kind2");
        assert_eq!(loggable("https://dev.aregoland.eu/?t=abc#einrichten=kind2"), "https://dev.aregoland.eu/?…#einrichten=kind2");
        assert_eq!(loggable("tauri://localhost/?x=1"), "tauri://localhost/?…");
    }

    #[test]
    fn proc_figures_are_read() {
        assert_eq!(proc_status_kb("Name:\tx\nVmRSS:\t  51200 kB\n", "VmRSS:"), Some(51200));
        assert_eq!(proc_status_kb("Name:\tx\n", "VmRSS:"), None);
        // the command may hold spaces and parentheses; fields count after the last ')'
        let stat = "42 (my (odd) app) S 1 42 42 0 -1 4194560 100 0 0 0 250 150 0 0 20 0 1 0 1 1 1";
        assert_eq!(proc_stat_cpu_ms(stat, 100), Some(4000));
    }

    #[test]
    fn device_metrics_answers_flat_numbers() {
        let m = device_metrics();
        assert!(m.values().all(|v| v.is_number() || v.is_boolean()), "{m:?}");
    }

    #[test]
    fn the_capability_is_dev_only_and_never_the_updater() {
        let cap: serde_json::Value = serde_json::from_str(CAPABILITY).expect("capability is json");
        let urls: Vec<&str> = cap["remote"]["urls"].as_array().unwrap().iter().map(|u| u.as_str().unwrap()).collect();
        assert!(!urls.is_empty() && urls.iter().all(|u| u.starts_with("https://dev.aregoland.eu")), "{urls:?}");
        let perms: Vec<&str> = cap["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(perms.contains(&"allow-get-world"));
        assert!(!perms.iter().any(|p| p.starts_with("updater:")), "{perms:?}");
    }
}
