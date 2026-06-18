// Aregoland Desktop — Wolke-Bridge (Aufgabe 1227a, Card 10.4).
//
// Tauri-Wrapper um die bestehende Web-App. Exponiert fünf Commands an die
// Web-Seite (`@tauri-apps/api/core` → `invoke`):
//
//   desktop_get_root_folder    — aktueller Wolke-Wurzelordner (Option<String>)
//   desktop_set_root_folder    — Wurzel-Pfad persistieren (kommt aus dem
//                                Dateiauswahl-Dialog im Frontend)
//   desktop_write_file         — verschlüsseltes Blob unter <root>/<key>
//                                ablegen
//   desktop_read_file          — Blob unter <root>/<key> zurückliefern
//   desktop_delete_file        — Datei unter <root>/<key> löschen (idempotent)
//
// Storage-Key-Format vom Server: `user-cloud/<owner>/<file_id>` bzw.
// `space-cloud/<space_id>/<file_id>`. Path-Traversal-Schutz: nur
// Component::Normal-Segmente sind erlaubt, kein `..`, kein absoluter Pfad,
// keine Windows-Laufwerks-Präfixe.
//
// Persistenz des Wurzel-Pfads: einzeilige UTF-8-Datei `root.txt` in
// `app_local_data_dir()`. Idempotent — der Pfad überlebt App-Neustarts.

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use tauri::Manager;

struct RootFolderState(Mutex<Option<PathBuf>>);

const ROOT_FILE: &str = "root.txt";

fn app_data_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|err| format!("app_local_data_dir: {err}"))
}

fn read_persisted_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app_data_root(app).ok()?;
    let file = dir.join(ROOT_FILE);
    let text = fs::read_to_string(&file).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

fn write_persisted_root(app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    let dir = app_data_root(app)?;
    fs::create_dir_all(&dir).map_err(|err| format!("create_dir_all: {err}"))?;
    let file = dir.join(ROOT_FILE);
    let mut handle =
        fs::File::create(&file).map_err(|err| format!("create root.txt: {err}"))?;
    handle
        .write_all(path.to_string_lossy().as_bytes())
        .map_err(|err| format!("write root.txt: {err}"))?;
    Ok(())
}

fn validate_storage_key(key: &str) -> Result<PathBuf, String> {
    if key.is_empty() {
        return Err("storage_key_empty".to_string());
    }
    if key.len() > 512 {
        return Err("storage_key_too_long".to_string());
    }
    let path = Path::new(key);
    for component in path.components() {
        match component {
            Component::Normal(seg) => {
                // Verbiete versteckte Spezial-Segmente. Component::Normal
                // schließt `.`/`..` bereits aus, aber wir wollen auch keine
                // leere Komponente oder NUL-Bytes.
                let s = seg.to_string_lossy();
                if s.is_empty() || s.contains('\0') {
                    return Err("storage_key_invalid_segment".to_string());
                }
            }
            _ => return Err("storage_key_traversal".to_string()),
        }
    }
    Ok(path.to_path_buf())
}

fn resolve_under_root(state: &RootFolderState, key: &str) -> Result<PathBuf, String> {
    let rel = validate_storage_key(key)?;
    let guard = state.0.lock().map_err(|_| "root_lock_poisoned".to_string())?;
    let root = guard
        .as_ref()
        .ok_or_else(|| "root_folder_not_set".to_string())?;
    Ok(root.join(rel))
}

#[tauri::command]
fn desktop_get_root_folder(state: tauri::State<RootFolderState>) -> Result<Option<String>, String> {
    let guard = state.0.lock().map_err(|_| "root_lock_poisoned".to_string())?;
    Ok(guard.as_ref().map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
fn desktop_set_root_folder(
    app: tauri::AppHandle,
    state: tauri::State<RootFolderState>,
    path: String,
) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("path_empty".to_string());
    }
    let buf = PathBuf::from(trimmed);
    if !buf.is_absolute() {
        return Err("path_must_be_absolute".to_string());
    }
    if !buf.is_dir() {
        return Err("path_not_a_directory".to_string());
    }
    write_persisted_root(&app, &buf)?;
    let mut guard = state.0.lock().map_err(|_| "root_lock_poisoned".to_string())?;
    *guard = Some(buf);
    Ok(())
}

#[tauri::command]
fn desktop_write_file(
    state: tauri::State<RootFolderState>,
    storage_key: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let target = resolve_under_root(&state, &storage_key)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("mkdir: {err}"))?;
    }
    fs::write(&target, &bytes).map_err(|err| format!("write: {err}"))?;
    Ok(())
}

#[tauri::command]
fn desktop_read_file(
    state: tauri::State<RootFolderState>,
    storage_key: String,
) -> Result<Vec<u8>, String> {
    let target = resolve_under_root(&state, &storage_key)?;
    fs::read(&target).map_err(|err| format!("read: {err}"))
}

#[tauri::command]
fn desktop_delete_file(
    state: tauri::State<RootFolderState>,
    storage_key: String,
) -> Result<(), String> {
    let target = resolve_under_root(&state, &storage_key)?;
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("remove: {err}")),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Aufgabe 493: signierter Selbst-Updater der Hülle. Der `updater`-Plugin
        // prüft + lädt das signierte NSIS-Setup (Endpoint + Public-Key stehen in
        // tauri.conf.json); `process` liefert den Neustart (relaunch) nach der
        // Installation. Beide werden von der live geladenen Web-Seite per IPC
        // angesteuert (Berechtigungen in capabilities/default.json).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Fenster-Größe + -Position über App-Neustarts merken (Aufgabe 491).
        // Der offizielle window-state-Plugin speichert beim Beenden
        // Größe/Position/Maximiert-Status und stellt sie beim nächsten Start
        // wieder her — sonst öffnet Tauri jedes Mal mit den Default-Maßen aus
        // tauri.conf.json.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let initial = read_persisted_root(&app.handle());
            app.manage(RootFolderState(Mutex::new(initial)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_get_root_folder,
            desktop_set_root_folder,
            desktop_write_file,
            desktop_read_file,
            desktop_delete_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running aregoland-desktop");
}

#[cfg(test)]
mod tests {
    use super::validate_storage_key;

    #[test]
    fn rejects_empty() {
        assert!(validate_storage_key("").is_err());
    }

    #[test]
    fn rejects_traversal() {
        assert!(validate_storage_key("../foo").is_err());
        assert!(validate_storage_key("user-cloud/../etc/passwd").is_err());
    }

    #[test]
    fn rejects_absolute() {
        assert!(validate_storage_key("/etc/passwd").is_err());
    }

    #[test]
    fn accepts_normal_user_cloud_key() {
        let p = validate_storage_key("user-cloud/abc123/file-xyz").unwrap();
        assert_eq!(p.components().count(), 3);
    }

    #[test]
    fn accepts_dotted_filename() {
        // Punkte in der Mitte erlaubt — nur `..`-Segmente blockt der Component-
        // Test (Component::ParentDir matcht nicht `Component::Normal`).
        assert!(validate_storage_key("user-cloud/abc/foto.jpg.enc").is_ok());
    }
}
