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

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::str::FromStr;
use std::sync::Mutex;

use base64::Engine;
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

// ── Aufgabe 486v: nativer HTTP-Client (Cloud-Backup-Transfer, CORS umgehen) ───
//
// Die Web-Seite signiert ihre S3-Anfragen selbst (SigV4, cloud-backup-transfer.ts)
// und ruft hier den nativen Rust-HTTP-Client auf, statt über WebView-fetch zu
// gehen. Damit unterliegt der Transfer NICHT der Browser-CORS-Policy und braucht
// kein CORS am Bucket. Bytes laufen base64-kodiert über die IPC-Grenze; die Pakete
// sind ohnehin schon Ende-zu-Ende verschlüsselt (BKv1). Der Aregoland-Server ist
// hier NICHT beteiligt — das Gerät spricht den eigenen Cloud-Anbieter direkt an.

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeHttpRequest {
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body_b64: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeHttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    body_b64: String,
}

#[tauri::command]
async fn native_http_request(request: NativeHttpRequest) -> Result<NativeHttpResponse, String> {
    let method = reqwest::Method::from_str(&request.method)
        .map_err(|err| format!("bad_method: {err}"))?;

    let mut header_map = reqwest::header::HeaderMap::new();
    for (name, value) in &request.headers {
        let header_name = reqwest::header::HeaderName::from_str(name)
            .map_err(|err| format!("bad_header_name: {err}"))?;
        let header_value = reqwest::header::HeaderValue::from_str(value)
            .map_err(|err| format!("bad_header_value: {err}"))?;
        header_map.insert(header_name, header_value);
    }

    let body: Vec<u8> = match request.body_b64 {
        Some(ref b64) if !b64.is_empty() => base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|err| format!("bad_body_base64: {err}"))?,
        _ => Vec::new(),
    };

    let client = reqwest::Client::builder()
        .build()
        .map_err(|err| format!("client_build: {err}"))?;

    let mut builder = client.request(method, &request.url).headers(header_map);
    if !body.is_empty() {
        builder = builder.body(body);
    }

    // Ein Transport-Fehler (Anbieter nie erreicht) wird als Err zurückgegeben —
    // die Web-Seite meldet das wie einen Netz-/CORS-Fehler. HTTP-Status-Fehler
    // (4xx/5xx) kommen MIT Antwort normal zurück (status im Ergebnis).
    let response = builder
        .send()
        .await
        .map_err(|err| format!("request_failed: {err}"))?;

    let status = response.status().as_u16();
    let mut headers = HashMap::new();
    for (name, value) in response.headers() {
        if let Ok(v) = value.to_str() {
            headers.insert(name.as_str().to_string(), v.to_string());
        }
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|err| format!("read_body: {err}"))?;
    let body_b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

    Ok(NativeHttpResponse {
        status,
        headers,
        body_b64,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Aufgabe 497y: native Android-Brücke als Tauri-Plugin. Auf ALLEN
        // Plattformen registriert — auf Android führt es die vier Brücken-Befehle
        // (shell_info/open_play_store/set_quiet_hours/set_notif_prefs) per Kotlin
        // aus, auf Desktop liefert der Stub bewusst „kein Android-Shell" (das
        // Frontend behandelt PC-Tauri damit wie heute als Nicht-nativ).
        .plugin(tauri_plugin_aregolandnative::init());

    // Aufgabe 497m: Desktop-only-Plugins. Auf Android/iOS gibt es keine Fenster
    // (window-state) und keinen Eigenbau-Selbst-Updater — die Mobil-Hülle wird
    // über den Play Store / App Store aktualisiert (CEO 497g/497j). Auf Mobil
    // sind diese Plugins gar nicht erst als Dependency vorhanden (Cargo.toml
    // target-cfg), darum hier mit `#[cfg(desktop)]` ausgeklammert.
    #[cfg(desktop)]
    {
        builder = builder
            // Aufgabe 493: signierter Selbst-Updater der Hülle. Der `updater`-
            // Plugin prüft + lädt das signierte NSIS-Setup (Endpoint + Public-Key
            // stehen in tauri.conf.json); `process` liefert den Neustart
            // (relaunch) nach der Installation. Beide werden von der live
            // geladenen Web-Seite per IPC angesteuert (capabilities/default.json).
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init())
            // Fenster-Größe + -Position über App-Neustarts merken (Aufgabe 491).
            // Speichert beim Beenden Größe/Position/Maximiert-Status und stellt
            // sie beim nächsten Start wieder her.
            .plugin(tauri_plugin_window_state::Builder::default().build());
    }

    builder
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
            native_http_request,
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
