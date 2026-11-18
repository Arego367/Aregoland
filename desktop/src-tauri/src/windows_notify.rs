//! 5035: the Windows shell shows the page's notifications under its own name.
//!
//! THE CAUSE. Since the shell grants notifications (5020, windows_media.rs),
//! WebView2 shows each `new Notification(...)` with its own default UI, and
//! that UI names the page's origin: the toast's header read „tauri.localhost“
//! instead of „Aregoland“ (measured on the Windows test device, 5020e).
//! WebView2 offers no display name for that UI.
//!
//! WHAT THIS FILE DOES. It takes the notification over (`NotificationReceived`,
//! `ICoreWebView2_24`) for the shell's own pages only and shows it as a Windows
//! toast under the app's own identity — the app id is the bundle identifier
//! (`eu.aregoland.desktop`), the name and icon those of the app. The page's
//! notification object stays the page's: the shell reports shown, clicked and
//! closed back, so `onclick` still leads to the right place
//! (app-notification.ts), and a `close()` from the page removes the toast.
//! A click also brings the window to the front, as WebView2's own UI did.
//!
//! WHERE THE NAME COMES FROM. An installed app is known to Windows by its
//! Start-menu shortcut. So that the name never hangs on one installer, the
//! shell also registers its app id for the current user at start
//! (`HKCU\Software\Classes\AppUserModelId\<id>`: DisplayName, IconUri — the
//! documented way for an unpackaged app). The icon is the app's own, written
//! once next to the shell's data. Nothing leaves the device; the key holds only
//! the app's name and the icon's path. In the Store package (MSIX) the package
//! identity names the toast instead.
//!
//! WHEN IT CANNOT. If the toast cannot be made (no notifier, bad text), the
//! notification is left unhandled and WebView2 shows it as before — a missing
//! name is better than a lost notification. Windows' own notification switch
//! for the app still decides above everything.
#![cfg(target_os = "windows")]

use std::cell::RefCell;
use std::collections::HashMap;

use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Notification, ICoreWebView2_24,
};
use webview2_com::{take_pwstr, NotificationCloseRequestedEventHandler, NotificationReceivedEventHandler};
use windows::core::{Interface, BOOL, HSTRING, IInspectable, PWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{
    ToastDismissalReason, ToastDismissedEventArgs, ToastNotification, ToastNotificationManager, ToastNotifier,
};
use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};

/// The shell's own pages — the same two as windows_media.rs `OWN_ORIGINS`.
const OWN_ORIGINS: [&str; 2] = ["http://tauri.localhost", "https://dev.aregoland.eu"];

/// How many shown notifications the shell keeps track of; the oldest beyond
/// that is forgotten (its toast stays, a click on it only brings the app up).
const KEPT: usize = 50;

/// The app's icon for the toast — one of the bundle icons `cargo tauri icon` makes
/// from icons/icon.png before every build (scripts/seat-build.sh, release.sh).
const ICON_PNG: &[u8] = include_bytes!("../icons/128x128.png");

/// One notification on screen: the page's object and the toast showing it.
struct Shown {
    web: ICoreWebView2Notification,
    toast: ToastNotification,
    tag: String,
}

#[derive(Default)]
struct Registry {
    next: u64,
    shown: HashMap<u64, Shown>,
}

thread_local! {
    // Only ever touched on the main (UI) thread — WebView2's objects live there.
    static SHOWN: RefCell<Registry> = RefCell::new(Registry::default());
    static NOTIFIER: RefCell<Option<ToastNotifier>> = const { RefCell::new(None) };
}

pub fn enable<R: tauri::Runtime>(app: &tauri::App<R>) {
    let handle = app.handle().clone();
    let app_id = app.config().identifier.clone();
    let name = app.config().product_name.clone().unwrap_or_else(|| "Aregoland".to_string());
    register_app_id(&handle, &app_id, &name);
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[aregoland] notifications: no main window");
        return;
    };
    let result = window.with_webview(move |platform| unsafe {
        let webview = match platform.controller().CoreWebView2().and_then(|w| w.cast::<ICoreWebView2_24>()) {
            Ok(webview) => webview,
            Err(err) => {
                // A WebView2 too old for the call keeps its own UI.
                eprintln!("[aregoland] notifications: {err}");
                return;
            }
        };
        let mut token: i64 = 0;
        let handler = NotificationReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut origin = PWSTR::null();
            args.SenderOrigin(&mut origin)?;
            let origin = take_pwstr(origin);
            if !OWN_ORIGINS.contains(&origin.trim_end_matches('/')) {
                return Ok(());
            }
            let web = args.Notification()?;
            match show(&handle, &app_id, &web) {
                Ok(()) => {
                    // 5035d: Handled first — WebView2 refuses ReportShown while
                    // Handled is FALSE, and without ReportShown it refuses
                    // ReportClicked/ReportClosed too (ERROR_INVALID_STATE): the
                    // page's onclick never ran (measured on the Windows laptop).
                    args.SetHandled(true)?;
                    if let Err(err) = web.ReportShown() {
                        eprintln!("[aregoland] notifications: shown not reported ({err})");
                    }
                }
                Err(err) => eprintln!("[aregoland] notifications: own toast failed, WebView2 shows it ({err})"),
            }
            Ok(())
        }));
        if let Err(err) = webview.add_NotificationReceived(&handler, &mut token) {
            eprintln!("[aregoland] notifications: {err}");
        }
    });
    if let Err(err) = result {
        eprintln!("[aregoland] notifications: {err}");
    }
}

/// Shows `web` as a toast and wires it back to the page. Main thread only. The
/// caller sets Handled and then reports shown (in that order, see enable).
unsafe fn show<R: tauri::Runtime>(
    handle: &tauri::AppHandle<R>,
    app_id: &str,
    web: &ICoreWebView2Notification,
) -> windows::core::Result<()> {
    let title = read(|p| web.Title(p));
    let body = read(|p| web.Body(p));
    let tag = read(|p| web.Tag(p));
    let mut silent = BOOL::default();
    let _ = web.IsSilent(&mut silent);

    let xml = toast_xml(&title, &body, silent.as_bool());
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(xml))?;
    let toast = ToastNotification::CreateToastNotification(&doc)?;
    let notifier = notifier(app_id)?;

    let id = SHOWN.with(|r| {
        let mut r = r.borrow_mut();
        r.next += 1;
        r.next
    });

    // A click: window to the front, then the page's own onclick.
    let h = handle.clone();
    toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, _| {
        let h2 = h.clone();
        let _ = h.run_on_main_thread(move || {
            if let Some(window) = h2.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            if let Some(shown) = take(id) {
                if let Err(err) = shown.web.ReportClicked() {
                    eprintln!("[aregoland] notifications: click not reported ({err})");
                }
            }
        });
        Ok(())
    }))?;
    // Wiped away or hidden: closed for the page. Timed out only moves the toast
    // into the notification centre — it stays clickable there, so it is kept.
    let h = handle.clone();
    toast.Dismissed(&TypedEventHandler::<ToastNotification, ToastDismissedEventArgs>::new(move |_, args| {
        let timed_out = args.as_ref().and_then(|a| a.Reason().ok()) == Some(ToastDismissalReason::TimedOut);
        if timed_out {
            return Ok(());
        }
        let _ = h.run_on_main_thread(move || {
            if let Some(shown) = take(id) {
                let _ = shown.web.ReportClosed();
            }
        });
        Ok(())
    }))?;
    // The page closes it (read on another device, 3495j): the toast goes too.
    let mut close_token: i64 = 0;
    web.add_CloseRequested(
        &NotificationCloseRequestedEventHandler::create(Box::new(move |_, _| {
            if let Some(shown) = take(id) {
                hide(&shown.toast);
            }
            Ok(())
        })),
        &mut close_token,
    )?;

    notifier.Show(&toast)?;

    SHOWN.with(|r| {
        let mut r = r.borrow_mut();
        // The same tag replaces the one before, as in the browser.
        if !tag.is_empty() {
            let old: Vec<u64> = r.shown.iter().filter(|(_, s)| s.tag == tag).map(|(k, _)| *k).collect();
            for k in old {
                if let Some(s) = r.shown.remove(&k) {
                    hide(&s.toast);
                    let _ = s.web.ReportClosed();
                }
            }
        }
        r.shown.insert(id, Shown { web: web.clone(), toast, tag });
        while r.shown.len() > KEPT {
            let Some(oldest) = r.shown.keys().min().copied() else { break };
            r.shown.remove(&oldest);
        }
    });
    Ok(())
}

fn take(id: u64) -> Option<Shown> {
    SHOWN.with(|r| r.borrow_mut().shown.remove(&id))
}

fn hide(toast: &ToastNotification) {
    NOTIFIER.with(|n| {
        if let Some(n) = n.borrow().as_ref() {
            let _ = n.Hide(toast);
        }
    });
}

/// The toast notifier, made once: the package's own in the Store package, the
/// app id's otherwise.
fn notifier(app_id: &str) -> windows::core::Result<ToastNotifier> {
    NOTIFIER.with(|n| {
        if let Some(n) = n.borrow().as_ref() {
            return Ok(n.clone());
        }
        let made = ToastNotificationManager::CreateToastNotifier()
            .or_else(|_| ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id)))?;
        *n.borrow_mut() = Some(made.clone());
        Ok(made)
    })
}

/// Reads one of the notification's text properties; empty when it has none.
unsafe fn read(get: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut value = PWSTR::null();
    match get(&mut value) {
        Ok(()) => take_pwstr(value),
        Err(_) => String::new(),
    }
}

fn toast_xml(title: &str, body: &str, silent: bool) -> String {
    let mut xml = String::from("<toast><visual><binding template=\"ToastGeneric\">");
    xml.push_str(&format!("<text>{}</text>", escape(title)));
    if !body.is_empty() {
        xml.push_str(&format!("<text>{}</text>", escape(body)));
    }
    xml.push_str("</binding></visual>");
    if silent {
        xml.push_str("<audio silent=\"true\"/>");
    }
    xml.push_str("</toast>");
    xml
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Control characters other than tab/newline are not allowed in XML 1.0.
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

/// Names the app id for Windows: DisplayName and IconUri under the current
/// user (see the head of this file). Failures only cost the name, never the toast.
fn register_app_id<R: tauri::Runtime>(handle: &tauri::AppHandle<R>, app_id: &str, name: &str) {
    let key = HSTRING::from(format!("Software\\Classes\\AppUserModelId\\{app_id}"));
    set_string(&key, "DisplayName", name);
    let icon = handle.path().app_local_data_dir().ok().map(|dir| dir.join("notification-icon.png"));
    if let Some(icon) = icon {
        let fresh = std::fs::read(&icon).map(|b| b == ICON_PNG).unwrap_or(false);
        let written = fresh
            || icon.parent().map(std::fs::create_dir_all).transpose().is_ok() && std::fs::write(&icon, ICON_PNG).is_ok();
        if written {
            set_string(&key, "IconUri", &icon.to_string_lossy());
        }
    }
}

fn set_string(key: &HSTRING, value_name: &str, value: &str) {
    let data: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let err = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            key,
            &HSTRING::from(value_name),
            REG_SZ.0,
            Some(data.as_ptr().cast()),
            (data.len() * 2) as u32,
        )
    };
    if err.is_err() {
        eprintln!("[aregoland] notifications: app name not registered ({value_name}: {err:?})");
    }
}
