//! 7139: a file saved from the page always lands where a person finds it.
//!
//! THE CAUSE. Every save of the page (a recorded call, a file from the cloud,
//! a data export) is a download of the web view. wry puts it into the desktop's
//! download folder, and where the desktop names none (no `user-dirs.dirs`: a
//! small desktop without xdg-user-dirs, or the check app's own profile) into
//! the current folder. An AppImage starts in its own read-only mount, so WebKit
//! cannot write there and cancels the download without a word. MEASURED
//! 28.12.2026 on the test VM in the running shell: without the entry „Load
//! request cancelled" for every recording, with it every file there.
//!
//! WHAT THIS FILE DOES. It is asked for the place of each download. A download
//! folder the desktop names stays; one that is missing on the disk is made. No
//! folder named: `Downloads` in the person's home.
//!
//! The handler can only be given to a window while it is built, so on Linux the
//! main window is not built by Tauri from `tauri.conf.json` but by `open_window`,
//! first thing in the setup, from the same entry.
#![cfg(target_os = "linux")]

use std::fs;
use std::path::{Path, PathBuf};
use tauri::webview::DownloadEvent;
use tauri::{Manager, WebviewWindowBuilder};

/// Keeps Tauri from building the windows itself; `open_window` does it.
pub fn hold_windows<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }
}

/// Builds the windows of `tauri.conf.json`, each with a place for its downloads.
pub fn open_window<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    for config in &app.config().app.windows {
        WebviewWindowBuilder::from_config(app.handle(), config)?
            .on_download(|webview, event| {
                match event {
                    DownloadEvent::Requested { destination, .. } => {
                        let path = webview.path();
                        if let Some(folder) = folder(path.download_dir().ok(), path.home_dir().ok()) {
                            if destination.parent() != Some(folder.as_path()) {
                                if let Some(name) = destination.file_name().map(PathBuf::from) {
                                    *destination = free_name(&folder, &name);
                                }
                            }
                        }
                    }
                    // No path and no name: they can tell who was called.
                    DownloadEvent::Finished { success: false, .. } => eprintln!("[aregoland] a download could not be saved"),
                    _ => {}
                }
                true
            })
            .build()?;
    }
    Ok(())
}

/// The folder for downloads: the one the desktop names, else `Downloads` in the home; made if missing.
fn folder(named: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    [named, home.map(|h| h.join("Downloads"))]
        .into_iter()
        .flatten()
        .find(|folder| fs::create_dir_all(folder).is_ok())
}

/// `name` in `folder`, counted up while a file of that name is there.
fn free_name(folder: &Path, name: &Path) -> PathBuf {
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let ending = name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut path = folder.join(name);
    let mut count = 1;
    while path.exists() {
        path = folder.join(format!("{stem} ({count}){ending}"));
        count += 1;
    }
    path
}
