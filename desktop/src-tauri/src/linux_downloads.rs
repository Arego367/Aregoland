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
//!
//! HOW IT ENDED (`ended`, `open_folder`). WebKitGTK shows nothing of a download,
//! so the page asks how its save ended and says it. Both name the download by
//! its address, never by a path: the page learns the folder's name only, and can
//! open nothing but a folder this shell itself saved to. wry's own end is not
//! used: after one failed download it calls every later one failed too.
#![cfg(target_os = "linux")]

use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::{Mutex, MutexGuard};
use tauri::async_runtime::{channel, Sender};
use tauri::webview::DownloadEvent;
use tauri::{Manager, WebviewWindowBuilder};
use webkit2gtk::gio::{self, prelude::*};
use webkit2gtk::glib::prelude::ToVariant;
use webkit2gtk::{DownloadExt, URIRequestExt, WebContextExt, WebViewExt};

/// So many downloads are remembered; the oldest ended one goes first.
const REMEMBERED: usize = 50;
/// The file manager may have to start first.
const FILE_MANAGER_MS: i32 = 10_000;

struct Download {
    url: String,
    path: Option<PathBuf>,
    /// Whether the file is there; None while it is being written.
    saved: Option<bool>,
    waiting: Vec<Sender<()>>,
}

static DOWNLOADS: Mutex<Vec<Download>> = Mutex::new(Vec::new());

fn downloads() -> MutexGuard<'static, Vec<Download>> {
    DOWNLOADS.lock().unwrap_or_else(|e| e.into_inner())
}

/// The download of this address, remembered from now on.
fn entry<'a>(list: &'a mut Vec<Download>, url: &str) -> &'a mut Download {
    if let Some(at) = list.iter().position(|d| d.url == url) {
        return &mut list[at];
    }
    if list.len() >= REMEMBERED {
        let oldest = list.iter().position(|d| d.saved.is_some()).unwrap_or(0);
        list.remove(oldest);
    }
    list.push(Download { url: url.to_string(), path: None, saved: None, waiting: Vec::new() });
    list.last_mut().expect("just pushed")
}

/// Waits for the end of a download: the name of its folder, or None when it could not be saved.
pub async fn ended(url: String) -> Option<String> {
    let mut wait = {
        let mut list = downloads();
        let download = entry(&mut list, &url);
        if download.saved.is_some() {
            None
        } else {
            let (tell, told) = channel(1);
            download.waiting.push(tell);
            Some(told)
        }
    };
    if let Some(told) = wait.as_mut() {
        told.recv().await;
    }
    let list = downloads();
    let download = list.iter().find(|d| d.url == url && d.saved == Some(true))?;
    Some(download.path.as_ref()?.parent()?.file_name()?.to_string_lossy().into_owned())
}

/// Opens the folder a download was saved to, in the computer's file manager.
pub fn open_folder(url: &str) -> Result<(), String> {
    let path = downloads()
        .iter()
        .find(|d| d.url == url && d.saved == Some(true))
        .and_then(|d| d.path.clone())
        .ok_or("nothing saved from this address")?;
    let folder = path.parent().filter(|f| f.is_dir()).ok_or("the folder is gone")?;
    // The file manager over the bus starts with the desktop's own surroundings,
    // not the AppImage's; it also marks the file.
    if show_in_file_manager(&path).is_ok() {
        return Ok(());
    }
    let mut child = desktop_command("xdg-open")
        .arg(folder)
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("xdg-open: {e}"))?;
    // It can stay as long as the file manager's window; one that finds none ends at once.
    let (tell, told) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tell.send(child.wait().map(|s| s.success()).unwrap_or(false));
    });
    match told.recv_timeout(std::time::Duration::from_secs(3)) {
        Ok(false) => Err("xdg-open found no file manager".into()),
        _ => Ok(()),
    }
}

fn show_in_file_manager(path: &Path) -> Result<(), String> {
    let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).map_err(|e| e.to_string())?;
    let file = gio::File::for_path(path).uri().to_string();
    bus.call_sync(
        Some("org.freedesktop.FileManager1"),
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1",
        "ShowItems",
        Some(&(vec![file], String::new()).to_variant()),
        None,
        gio::DBusCallFlags::NONE,
        FILE_MANAGER_MS,
        gio::Cancellable::NONE,
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// A program of the computer, without what the AppImage put into the environment for itself.
fn desktop_command(program: &str) -> Command {
    let mut command = Command::new(program);
    command.env_remove("LD_LIBRARY_PATH");
    let Some(mount) = std::env::var("APPDIR").ok().filter(|m| !m.is_empty()) else { return command };
    for (name, value) in std::env::vars_os() {
        let Some(value) = value.to_str().filter(|v| v.contains(&mount)) else { continue };
        let own: Vec<&str> = value.split(':').filter(|part| !part.is_empty() && !part.contains(&mount)).collect();
        if own.is_empty() {
            command.env_remove(&name);
        } else {
            command.env(&name, own.join(":"));
        }
    }
    command
}

/// Learns from the web view itself how each download ends.
fn watch_ends<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    window.with_webview(|platform| {
        let Some(context) = WebViewExt::context(&platform.inner()) else {
            eprintln!("[aregoland] downloads: the web view has no context");
            return;
        };
        context.connect_download_started(|_, download| {
            let failed = Rc::new(Cell::new(false));
            let fails = failed.clone();
            download.connect_failed(move |_, _| fails.set(true));
            download.connect_finished(move |download| {
                let Some(url) = download.request().and_then(|r| r.uri()) else { return };
                let mut list = downloads();
                let download = entry(&mut list, &url);
                let saved = !failed.get() && download.path.as_ref().is_some_and(|p| p.is_file());
                if !saved {
                    // No path and no name: they can tell who was called.
                    eprintln!("[aregoland] a download could not be saved");
                }
                download.saved = Some(saved);
                for waiting in download.waiting.drain(..) {
                    let _ = waiting.try_send(());
                }
            });
        });
    })
}

/// Keeps Tauri from building the windows itself; `open_window` does it.
pub fn hold_windows<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }
}

/// Builds the windows of `tauri.conf.json`, each with a place for its downloads.
pub fn open_window<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    for config in &app.config().app.windows {
        let window = WebviewWindowBuilder::from_config(app.handle(), config)?
            .on_download(|webview, event| {
                if let DownloadEvent::Requested { url, destination } = event {
                    let path = webview.path();
                    if let Some(folder) = folder(path.download_dir().ok(), path.home_dir().ok()) {
                        if destination.parent() != Some(folder.as_path()) {
                            if let Some(name) = destination.file_name().map(PathBuf::from) {
                                *destination = free_name(&folder, &name);
                            }
                        }
                    }
                    entry(&mut downloads(), url.as_str()).path = Some(destination.clone());
                }
                true
            })
            .build()?;
        watch_ends(&window)?;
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
