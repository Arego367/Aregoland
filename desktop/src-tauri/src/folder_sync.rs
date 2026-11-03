// 4237 — the folder hands of the Windows/Linux shell for folder sync (card 10
// 10.61). The plan is the core's (core/src/cards/cloud/folder_sync.rs), the
// runner is the page's (src/app/lib/nest/folder-sync.ts, `FolderShell`); this
// file only touches the folders on this PC:
//
//   folder_roots       — the folders the person picked (also: does this shell
//                        know folder sync at all — an older one has no command)
//   folder_pick        — the system's folder picker; the pick becomes a root
//   folder_forget      — a root leaves the list (nothing on disk is touched)
//   folder_list        — every file below a root, recursively: path, size, mtime
//   folder_read_chunk  — a piece of a file (base64), like desktop_read_chunk
//   folder_write_chunk — a piece into `<file>.aregoland-teil` (first piece
//                        creates it, the next ones append)
//   folder_write_done  — the finished part file takes the file's place
//   folder_remove      — a file goes (gone already = fine); empty folders above
//                        it up to the root go too
//   folder_free_space  — free bytes on the root's disk (None = not measured)
//   folder_stamp       — one short stamp of the whole listing; the page looks at
//                        it every few seconds and starts a round when it moved.
//                        That is the "watch": no new crate — the fs plugin's
//                        watcher needs `notify`, which is not in the tree.
//
// Guard: a command reaches only below a root the person picked in the system
// dialog of THIS shell (kept in `sync-folders.json`, app_local_data_dir). The
// page cannot name another place — not by an absolute path, not by `..`, not
// through a symbolic link inside the folder (links are neither listed nor
// followed). A download is written next to the file and only renamed into
// place when it is whole, so a broken transfer never looks like a changed file.

use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use tauri::Manager;

use crate::b64;

const ROOTS_FILE: &str = "sync-folders.json";
/// The part file of a download in progress — never listed, never synced.
pub const PART_SUFFIX: &str = ".aregoland-teil";
/// Files the systems lay into folders by themselves; they are no one's content.
const SYSTEM_FILES: [&str; 3] = ["desktop.ini", "Thumbs.db", ".DS_Store"];
/// More files than this in one folder: the listing stops (the Nest takes 5000).
const MAX_FILES: usize = 100_000;
/// A piece is chosen small by the page; capped so a broken call cannot eat memory.
const MAX_CHUNK: u64 = 64 * 1024 * 1024;

pub struct FolderRoots(pub Mutex<Vec<PathBuf>>);

fn roots_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join(ROOTS_FILE))
}

pub fn load(app: &tauri::AppHandle) -> FolderRoots {
    let list = roots_file(app)
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .unwrap_or_default()
        .into_iter()
        .map(PathBuf::from)
        .collect();
    FolderRoots(Mutex::new(list))
}

fn save(app: &tauri::AppHandle, list: &[PathBuf]) -> Result<(), String> {
    let file = roots_file(app).ok_or_else(|| "no_data_dir".to_string())?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("mkdir: {e}"))?;
    }
    let text: Vec<String> = list.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    let json = serde_json::to_string(&text).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("write: {e}"))?;
    fs::rename(&tmp, &file).map_err(|e| format!("rename: {e}"))
}

/// The root as the page names it — only one the person picked.
fn root_of(state: &FolderRoots, root: &str) -> Result<PathBuf, String> {
    let guard = state.0.lock().map_err(|_| "roots_lock".to_string())?;
    let found = guard
        .iter()
        .find(|p| p.to_string_lossy() == root)
        .cloned()
        .ok_or_else(|| "root_not_picked".to_string())?;
    if !found.is_dir() {
        return Err("root_missing".to_string());
    }
    Ok(found)
}

/// One segment of a relative path the Nest may carry to every system.
fn segment_ok(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg != ".."
        && !seg.contains('\0')
        && !seg.contains('\\')
        && !(cfg!(windows) && seg.contains(':'))
}

/// `a/b/c.txt` below `root`, refusing every way out of it.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.len() > 4096 {
        return Err("path_invalid".to_string());
    }
    let mut out = root.to_path_buf();
    for seg in rel.split('/') {
        if !segment_ok(seg) {
            return Err("path_invalid".to_string());
        }
        // The segment must stay ONE normal component on this system too.
        let mut comps = Path::new(seg).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => {}
            _ => return Err("path_invalid".to_string()),
        }
        out.push(seg);
        // No link on the way: a link inside the folder could point anywhere.
        if let Ok(meta) = fs::symlink_metadata(&out) {
            if meta.file_type().is_symlink() {
                return Err("path_link".to_string());
            }
        }
    }
    Ok(out)
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct LocalFile {
    path: String,
    size: u64,
    mtime: u64,
}

fn mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Every file below `root` (links and part files left out), sorted by path.
pub fn list_files(root: &Path) -> Result<Vec<LocalFile>, String> {
    let mut out = Vec::new();
    let mut stack: Vec<(PathBuf, String)> = vec![(root.to_path_buf(), String::new())];
    while let Some((dir, prefix)) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            // The root itself must be readable; a folder below it that is not
            // (no right to it) is left out rather than failing the whole list.
            Err(e) if prefix.is_empty() => return Err(format!("list: {e}")),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let Ok(name) = entry.file_name().into_string() else { continue };
            if !segment_ok(&name) {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue };
            let rel = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push((entry.path(), rel));
            } else if meta.is_file() {
                if name.ends_with(PART_SUFFIX) || SYSTEM_FILES.contains(&name.as_str()) {
                    continue;
                }
                out.push(LocalFile { path: rel, size: meta.len(), mtime: mtime_ms(&meta) });
                if out.len() >= MAX_FILES {
                    return Err("too_many_files".to_string());
                }
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// A short stamp of the listing: it moves when a file comes, goes or changes.
pub fn stamp_of(files: &[LocalFile]) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for f in files {
        f.path.hash(&mut h);
        f.size.hash(&mut h);
        f.mtime.hash(&mut h);
    }
    format!("{}-{:016x}", files.len(), h.finish())
}

fn part_of(target: &Path) -> PathBuf {
    let mut name = target.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(PART_SUFFIX);
    target.with_file_name(name)
}

pub fn write_piece(root: &Path, rel: &str, bytes: &[u8], append: bool) -> Result<(), String> {
    let target = resolve(root, rel)?;
    let part = part_of(&target);
    if let Some(parent) = part.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir: {e}"))?;
    }
    // The folders just made must not be links either (a race from outside).
    resolve(root, rel)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .append(append)
        .truncate(!append)
        .open(&part)
        .map_err(|e| format!("open: {e}"))?;
    file.write_all(bytes).map_err(|e| format!("write: {e}"))
}

pub fn write_finish(root: &Path, rel: &str) -> Result<(), String> {
    let target = resolve(root, rel)?;
    let part = part_of(&target);
    if !part.is_file() {
        return Err("no_part".to_string());
    }
    if target.is_dir() {
        return Err("target_is_folder".to_string());
    }
    fs::rename(&part, &target).map_err(|e| format!("rename: {e}"))
}

pub fn remove_file(root: &Path, rel: &str) -> Result<(), String> {
    let target = resolve(root, rel)?;
    match fs::remove_file(&target) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("remove: {e}")),
    }
    // Folders left empty by the deletion go too — up to, never including, the root.
    let mut dir = target.parent().map(Path::to_path_buf);
    while let Some(d) = dir {
        if d == root || !d.starts_with(root) || fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    Ok(())
}

pub fn read_piece(root: &Path, rel: &str, offset: u64, len: u64) -> Result<Vec<u8>, String> {
    let target = resolve(root, rel)?;
    let mut file = fs::File::open(&target).map_err(|e| format!("read: {e}"))?;
    file.seek(SeekFrom::Start(offset)).map_err(|e| format!("seek: {e}"))?;
    let capped = len.min(MAX_CHUNK) as usize;
    let mut buf = vec![0u8; capped];
    let mut filled = 0usize;
    while filled < capped {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) => return Err(format!("read: {e}")),
        }
    }
    buf.truncate(filled);
    Ok(buf)
}

#[cfg(target_os = "linux")]
fn free_bytes(root: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(root.as_os_str().as_bytes()).ok()?;
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a valid NUL-terminated path, `st` a writable struct.
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    Some((st.f_bavail as u64).saturating_mul(st.f_frsize as u64))
}

#[cfg(target_os = "windows")]
fn free_bytes(root: &Path) -> Option<u64> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let path = HSTRING::from(root.as_os_str());
    let mut free: u64 = 0;
    // SAFETY: `path` lives over the call, `free` is a writable u64.
    unsafe { GetDiskFreeSpaceExW(&path, Some(&mut free), None, None) }.ok()?;
    Some(free)
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn free_bytes(_root: &Path) -> Option<u64> {
    None
}

// ── The commands ─────────────────────────────────────────────────────────────

#[derive(serde::Serialize)]
pub struct Picked {
    root: String,
    name: String,
}

#[tauri::command]
pub fn folder_roots(state: tauri::State<FolderRoots>) -> Result<Vec<String>, String> {
    let guard = state.0.lock().map_err(|_| "roots_lock".to_string())?;
    Ok(guard.iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

/// The system's folder picker (async: the dialog must not block the main thread).
#[tauri::command]
pub async fn folder_pick(
    app: tauri::AppHandle,
    state: tauri::State<'_, FolderRoots>,
    title: String,
) -> Result<Option<Picked>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        // 4237r: on Windows a pick once never answered (C:\kz, the button stayed
        // dead). The dialog now waits on a blocking thread of its own, and a
        // panic on the way becomes an answer („pick_panicked") instead of an
        // IPC call that never returns.
        let dialog_app = app.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || {
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                dialog_app.dialog().file().set_title(title).blocking_pick_folder()
            }))
        })
        .await
        .map_err(|e| format!("pick_join: {e}"))?
        .map_err(|_| "pick_panicked".to_string())?;
        let Some(picked) = picked else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|e| format!("pick: {e}"))?;
        if !path.is_absolute() || !path.is_dir() {
            return Err("path_not_a_directory".to_string());
        }
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        let root = path.to_string_lossy().into_owned();
        let mut guard = state.0.lock().map_err(|_| "roots_lock".to_string())?;
        if !guard.contains(&path) {
            guard.push(path);
            save(&app, &guard)?;
        }
        Ok(Some(Picked { root, name }))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state, title);
        Err("desktop_only".to_string())
    }
}

#[tauri::command]
pub fn folder_forget(
    app: tauri::AppHandle,
    state: tauri::State<FolderRoots>,
    root: String,
) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "roots_lock".to_string())?;
    let before = guard.len();
    guard.retain(|p| p.to_string_lossy() != root.as_str());
    if guard.len() != before {
        save(&app, &guard)?;
    }
    Ok(())
}

#[tauri::command]
pub fn folder_list(state: tauri::State<FolderRoots>, root: String) -> Result<Vec<LocalFile>, String> {
    list_files(&root_of(&state, &root)?)
}

#[tauri::command]
pub fn folder_stamp(state: tauri::State<FolderRoots>, root: String) -> Result<String, String> {
    Ok(stamp_of(&list_files(&root_of(&state, &root)?)?))
}

#[tauri::command]
pub fn folder_read_chunk(
    state: tauri::State<FolderRoots>,
    root: String,
    path: String,
    offset: u64,
    len: u64,
) -> Result<String, String> {
    Ok(b64::encode(&read_piece(&root_of(&state, &root)?, &path, offset, len)?))
}

#[tauri::command]
pub fn folder_write_chunk(
    state: tauri::State<FolderRoots>,
    root: String,
    path: String,
    data_b64: String,
    append: bool,
) -> Result<(), String> {
    let bytes = b64::decode(data_b64.as_bytes()).map_err(|e| format!("bad_base64: {e}"))?;
    write_piece(&root_of(&state, &root)?, &path, &bytes, append)
}

#[tauri::command]
pub fn folder_write_done(state: tauri::State<FolderRoots>, root: String, path: String) -> Result<(), String> {
    write_finish(&root_of(&state, &root)?, &path)
}

#[tauri::command]
pub fn folder_remove(state: tauri::State<FolderRoots>, root: String, path: String) -> Result<(), String> {
    remove_file(&root_of(&state, &root)?, &path)
}

#[tauri::command]
pub fn folder_free_space(state: tauri::State<FolderRoots>, root: String) -> Result<Option<u64>, String> {
    Ok(free_bytes(&root_of(&state, &root)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("aregoland-folder-{tag}-{n}"));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn resolve_refuses_every_way_out() {
        let root = temp_root("resolve");
        assert!(resolve(&root, "a/b.txt").is_ok());
        for bad in ["", "../x", "a/../../x", "/etc/passwd", "a//b", "./a", "a\\b", "a/\0"] {
            assert!(resolve(&root, bad).is_err(), "{bad:?} must be refused");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn links_are_neither_listed_nor_followed() {
        let root = temp_root("link");
        let outside = temp_root("outside");
        fs::write(outside.join("secret.txt"), b"x").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("out")).unwrap();
        fs::write(root.join("own.txt"), b"y").unwrap();
        let listed: Vec<String> = list_files(&root).unwrap().into_iter().map(|f| f.path).collect();
        assert_eq!(listed, vec!["own.txt".to_string()]);
        assert!(read_piece(&root, "out/secret.txt", 0, 10).is_err());
        assert!(write_piece(&root, "out/new.txt", b"z", false).is_err());
        assert!(!outside.join("new.txt").exists());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn a_download_shows_only_when_whole() {
        let root = temp_root("write");
        write_piece(&root, "sub/a.txt", b"eins", false).unwrap();
        write_piece(&root, "sub/a.txt", b"zwei", true).unwrap();
        // The part file is not content: not listed, not in the stamp.
        assert!(list_files(&root).unwrap().is_empty());
        write_finish(&root, "sub/a.txt").unwrap();
        assert_eq!(fs::read(root.join("sub/a.txt")).unwrap(), b"einszwei");
        let files = list_files(&root).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "sub/a.txt");
        assert_eq!(files[0].size, 8);
        assert_eq!(read_piece(&root, "sub/a.txt", 4, 100).unwrap(), b"zwei");
        // Overwrite in place.
        write_piece(&root, "sub/a.txt", b"drei", false).unwrap();
        write_finish(&root, "sub/a.txt").unwrap();
        assert_eq!(fs::read(root.join("sub/a.txt")).unwrap(), b"drei");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn remove_takes_empty_folders_but_never_the_root() {
        let root = temp_root("remove");
        write_piece(&root, "x/y/z.txt", b"1", false).unwrap();
        write_finish(&root, "x/y/z.txt").unwrap();
        fs::write(root.join("x/keep.txt"), b"2").unwrap();
        remove_file(&root, "x/y/z.txt").unwrap();
        assert!(!root.join("x/y").exists());
        assert!(root.join("x/keep.txt").exists());
        remove_file(&root, "x/keep.txt").unwrap();
        assert!(!root.join("x").exists());
        assert!(root.is_dir());
        // Gone already is fine.
        remove_file(&root, "x/keep.txt").unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn stamp_moves_with_the_folder() {
        let root = temp_root("stamp");
        fs::write(root.join("Thumbs.db"), b"system").unwrap();
        let empty = stamp_of(&list_files(&root).unwrap());
        fs::write(root.join("a.txt"), b"1").unwrap();
        let one = stamp_of(&list_files(&root).unwrap());
        assert_ne!(empty, one);
        assert_eq!(one, stamp_of(&list_files(&root).unwrap()));
        fs::write(root.join("a.txt"), b"12").unwrap();
        assert_ne!(one, stamp_of(&list_files(&root).unwrap()));
        fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    #[test]
    fn free_space_is_measured() {
        let root = temp_root("free");
        assert!(free_bytes(&root).unwrap_or(0) > 0);
        fs::remove_dir_all(&root).unwrap();
    }
}
