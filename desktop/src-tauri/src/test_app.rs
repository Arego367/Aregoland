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

/// 5375j: `--check-instance` starts a SECOND test app beside kind2's on the
/// Linux VM — a free dev app for a check under a fresh check account (card 4
/// P86), started by devices/start-check-app.sh. It takes its own single-instance
/// place (else kind2's app answered „already running" and this start ended), its
/// own window title (the hand tells the two apart) and must run on a profile of
/// its own: the start script points XDG_DATA_HOME, XDG_CONFIG_HOME and
/// XDG_CACHE_HOME at ~/checkapp.
pub fn is_check_instance<I: IntoIterator<Item = String>>(args: I) -> bool {
    args.into_iter().any(|a| a == "--check-instance")
}

/// This start's answer to `is_check_instance`, read once.
pub fn check_instance() -> bool {
    static CHECK: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CHECK.get_or_init(|| is_check_instance(std::env::args()))
}

/// The answer to the page's `get_world` (5375n): `test`, but `check` for the
/// check instance — the page counts an unknown word as no test mode, so a
/// check account is not sent to the role pick.
pub fn world_word(check_instance: bool) -> &'static str {
    if check_instance { "check" } else { "test" }
}

/// The check instance's window title (5375j) — never „Aregoland Test", which is kind2's.
pub const CHECK_TITLE: &str = "Aregoland Check";

/// 5375j: why a check instance must not start — it would share kind2's profile
/// (two WebKit processes over one storage, kind2's account and role taken over).
/// `data_home` is XDG_DATA_HOME, `home` is HOME. `None` = it may start.
pub fn check_instance_refusal(data_home: Option<&str>, home: Option<&str>) -> Option<String> {
    let data = data_home.map(|d| d.trim_end_matches('/')).filter(|d| !d.is_empty());
    let Some(data) = data else {
        return Some("--check-instance without XDG_DATA_HOME: it would share kind2's profile".into());
    };
    if let Some(home) = home {
        if data == format!("{}/.local/share", home.trim_end_matches('/')) {
            return Some(format!("--check-instance on the default profile {data}: it would share kind2's"));
        }
    }
    None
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
mod check_instance_tests {
    use super::*;

    #[test]
    fn check_instance_is_named_on_the_command_line() {
        assert!(is_check_instance(["app".to_string(), "--check-instance".to_string()]));
        assert!(!is_check_instance(["app".to_string(), "--einrichten".to_string(), "kind2".to_string()]));
    }

    #[test]
    fn check_instance_is_no_test_world() {
        assert_eq!(world_word(false), "test");
        assert_eq!(world_word(true), "check");
    }

    #[test]
    fn check_instance_refuses_kind2_profile() {
        assert!(check_instance_refusal(None, Some("/home/t")).is_some());
        assert!(check_instance_refusal(Some(""), Some("/home/t")).is_some());
        assert!(check_instance_refusal(Some("/home/t/.local/share/"), Some("/home/t")).is_some());
        assert_eq!(check_instance_refusal(Some("/home/t/checkapp/data"), Some("/home/t")), None);
    }
}
