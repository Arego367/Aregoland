//! 3483: camera and microphone in the Windows shell — the counterpart of
//! linux_webrtc.rs's permission answer.
//!
//! THE CAUSE. WebView2 asks the host app before a page gets camera or
//! microphone (`PermissionRequested`). wry answers only the clipboard; with
//! nobody answering, WebView2 decides itself and refused here — every call from
//! the Windows test device ended at „NotAllowedError: Permission denied“ while
//! Windows' own privacy switches stood on Allow (measured 3483ay).
//!
//! WHAT THIS FILE DOES. The main window's web view grants exactly those two
//! kinds — camera and microphone — as the Linux shell does. Its page is only
//! ever the shell's own (the embedded bundle, or dev's page in the test world;
//! any other link opens outside), and it asks only when the person starts or
//! answers a call. Windows' privacy switches still decide above it; every
//! other request keeps WebView2's default.
//!
//! NOTIFICATIONS (5020). The same holds for system notifications: with nobody
//! answering, WebView2 reported `Notification.permission` 'denied' although the
//! person refused nothing, and no notification appeared while the app was
//! open. The shell grants that kind too, for its own pages only; Windows'
//! own notification switch for the app still decides above it.
//!
//! A DECISION KEPT IN THE PROFILE (3483bm). WebView2 stores a permission state
//! per origin in its user-data folder, and a stored state is applied without
//! the request ever reaching `PermissionRequested` — the Windows test device
//! still got „Permission denied“ with the handler in, in the user's own
//! session, with every Windows switch on Allow. So the shell also sets the
//! profile's state for its two own origins (`OWN_ORIGINS`) to Allow at start,
//! which replaces whatever was stored; the handler stays for a WebView2 too old
//! for the profile call (`ICoreWebView2Profile4`).
#![cfg(target_os = "windows")]

use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Profile4, ICoreWebView2_13, COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA,
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
    COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::{PermissionRequestedEventHandler, SetPermissionStateCompletedHandler};
use windows::core::{Interface, HSTRING, PCWSTR};

/// The shell's own pages: the embedded bundle and dev's page in the test world
/// (shell_world.rs `TEST_START_URL`).
const OWN_ORIGINS: [&str; 2] = ["http://tauri.localhost", "https://dev.aregoland.eu"];

/// The kinds the shell grants its own pages: camera and microphone (3483),
/// system notifications (5020).
const GRANTED: [COREWEBVIEW2_PERMISSION_KIND; 3] = [
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
    COREWEBVIEW2_PERMISSION_KIND_CAMERA,
    COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
];

pub fn enable<R: tauri::Runtime>(app: &tauri::App<R>) {
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[aregoland] media permission: no main window");
        return;
    };
    let result = window.with_webview(|platform| unsafe {
        let webview = match platform.controller().CoreWebView2() {
            Ok(webview) => webview,
            Err(err) => {
                eprintln!("[aregoland] media permission: {err}");
                return;
            }
        };
        // Registered for the life of the web view, as wry's own handlers.
        let mut token: i64 = 0;
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if GRANTED.contains(&kind) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        if let Err(err) = webview.add_PermissionRequested(&handler, &mut token) {
            eprintln!("[aregoland] media permission: {err}");
        }
        // The profile's own state for the shell's origins (see the head of this file).
        let profile = webview
            .cast::<ICoreWebView2_13>()
            .and_then(|w| w.Profile())
            .and_then(|p| p.cast::<ICoreWebView2Profile4>());
        match profile {
            Ok(profile) => {
                for origin in OWN_ORIGINS {
                    let origin = HSTRING::from(origin);
                    for kind in GRANTED {
                        let done = SetPermissionStateCompletedHandler::create(Box::new(|result| {
                            if let Err(err) = result {
                                eprintln!("[aregoland] media permission (profile): {err}");
                            }
                            Ok(())
                        }));
                        if let Err(err) = profile.SetPermissionState(
                            kind,
                            PCWSTR(origin.as_ptr()),
                            COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                            &done,
                        ) {
                            eprintln!("[aregoland] media permission (profile): {err}");
                        }
                    }
                }
            }
            Err(err) => eprintln!("[aregoland] media permission: no profile call ({err})"),
        }
    });
    if let Err(err) = result {
        eprintln!("[aregoland] media permission: {err}");
    }
}
