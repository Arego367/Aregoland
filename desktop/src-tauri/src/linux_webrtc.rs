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
#![cfg(target_os = "linux")]

use tauri::Manager;
use webkit2gtk::glib::prelude::*;
use webkit2gtk::{
    DeviceInfoPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
    WebViewExt,
};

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
    });
    if let Err(err) = result {
        eprintln!("[aregoland] WebRTC: {err}");
    }
}
