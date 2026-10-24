//! 3771: dev's web storage that the switch „Testumgebung" (3461y, gone) left in
//! the Windows and Linux store shell — the counterpart of the Android plugin's
//! `WebStorage.deleteOrigin` and the Apple shell's `WKWebsiteDataStore.removeData`.
//!
//! THE LEFTOVER. Whoever pressed the switch got dev's page in the store shell's
//! own web view profile: its localStorage and IndexedDB there hold that test
//! account's identity and keys and the own-data copy merged in
//! (`applyArrivingCopy`). The switch is gone (3653c/d); nothing reads it any
//! more, so it goes (card 0.130, „Leftovers of the switch on people's devices").
//!
//! WHAT THIS FILE DOES. Once per start of the store shell, on the main
//! window's web view — a no-op when nothing is there:
//! * Windows (WebView2): the DevTools protocol's `Storage.clearDataForOrigin`
//!   for dev's origin, every storage type. Exactly that origin — the shell's
//!   own page (`http://tauri.localhost`) and live are other origins.
//! * Linux (WebKitGTK): WebKit groups its data records by registrable domain,
//!   so dev's storage sits in the record `aregoland.eu`. The shell asks for the
//!   records holding storage only a page of its own writes (local storage,
//!   IndexedDB, service workers, …) — in the store shell no page of
//!   `aregoland.eu` ever runs but dev's from the switch (its own page is
//!   `tauri://localhost`, which WebKit puts in no such record) — and removes
//!   that record with every type. Live's HTTP cache of the same domain goes
//!   with it once; the app sets no cookies. The next start finds no record.
//!
//! The test app never has this (cfg not test_app): its page IS dev's.
//! scripts/check-store-shell.mjs reads `LOG` in the built Windows exe and
//! Linux binary as the proof that the removal is compiled into the store build,
//! and its absence in the test app.
#![cfg(all(not(test_app), any(target_os = "windows", target_os = "linux")))]

use tauri::Manager;

/// The test server's host (test_app.rs `TEST_START_URL`). Kept without scheme
/// and path: the store shell must not carry dev's start page as a whole
/// (check-store-shell.mjs).
const DEV_HOST: &str = "dev.aregoland.eu";

/// The head of every log line here — and the store-shell check's marker.
const LOG: &str = "[aregoland] test world web storage";

#[cfg(target_os = "windows")]
pub fn forget(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("{LOG}: no main window");
        return;
    };
    let result = window.with_webview(|platform| unsafe {
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        use windows::core::{HSTRING, PCWSTR};
        let webview = match platform.controller().CoreWebView2() {
            Ok(webview) => webview,
            Err(err) => {
                eprintln!("{LOG}: {err}");
                return;
            }
        };
        let method = HSTRING::from("Storage.clearDataForOrigin");
        let params = HSTRING::from(format!(r#"{{"origin":"https://{DEV_HOST}","storageTypes":"all"}}"#));
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|result, _| {
            if let Err(err) = result {
                eprintln!("{LOG}: {err}");
            }
            Ok(())
        }));
        if let Err(err) = webview.CallDevToolsProtocolMethod(PCWSTR(method.as_ptr()), PCWSTR(params.as_ptr()), &done) {
            eprintln!("{LOG}: {err}");
        }
    });
    if let Err(err) = result {
        eprintln!("{LOG}: {err}");
    }
}

#[cfg(target_os = "linux")]
pub fn forget(app: &tauri::AppHandle) {
    use webkit2gtk::gio::Cancellable;
    use webkit2gtk::{WebViewExt, WebsiteData, WebsiteDataManagerExt, WebsiteDataManagerExtManual, WebsiteDataTypes};

    let Some(window) = app.get_webview_window("main") else {
        eprintln!("{LOG}: no main window");
        return;
    };
    let result = window.with_webview(|platform| {
        let Some(manager) = WebViewExt::website_data_manager(&platform.inner()) else {
            eprintln!("{LOG}: the web view has no data manager");
            return;
        };
        // Storage only a page of the record's own domain writes.
        let page_storage = WebsiteDataTypes::LOCAL_STORAGE
            | WebsiteDataTypes::SESSION_STORAGE
            | WebsiteDataTypes::INDEXEDDB_DATABASES
            | WebsiteDataTypes::WEBSQL_DATABASES
            | WebsiteDataTypes::OFFLINE_APPLICATION_CACHE
            | WebsiteDataTypes::SERVICE_WORKER_REGISTRATIONS
            | WebsiteDataTypes::DOM_CACHE;
        let remover = manager.clone();
        manager.fetch(page_storage, Cancellable::NONE, move |records| {
            let records = match records {
                Ok(records) => records,
                Err(err) => {
                    eprintln!("{LOG}: {err}");
                    return;
                }
            };
            let dev: Vec<WebsiteData> = records
                .into_iter()
                .filter(|r| r.name().is_some_and(|name| is_dev_record(&name)))
                .collect();
            if dev.is_empty() {
                return;
            }
            let count = dev.len();
            let dev: Vec<&WebsiteData> = dev.iter().collect();
            remover.remove(WebsiteDataTypes::ALL, &dev, Cancellable::NONE, move |done| match done {
                Ok(()) => eprintln!("{LOG}: removed ({count} record)"),
                Err(err) => eprintln!("{LOG}: {err}"),
            });
        });
    });
    if let Err(err) = result {
        eprintln!("{LOG}: {err}");
    }
}

/// WebKit's record name for dev's origin: the registrable domain, or the host
/// itself where WebKit knows no public suffix list.
#[cfg(target_os = "linux")]
fn is_dev_record(name: &str) -> bool {
    name == "aregoland.eu" || name == DEV_HOST
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::is_dev_record;

    #[test]
    fn dev_record_is_only_aregolands() {
        assert!(is_dev_record("aregoland.eu"));
        assert!(is_dev_record("dev.aregoland.eu"));
        assert!(!is_dev_record("localhost"));
        assert!(!is_dev_record("tauri"));
        assert!(!is_dev_record("notaregoland.eu"));
        assert!(!is_dev_record(""));
    }
}
