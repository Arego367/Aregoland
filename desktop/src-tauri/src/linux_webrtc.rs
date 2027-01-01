//! 3425 (ceo 3425v): WebRTC in the Linux shell — the same direct peer line as
//! on every other platform.
//!
//! THE CAUSE. Ubuntu compiles WebKitGTK without WebRTC (measured on 24.04,
//! WebKitGTK 2.52.6: with `enable-webrtc` on, `RTCPeerConnection` stays
//! undefined). The AppImage therefore carries a WebKitGTK built from Ubuntu's
//! own source with `ENABLE_WEB_RTC` and the GStreamer backend switched on
//! (built by `desktop/linux-webkit/` until the Linux app was retired, 7415), and the GStreamer plugins it needs.
//!
//! WHAT THIS FILE DOES. WebRTC in WebKitGTK is still off by default even when
//! it is compiled in: the setting `enable-webrtc` switches it on (and with it
//! media streams). It is set on the main window's web view in `setup`, on the
//! main thread, before the first page exists — the setting is read when a
//! page's global object is made. WebKitGTK denies camera and microphone when
//! nobody answers its permission request (wry answers none), so a call could
//! never take the microphone; the shell grants exactly those two kinds —
//! user media and the device list — for its own embedded bundle, which asks
//! only when the person starts or answers a call. It grants the page's request
//! for system notifications as well (5020: unanswered, WebKit refused it, and
//! no notification appeared while the app was open); WebKit shows them through
//! the desktop's notification service. Every other request keeps WebKit's
//! default.
//!
//! With the system WebKit (a `cargo run` on a desktop without our build) the
//! setting is simply without effect: the page sees no `RTCPeerConnection`.
//!
//! A DEAD PAGE. When WebKit's web process ends (3702: on the kind2 test VM it
//! aborted with „Too many open files" after an hour and a half of the test loop), the shell stays and
//! its window is empty for good — nobody sees the app and it answers nobody. The
//! shell loads the page anew, as a person would by reopening the app, and says so
//! in its log; WebKit starts a fresh web process for it. At most once a minute,
//! so a page that dies at once does not loop — a second end within the minute
//! is loaded anew when the minute is up, never left empty (3728).
//!
//! OPEN FILES. Each call's peer line holds dozens of sockets (ICE candidates,
//! TURN), and WebKit frees them only in batches: the kind2 web process stood
//! at 3452 open files after an hour of the test loop and at 1166 forty minutes
//! later. The desktop's soft limit is 1024 — that is where it aborted. The
//! shell lifts its own soft limit to the hard one before WebKit starts its
//! processes (they inherit it): `raise_open_files`, the first thing in `run`.
//!
//! MEMORY A CALL LEAVES (6824). glibc raises its own bound for memory it takes
//! straight from the system as soon as a big piece is given back, and from then
//! on keeps freed pictures in the areas of the call's many threads: with the own
//! camera on, the web process grew by 34 MB per call and never gave them back
//! (measured on WebKitGTK 2.52.6; six calls 185 MB, with the bound held 10 MB).
//! `hold_malloc_bounds` holds it where glibc starts, before WebKit's processes
//! start and inherit it.
//!
//! SHARING THE SCREEN (6842). WebKit reads the picked screen through GStreamer's
//! PipeWire plugin, which the AppImage brings. The same plugin also offers
//! PipeWire's cameras and microphones and would push the ways in use aside
//! (V4L2, PulseAudio). `keep_capture_devices` takes the rank of its device list
//! away before WebKit's processes start; the screen's own element is not touched.
//!
//! AN AGED WEB PROCESS. The batches do not free everything: on the kind2 test
//! VM the web process stood at 12658 open files after 7 h 16 min (9685
//! sockets, 2953 eventfds), and from then on its peer lines offered only their
//! host addresses — no server-reflexive, no relay candidate — so no device
//! outside the VM's own network reached it (3780: chat, calls and pair rooms
//! with the Mac and the iPhone red, a restart of the app green within 15 min).
//! The shell counts the web process's open files once a minute; above
//! `OPEN_FILES_BOUND`, and only while no call holds the camera or the
//! microphone, it ends the web process and the page is loaded anew in a fresh
//! one — the same way as a page whose process died (above), which a person
//! knows from reopening the app.
//!
//! AGED BY TIME (5091, test app only). Below the bound a web process ages
//! too: on kind2 it froze twice right after a build reload, at 4.5 days
//! (4989) and at 2 days 3 h with 922 MB and 1967 sockets (5090) — both far
//! below 6000 files, both cured by a fresh start. The test app therefore also
//! renews its web process once it is older than `AGE_BOUND`, under the same
//! guard (no call, no screen share, `RENEW_SPACING`) and counted the same way.
//! The store app keeps its process: a person reloading by itself once a day
//! could lose what they were typing.
//!
//! WHOSE AGE (5375). The age is the page's own process's, kept by the shell
//! itself: the clock starts with the shell and starts again whenever the web
//! process ends (any reason — a fresh one is started for the reload). It is
//! not read from the processes below the shell: on kind2 an idle sibling
//! WebKitWebProcess ran for 5 days beside the page's own, ending the page's
//! process never ended it, and the oldest-process reading renewed the fresh
//! page every `RENEW_SPACING` — 200 reloads in the middle of the test loop
//! since 20.11.
//!
//! A HUNG PAGE (5375). On kind2 the page's process froze 13 s into a group
//! call (main thread asleep, render threads busy, no log line for hours) and
//! nothing ended it — the renewals wait while a call runs. Once a minute the
//! shell asks the page for a trivial script; a page that has not answered for
//! `HANG_BOUND` is ended and loaded anew, in a call too (the call is gone
//! anyway). It is logged with WebKit's own `is-web-process-responsive` and,
//! like a crash, not counted as a renewal: the start after it stays a restart.
//!
//! A LOAD THAT NEVER ENDS (5851). On kind2 a build reload started at
//! 21:00:09 and never finished: WebKit kept the old document on screen, it
//! still answered the hang probe, its test loop had stopped for the reload,
//! and the role sent nothing for 3 h 45 min until a restart. The shell notes
//! when the main frame's load started and clears it when it finished; a load
//! still open after `LOAD_BOUND` ends the web process, in a call too (the
//! page was leaving it anyway), and the page is loaded anew in a fresh one.
//! Logged and, like a hang, not counted as a renewal.
//!
//! COUNTED (4681). Each renewal is counted (`renewals`, the test app's
//! `webRenewals` figure), so the page that starts after it knows it was the
//! shell's own renewal and not a restart (testmode/metrics.ts `countStart`).
//! A web process that crashed or ran past its memory is not counted here: that
//! start stays a restart.
#![cfg(target_os = "linux")]

use std::cell::Cell;
use std::rc::Rc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};
use tauri::Manager;
use webkit2gtk::gio;
use webkit2gtk::glib;
use webkit2gtk::glib::prelude::*;
use webkit2gtk::{
    DeviceInfoPermissionRequest, NotificationPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
    LoadEvent, MediaCaptureState, WebProcessTerminationReason, WebViewExt,
};

/// The renewals of an aged web process since this shell started (4681).
static RENEWALS: AtomicU32 = AtomicU32::new(0);

/// How often this shell renewed its aged web process so far (4681).
pub fn renewals() -> u32 {
    RENEWALS.load(Ordering::SeqCst)
}

/// The shortest time between two reloads of a dead page.
const RELOAD_SPACING: Duration = Duration::from_secs(60);

/// How often the web process's open files are counted.
const OPEN_FILES_TICK: Duration = Duration::from_secs(60);

/// Open files of the web process above which it is renewed (3780). A busy
/// hour of the test loop peaked at 3452 (3702o); 12658 had lost its lines.
const OPEN_FILES_BOUND: usize = 6000;

/// Age of the test app's web process above which it is renewed (5091).
#[cfg(test_app)]
const AGE_BOUND: Duration = Duration::from_secs(24 * 60 * 60);

/// How long the page may leave the shell's probe script unanswered before
/// its process counts as hung and is ended (5375). The test loop's longest
/// measured busy stretch was 19 s (5199).
const HANG_BOUND: Duration = Duration::from_secs(3 * 60);

/// How long a page load may stay started without finishing before the web
/// process is ended (5851). A dev build reload finishes in seconds.
const LOAD_BOUND: Duration = Duration::from_secs(3 * 60);

/// The shortest time between two renewals — a fresh process that is already
/// above the bound (a page that opens files without end) is not renewed every
/// minute.
const RENEW_SPACING: Duration = Duration::from_secs(30 * 60);

/// The parent pid of `pid` from /proc/<pid>/stat (the field after the
/// command, which may itself hold spaces and brackets).
fn parent_of(pid: u32) -> Option<u32> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let rest = &stat[stat.rfind(')')? + 1..];
    rest.split_whitespace().nth(1)?.parse().ok()
}

/// The open files of WebKit's web processes started below this shell (their
/// name is cut to 15 characters by the kernel: „WebKitWebProce").
fn web_open_files() -> usize {
    let me = std::process::id();
    let mut open_files = 0;
    let Ok(dir) = std::fs::read_dir("/proc") else { return open_files };
    for entry in dir.flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
        let is_web = std::fs::read_to_string(format!("/proc/{pid}/comm")).map_or(false, |c| c.starts_with("WebKitWebProce"));
        if !is_web {
            continue;
        }
        // below this shell: one of its ancestors is us (a sandbox may stand between)
        let mut up = parent_of(pid);
        let mut ours = false;
        for _ in 0..8 {
            match up {
                Some(p) if p == me => { ours = true; break; }
                Some(p) if p > 1 => up = parent_of(p),
                _ => break,
            }
        }
        if ours {
            open_files += std::fs::read_dir(format!("/proc/{pid}/fd")).map_or(0, |d| d.count());
        }
    }
    open_files
}

/// Why the page's web process is renewed, if it is: `open` files below the
/// shell, `page_age` the page's own process's running time (5375: never the
/// oldest process below the shell), `age_bound` the test app's bound.
fn renewal_reason(open: usize, page_age: Duration, age_bound: Option<Duration>) -> Option<String> {
    if open > OPEN_FILES_BOUND {
        return Some(format!("holds {open} open files (bound {OPEN_FILES_BOUND})"));
    }
    let bound = age_bound?;
    (page_age > bound).then(|| format!("runs {} h with {open} open files (bound {} h)", page_age.as_secs() / 3600, bound.as_secs() / 3600))
}

/// Whether the probe sent at `sent` and still unanswered at `now` means a
/// hung page (5375).
fn hung(sent: Option<Instant>, now: Instant) -> bool {
    sent.is_some_and(|t| now.saturating_duration_since(t) >= HANG_BOUND)
}

/// Whether the main frame's load started at `started` and still not finished
/// at `now` has stalled (5851).
fn load_stalled(started: Option<Instant>, now: Instant) -> bool {
    started.is_some_and(|t| now.saturating_duration_since(t) >= LOAD_BOUND)
}

/// 6824: what a call frees goes back to the system (see the top). Called first in
/// `run`, before any thread runs: WebKit's processes read it at their start.
pub fn hold_malloc_bounds() {
    for name in ["MALLOC_MMAP_THRESHOLD_", "MALLOC_TRIM_THRESHOLD_"] {
        if std::env::var_os(name).is_none() {
            std::env::set_var(name, "131072");
        }
    }
}

/// 6842: the PipeWire plugin serves the screen only (see the top). Called first in
/// `run`, before any thread runs: WebKit's processes read it at their start.
pub fn keep_capture_devices() {
    let name = "GST_PLUGIN_FEATURE_RANK";
    let ours = "pipewiredeviceprovider:NONE";
    let value = match std::env::var(name) {
        Ok(set) if !set.is_empty() => format!("{set},{ours}"),
        _ => ours.to_string(),
    };
    std::env::set_var(name, value);
}

pub fn raise_open_files() {
    // SAFETY: getrlimit/setrlimit only read and write the struct handed in.
    unsafe {
        let mut lim = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) != 0 || lim.rlim_cur >= lim.rlim_max {
            return;
        }
        let soft = lim.rlim_cur;
        lim.rlim_cur = lim.rlim_max;
        if libc::setrlimit(libc::RLIMIT_NOFILE, &lim) != 0 {
            eprintln!("[aregoland] open files: soft limit {soft} could not be raised");
        }
    }
}

pub fn enable<R: tauri::Runtime>(app: &tauri::App<R>) {
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[aregoland] WebRTC: no main window");
        return;
    };
    let result = window.with_webview(|platform| {
        let view = platform.inner();
        match WebViewExt::settings(&view) {
            Some(settings) => {
                settings.set_enable_webrtc(true);
                settings.set_enable_media_stream(true);
            }
            None => eprintln!("[aregoland] WebRTC: the web view has no settings"),
        }
        view.connect_permission_request(|_, request| {
            if request.is::<UserMediaPermissionRequest>()
                || request.is::<DeviceInfoPermissionRequest>()
                || request.is::<NotificationPermissionRequest>()
            {
                request.allow();
                return true;
            }
            false
        });
        // A page that ends its process again at once is not loaded in a loop:
        // at most one reload a minute — a second end within the minute waits
        // out the rest of it (3728: the shell gave up for good there, and
        // kind2's window stayed empty for hours).
        let last = Rc::new(Cell::new(None::<Instant>));
        let pending = Rc::new(Cell::new(false));
        // 5375: since when the page's own web process runs, and the hang
        // probe still waiting for its answer — both start anew with a fresh
        // process.
        let page_since = Rc::new(Cell::new(Instant::now()));
        let probe_sent = Rc::new(Cell::new(None::<Instant>));
        // 5851: since when the main frame's load runs without finishing
        let load_started = Rc::new(Cell::new(None::<Instant>));
        let loading = load_started.clone();
        view.connect_load_changed(move |_, event| match event {
            LoadEvent::Started => loading.set(Some(Instant::now())),
            LoadEvent::Finished => loading.set(None),
            _ => {}
        });
        let (since, probe, load) = (page_since.clone(), probe_sent.clone(), load_started.clone());
        view.connect_web_process_terminated(move |view, reason| {
            since.set(Instant::now());
            probe.set(None);
            load.set(None);
            let why = match reason {
                WebProcessTerminationReason::Crashed => "crashed",
                WebProcessTerminationReason::ExceededMemoryLimit => "exceeded its memory limit",
                WebProcessTerminationReason::TerminatedByApi => "was ended by the shell",
                _ => "ended",
            };
            if pending.get() {
                return;
            }
            let wait = last.get().map_or(Duration::ZERO, |t| RELOAD_SPACING.saturating_sub(t.elapsed()));
            if wait.is_zero() {
                last.set(Some(Instant::now()));
                eprintln!("[aregoland] web process {why} - loading the page anew");
                view.reload();
                return;
            }
            eprintln!("[aregoland] web process {why} again within a minute - loading the page anew in {} s", wait.as_secs());
            pending.set(true);
            let weak = view.downgrade();
            let (last, pending) = (last.clone(), pending.clone());
            glib::timeout_add_local_once(wait, move || {
                pending.set(false);
                if let Some(view) = weak.upgrade() {
                    last.set(Some(Instant::now()));
                    view.reload();
                }
            });
        });
        // 3780: an aged web process is renewed between calls (see the top).
        let weak = view.downgrade();
        let renewed = Cell::new(None::<Instant>);
        glib::timeout_add_local(OPEN_FILES_TICK, move || {
            let Some(view) = weak.upgrade() else { return glib::ControlFlow::Break };
            // 5375: a hung page is ended in a call too (see the top)
            let now = Instant::now();
            if hung(probe_sent.get(), now) {
                let waited = now.saturating_duration_since(probe_sent.get().unwrap_or(now)).as_secs();
                eprintln!(
                    "[aregoland] web process hung - no answer for {waited} s (responsive {}) - ending it",
                    view.is_web_process_responsive()
                );
                probe_sent.set(None);
                view.terminate_web_process();
                return glib::ControlFlow::Continue;
            }
            // 5851: a load that never finished is ended in a call too (see the top)
            if load_stalled(load_started.get(), now) {
                let waited = now.saturating_duration_since(load_started.get().unwrap_or(now)).as_secs();
                eprintln!("[aregoland] page load started {waited} s ago never finished - ending the web process");
                load_started.set(None);
                probe_sent.set(None);
                view.terminate_web_process();
                return glib::ControlFlow::Continue;
            }
            if probe_sent.get().is_none() {
                probe_sent.set(Some(now));
                let answered = probe_sent.clone();
                view.run_javascript("1", None::<&gio::Cancellable>, move |_| {
                    // an error (a reload in between) is an answer too
                    if answered.get() == Some(now) {
                        answered.set(None);
                    }
                });
            }
            if renewed.get().is_some_and(|t| t.elapsed() < RENEW_SPACING) {
                return glib::ControlFlow::Continue;
            }
            // 5061: a running screen share counts as a call too — renewing the
            // web process would end the share under the person's hands.
            let in_call = view.camera_capture_state() != MediaCaptureState::None
                || view.microphone_capture_state() != MediaCaptureState::None
                || view.display_capture_state() != MediaCaptureState::None;
            if !in_call {
                // 5091: the test app also renews a process older than a day
                #[cfg(test_app)]
                let age_bound = Some(AGE_BOUND);
                #[cfg(not(test_app))]
                let age_bound = None;
                if let Some(why) = renewal_reason(web_open_files(), page_since.get().elapsed(), age_bound) {
                    eprintln!("[aregoland] web process {why} - ending it");
                    renewed.set(Some(Instant::now()));
                    RENEWALS.fetch_add(1, Ordering::SeqCst);
                    view.terminate_web_process();
                }
            }
            glib::ControlFlow::Continue
        });
    });
    if let Err(err) = result {
        eprintln!("[aregoland] WebRTC: {err}");
    }
}
