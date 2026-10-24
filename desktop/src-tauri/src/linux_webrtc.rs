//! 3425 (ceo 3425v): WebRTC in the Linux shell — the same direct peer line as
//! on every other platform.
//!
//! THE CAUSE. Ubuntu compiles WebKitGTK without WebRTC (measured on 24.04,
//! WebKitGTK 2.52.6: with `enable-webrtc` on, `RTCPeerConnection` stays
//! undefined). The AppImage therefore carries a WebKitGTK built from Ubuntu's
//! own source with `ENABLE_WEB_RTC` and the GStreamer backend switched on
//! (`desktop/linux-webkit/`), and the GStreamer plugins it needs.
//!
//! WHAT THIS FILE DOES. WebRTC in WebKitGTK is still off by default even when
//! it is compiled in: the setting `enable-webrtc` switches it on (and with it
//! media streams). It is set on the main window's web view in `setup`, on the
//! main thread, before the first page exists — the setting is read when a
//! page's global object is made. WebKitGTK denies camera and microphone when
//! nobody answers its permission request (wry answers none), so a call could
//! never take the microphone; the shell grants exactly those two kinds —
//! user media and the device list — for its own embedded bundle, which asks
//! only when the person starts or answers a call. Every other request keeps
//! WebKit's default.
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
#![cfg(target_os = "linux")]

use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};
use tauri::Manager;
use webkit2gtk::glib;
use webkit2gtk::glib::prelude::*;
use webkit2gtk::{
    DeviceInfoPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
    WebProcessTerminationReason, WebViewExt,
};

/// The shortest time between two reloads of a dead page.
const RELOAD_SPACING: Duration = Duration::from_secs(60);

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
            if request.is::<UserMediaPermissionRequest>() || request.is::<DeviceInfoPermissionRequest>() {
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
        view.connect_web_process_terminated(move |view, reason| {
            let why = match reason {
                WebProcessTerminationReason::Crashed => "crashed",
                WebProcessTerminationReason::ExceededMemoryLimit => "exceeded its memory limit",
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
    });
    if let Err(err) = result {
        eprintln!("[aregoland] WebRTC: {err}");
    }
}
