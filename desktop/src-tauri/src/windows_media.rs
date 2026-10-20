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
#![cfg(target_os = "windows")]

use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
    COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::PermissionRequestedEventHandler;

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
            if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        if let Err(err) = webview.add_PermissionRequested(&handler, &mut token) {
            eprintln!("[aregoland] media permission: {err}");
        }
    });
    if let Err(err) = result {
        eprintln!("[aregoland] media permission: {err}");
    }
}
