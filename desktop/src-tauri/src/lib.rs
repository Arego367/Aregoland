// Aregoland Desktop — Wolke-Bridge (Aufgabe 1227a, Card 10.4) + App-Ablage.
//
// Tauri-Wrapper um die bestehende Web-App. Exponiert Commands an die
// Web-Seite (`@tauri-apps/api/core` → `invoke`):
//
//   desktop_get_root_folder    — aktueller Wolke-Wurzelordner (Option<String>)
//   desktop_set_root_folder    — Wurzel-Pfad persistieren (kommt aus dem
//                                Dateiauswahl-Dialog im Frontend)
//   desktop_write_file         — verschlüsseltes Blob unter <root>/<key>
//                                ablegen
//   desktop_read_file          — Blob unter <root>/<key> zurückliefern
//   desktop_delete_file        — Datei unter <root>/<key> löschen (idempotent)
//   desktop_write_chunk        — ein Stück (base64) schreiben/anhängen (958e)
//   desktop_read_chunk         — ein Stück (base64) ab Offset lesen (958e)
//   desktop_stat_file          — Dateigröße oder None (958e)
//   folder_*                   — Ordner-Abgleich mit dem Nest (4237, folder_sync.rs)
//   app_storage_*              — app-private Datei-Ablage (nativer Speicher,
//                                Card 0.11) — eigener Block weiter unten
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

use tauri::Manager;

mod b64;
mod background;
mod folder_sync;
#[cfg(target_os = "linux")]
mod linux_webrtc;
#[cfg(target_os = "windows")]
mod windows_media;
#[cfg(target_os = "windows")]
mod windows_notify;
mod ota_assets;
mod ota_downloader;
mod regal_stream;
#[cfg(test_app)]
mod test_app;
#[cfg(all(not(test_app), any(target_os = "windows", target_os = "linux")))]
mod test_world_storage;

/// The app's commands; the test app adds `get_world` (3653d). One list, so the
/// store app and the test app never drift apart in what they answer.
macro_rules! app_commands {
    ($($extra:ident),*) => {
        tauri::generate_handler![
            desktop_get_root_folder,
            desktop_set_root_folder,
            desktop_write_file,
            desktop_read_file,
            desktop_write_chunk,
            desktop_read_chunk,
            desktop_stat_file,
            desktop_delete_file,
            native_http_request,
            ota_staged_version,
            ota_check_now,
            app_storage_write,
            app_storage_read,
            app_storage_stat,
            app_storage_delete,
            app_storage_rename,
            app_storage_list,
            desktop_get_behavior,
            desktop_set_behavior,
            desktop_present_window,
            regal_stream::regal_answer,
            folder_sync::folder_roots,
            folder_sync::folder_pick,
            folder_sync::folder_forget,
            folder_sync::folder_list,
            folder_sync::folder_stamp,
            folder_sync::folder_read_chunk,
            folder_sync::folder_write_chunk,
            folder_sync::folder_write_done,
            folder_sync::folder_remove,
            folder_sync::folder_free_space,
            $($extra),*
        ]
    };
}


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

// ── Aufgabe 958e: Byte-Weg für große Dateien ─────────────────────────────────
//
// `desktop_write_file`/`desktop_read_file` reichen die Bytes als JSON-Zahlen-Array
// über die IPC-Grenze. Gemessen (Node/V8, dieselbe Engine-Klasse wie im WebView):
// verschlüsselte Bytes blähen sich dabei auf das 3,6-fache als Text auf, das
// Zwischen-Array kostet nochmal 8 Byte je Datei-Byte — und ab etwa 110 MB bricht
// `Array.from` mit „Invalid array length" hart ab. Für Fotos ging das; fürs
// Auslagern von Videos ist es unbrauchbar.
//
// Die Commands hier lösen das doppelt: **base64 statt Zahlen-Array** (1,33× statt
// 3,6×, ein String statt Millionen Array-Elemente — dasselbe Muster, das der
// native HTTP-Client dieser Datei schon nutzt) und **Stückelung** (jeder Aufruf
// trägt nur ein Stück, nie die ganze Datei). Damit ist die Dateigröße nicht mehr
// durch den Arbeitsspeicher begrenzt.
//
// Die alten Commands bleiben: eine ältere Hülle kennt die neuen nicht, und der
// Web-Teil kommt per OTA früher an als ein neuer Installer — er fällt dann auf
// den alten Weg zurück (`tauri-bridge.ts`).

/// Ein Stück in die Datei schreiben. `append: false` legt sie an bzw. kürzt sie
/// auf 0 (erstes Stück), `append: true` hängt an. Der Aufrufer schickt die Stücke
/// in Reihenfolge.
#[tauri::command]
fn desktop_write_chunk(
    state: tauri::State<RootFolderState>,
    storage_key: String,
    data_b64: String,
    append: bool,
) -> Result<(), String> {
    let bytes = b64::decode(data_b64.as_bytes())
        .map_err(|err| format!("bad_base64: {err}"))?;
    let target = resolve_under_root(&state, &storage_key)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("mkdir: {err}"))?;
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .append(append)
        .truncate(!append)
        .open(&target)
        .map_err(|err| format!("open: {err}"))?;
    file.write_all(&bytes).map_err(|err| format!("write: {err}"))?;
    Ok(())
}

/// Ein Stück aus der Datei lesen (base64). Liest ab `offset` höchstens `len`
/// Bytes; am Dateiende kommt entsprechend weniger zurück.
#[tauri::command]
fn desktop_read_chunk(
    state: tauri::State<RootFolderState>,
    storage_key: String,
    offset: u64,
    len: u64,
) -> Result<String, String> {
    use std::io::{Read, Seek, SeekFrom};
    let target = resolve_under_root(&state, &storage_key)?;
    let mut file = fs::File::open(&target).map_err(|err| format!("read: {err}"))?;
    file.seek(SeekFrom::Start(offset))
        .map_err(|err| format!("seek: {err}"))?;
    // `len` ist vom Aufrufer gewählt und klein (ein Stück); trotzdem deckeln,
    // damit eine kaputte Anfrage nicht den Speicher sprengt.
    let capped = len.min(64 * 1024 * 1024) as usize;
    let mut buf = vec![0u8; capped];
    let mut filled = 0usize;
    while filled < capped {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break, // Dateiende
            Ok(n) => filled += n,
            Err(err) => return Err(format!("read: {err}")),
        }
    }
    buf.truncate(filled);
    Ok(b64::encode(&buf))
}

/// Größe der Datei in Byte, oder `None`, wenn es sie nicht gibt. Der Leser
/// braucht sie, um die Stücke zu planen.
#[tauri::command]
fn desktop_stat_file(
    state: tauri::State<RootFolderState>,
    storage_key: String,
) -> Result<Option<u64>, String> {
    let target = resolve_under_root(&state, &storage_key)?;
    match fs::metadata(&target) {
        Ok(meta) => Ok(Some(meta.len())),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("stat: {err}")),
    }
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

/// Only plain web requests go through this proxy. Without the check the web side
/// could hand reqwest any URL it parses (file:, data:, ...), and a typo'd scheme
/// would fail somewhere deep inside the client instead of at the door.
fn check_http_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|err| format!("bad_url: {err}"))?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        other => Err(format!("bad_url_scheme: {other}")),
    }
}

/// Connect phase: a provider that does not answer at all fails fast.
const HTTP_CONNECT_TIMEOUT_SECS: u64 = 20;
/// Silence between two reads of the response: a stalled answer ends the request.
const HTTP_READ_TIMEOUT_SECS: u64 = 60;
/// Whole request, only when it carries a body: a floor plus time for the body at
/// a slow 32 kB/s, so a large part on a weak line still finishes, but a stalled
/// upload does not hang forever (one hung request kept the backup scheduler
/// "running" until the app restarted). Bodyless requests (GET of a whole file)
/// get no total limit — their size is unknown up front; the read timeout above
/// ends them once the answer stalls.
const HTTP_TOTAL_TIMEOUT_FLOOR_SECS: u64 = 120;
const HTTP_TOTAL_TIMEOUT_MIN_RATE_BPS: u64 = 32 * 1024;

fn total_timeout_for(body_len: usize) -> std::time::Duration {
    let body_secs = (body_len as u64) / HTTP_TOTAL_TIMEOUT_MIN_RATE_BPS;
    std::time::Duration::from_secs(HTTP_TOTAL_TIMEOUT_FLOOR_SECS + body_secs)
}

// 2912y: where the native client may go. The S3/WebDAV endpoints are the
// user's own and can be any host (Hetzner, a self-hosted MinIO or Nextcloud on
// the LAN), so a fixed host list would break them. What is refused is what no
// caller needs and what the WebView's same-origin barrier would otherwise
// protect: this machine itself (loopback, `localhost` — the single-instance
// port, local daemons) and link-local addresses (169.254.0.0/16 incl. cloud
// metadata, fe80::/10), plus unspecified/broadcast/multicast. Only http(s).
// Every redirect hop is checked the same way. A DNS name that RESOLVES to such
// an address is caught by `GuardedResolver` below (2941ca).
fn native_http_ip_refused(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return native_http_ip_refused(std::net::IpAddr::V4(v4));
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

fn check_native_http_target(url: &reqwest::Url) -> Result<(), String> {
    match url.scheme() {
        "https" | "http" => {}
        other => return Err(format!("target_not_allowed: scheme {other}")),
    }
    let host = url
        .host_str()
        .ok_or_else(|| "target_not_allowed: no host".to_string())?
        .to_ascii_lowercase();
    let bare = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.');
    if bare == "localhost" || bare.ends_with(".localhost") {
        return Err(format!("target_not_allowed: {bare}"));
    }
    if let Ok(ip) = bare.parse::<std::net::IpAddr>() {
        if native_http_ip_refused(ip) {
            return Err(format!("target_not_allowed: {bare}"));
        }
    }
    Ok(())
}

// 2941ca: the names, after resolving. The check above sees only what stands in
// the URL; `nas.example.org` pointing at 127.0.0.1 passed it. This resolver is
// the one reqwest uses for EVERY connection of the native client — the first
// request and each redirect hop — so the address it connects to is the address
// that was checked (no second lookup in between that could answer differently).
// One refused address in the answer refuses the name: a name that resolves to a
// public AND a local address is the rebinding trick, not a real storage host.
fn resolved_addrs_refused(addrs: &[std::net::SocketAddr]) -> bool {
    addrs.iter().any(|a| native_http_ip_refused(a.ip()))
}

type ResolveError = Box<dyn std::error::Error + Send + Sync>;

async fn guarded_lookup(host: String) -> Result<reqwest::dns::Addrs, ResolveError> {
    let lookup_host = host.clone();
    let looked_up = tauri::async_runtime::spawn_blocking(move || {
        use std::net::ToSocketAddrs;
        (lookup_host.as_str(), 0u16)
            .to_socket_addrs()
            .map(|it| it.collect::<Vec<std::net::SocketAddr>>())
    })
    .await;
    let addrs: Vec<std::net::SocketAddr> = match looked_up {
        Ok(Ok(list)) => list,
        Ok(Err(err)) => return Err(ResolveError::from(err)),
        Err(err) => return Err(ResolveError::from(format!("dns_lookup: {err}"))),
    };
    if addrs.is_empty() {
        return Err(ResolveError::from(format!("dns_lookup: no address for {host}")));
    }
    if resolved_addrs_refused(&addrs) {
        return Err(ResolveError::from(format!(
            "target_not_allowed: {host} resolves to a local address"
        )));
    }
    let iter: reqwest::dns::Addrs = Box::new(addrs.into_iter());
    Ok(iter)
}

struct GuardedResolver;

impl reqwest::dns::Resolve for GuardedResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(guarded_lookup(name.as_str().to_string()))
    }
}

/// 2941ca: largest response the native door hands to the web side. Large files
/// travel in chunks of at most 64 MiB (`cloud-backup-chunks.ts`); a whole older
/// file still fits. Without a cap an endpoint could stream until memory ran out
/// — and the body is held twice (bytes, then base64 for the IPC).
const HTTP_RESPONSE_MAX_BYTES: u64 = 256 * 1024 * 1024;

fn response_too_large(so_far: u64, next: u64) -> bool {
    so_far.saturating_add(next) > HTTP_RESPONSE_MAX_BYTES
}

#[tauri::command]
async fn native_http_request(request: NativeHttpRequest) -> Result<NativeHttpResponse, String> {
    let url = check_http_url(&request.url)?;
    let method = reqwest::Method::from_str(&request.method)
        .map_err(|err| format!("bad_method: {err}"))?;
    check_native_http_target(&url)?;

    let mut header_map = reqwest::header::HeaderMap::new();
    for (name, value) in &request.headers {
        let header_name = reqwest::header::HeaderName::from_str(name)
            .map_err(|err| format!("bad_header_name: {err}"))?;
        let header_value = reqwest::header::HeaderValue::from_str(value)
            .map_err(|err| format!("bad_header_value: {err}"))?;
        header_map.insert(header_name, header_value);
    }

    let body: Vec<u8> = match request.body_b64 {
        Some(ref data) if !data.is_empty() => b64::decode(data)
            .map_err(|err| format!("bad_body_base64: {err}"))?,
        _ => Vec::new(),
    };

    let client = reqwest::Client::builder()
        .dns_resolver(std::sync::Arc::new(GuardedResolver))
        .connect_timeout(std::time::Duration::from_secs(HTTP_CONNECT_TIMEOUT_SECS))
        .read_timeout(std::time::Duration::from_secs(HTTP_READ_TIMEOUT_SECS))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("too_many_redirects");
            }
            let verdict = check_native_http_target(attempt.url());
            match verdict {
                Ok(()) => attempt.follow(),
                Err(reason) => attempt.error(reason),
            }
        }))
        .build()
        .map_err(|err| format!("client_build: {err}"))?;

    let mut builder = client.request(method, url).headers(header_map);
    if !body.is_empty() {
        builder = builder.timeout(total_timeout_for(body.len())).body(body);
    }

    // Ein Transport-Fehler (Anbieter nie erreicht) wird als Err zurückgegeben —
    // die Web-Seite meldet das wie einen Netz-/CORS-Fehler. HTTP-Status-Fehler
    // (4xx/5xx) kommen MIT Antwort normal zurück (status im Ergebnis).
    let mut response = builder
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
    // 2941ca: read in pieces and stop at the cap — a stated length that is
    // already too large ends it before the first byte.
    if let Some(len) = response.content_length() {
        if response_too_large(0, len) {
            return Err(format!("response_too_large: {len} bytes"));
        }
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(piece) = response
        .chunk()
        .await
        .map_err(|err| format!("read_body: {err}"))?
    {
        if response_too_large(bytes.len() as u64, piece.len() as u64) {
            return Err("response_too_large".to_string());
        }
        bytes.extend_from_slice(&piece);
    }
    let body_b64 = b64::encode(&bytes);

    Ok(NativeHttpResponse {
        status,
        headers,
        body_b64,
    })
}

// ── Aufgabe 799: app-private Datei-Ablage (nativer Speicher) ─────────────────
//
// Fundament für den Speicher-Umbau: eine Ablage im APP-PRIVATEN Datenordner
// (Android: getDataDir — überlebt Cache-Räumungen, weg nur mit Deinstallation;
// Desktop: app_local_data_dir), in die der Web-Teil schreiben kann — kein
// Browser-Kontingent, kein Räumen durch das System. Anders als die Wolke-Bridge
// oben hängt sie NICHT am nutzer-gewählten Wurzelordner: hier liegen App-Daten
// (Spiegel des Browser-Speichers), keine Wolke-Dateien.
//
// Bytes laufen base64 über die IPC-Grenze (kompakter als JSON-Zahlen-Arrays).
// Große Werte stückelt die TS-Seite (src/app/lib/native/app-storage.ts) und
// schreibt ATOMAR: Chunks nach `<key>.part` (append), am Ende
// app_storage_rename aufs Ziel — ein Absturz mittendrin lässt den alten Stand
// unversehrt. Die Kern-Helfer nehmen &Path und sind unten unit-getestet; die
// Commands bleiben dünne Hüllen.

const APP_STORE_DIR: &str = "app-store";
/// Obergrenze je IPC-Lese-Stück — schützt vor absurden Allokationen.
const APP_STORE_MAX_READ: u32 = 4 * 1024 * 1024;

fn app_store_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_root(app)?.join(APP_STORE_DIR))
}

// ── 3653d: the test app (card 0.130; contract 0.91 `get_world`) ───────────────

/// The test app's page asks whether it runs in the test app: always `test`.
/// The store app has no such command (the page then counts it as no test app).
#[cfg(test_app)]
#[tauri::command]
fn get_world() -> &'static str {
    test_app::log_once_asked();
    "test"
}

/// 3653aa: the test app's figures for the page's minute row (test_app.rs).
#[cfg(test_app)]
#[tauri::command]
fn device_metrics() -> serde_json::Map<String, serde_json::Value> {
    test_app::device_metrics()
}

/// 3653d: what the switch „Testumgebung" (3461y, gone) left in a store
/// install — the test world's app store folder (it may hold the own-data copy)
/// and the world word. Once per start; a no-op once they are gone. Dev's web
/// storage in the system web view goes too: on Windows and Linux here
/// (test_world_storage.rs, 3771), on Android through the plugin.
#[cfg(not(test_app))]
fn forget_test_world(app: &tauri::AppHandle) {
    if let Ok(root) = app_data_root(app) {
        let _ = fs::remove_dir_all(root.join(format!("{APP_STORE_DIR}-test")));
        let _ = fs::remove_file(root.join("shell-world"));
    }
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    test_world_storage::forget(app);
    #[cfg(mobile)]
    {
        use tauri_plugin_aregolandnative::AregolandNativeExt;
        let _ = app.aregolandnative().forget_test_world();
    }
}

fn resolve_app_store_key(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {
    let rel = validate_storage_key(key)?;
    Ok(app_store_root(app)?.join(rel))
}

fn store_write(target: &Path, bytes: &[u8], append: bool) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("mkdir: {err}"))?;
    }
    let mut opts = fs::OpenOptions::new();
    if append {
        opts.append(true).create(true);
    } else {
        opts.write(true).create(true).truncate(true);
    }
    let mut file = opts.open(target).map_err(|err| format!("open: {err}"))?;
    file.write_all(bytes).map_err(|err| format!("write: {err}"))?;
    Ok(())
}

fn store_read(target: &Path, offset: u64, max_len: u32) -> Result<Option<Vec<u8>>, String> {
    use std::io::{Read, Seek, SeekFrom};
    if max_len > APP_STORE_MAX_READ {
        return Err("max_len_too_large".to_string());
    }
    let mut file = match fs::File::open(target) {
        Ok(f) => f,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("open: {err}")),
    };
    file.seek(SeekFrom::Start(offset))
        .map_err(|err| format!("seek: {err}"))?;
    let mut buf = vec![0u8; max_len as usize];
    let mut filled = 0usize;
    while filled < buf.len() {
        let n = file
            .read(&mut buf[filled..])
            .map_err(|err| format!("read: {err}"))?;
        if n == 0 {
            break;
        }
        filled += n;
    }
    buf.truncate(filled);
    Ok(Some(buf))
}

fn store_rename(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("mkdir: {err}"))?;
    }
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        // Windows: rename ersetzt kein bestehendes Ziel — Ziel räumen und einmal
        // nachfassen (winziges nicht-atomares Fenster, nur dort; Android/Linux
        // ersetzen atomar).
        // 2912y: only while the SOURCE is still there. A missing source (a
        // retried rename whose first try already landed, an aborted `.part`)
        // must never cost the complete target — that answer goes back as is.
        Err(_) if from.exists() && to.exists() => {
            fs::remove_file(to).map_err(|err| format!("replace_remove: {err}"))?;
            fs::rename(from, to).map_err(|err| format!("rename: {err}"))
        }
        Err(err) => Err(format!("rename: {err}")),
    }
}

/// Alle Datei-Schlüssel unter `dir` einsammeln, relativ zu `base`, mit `/`
/// getrennt (auch auf Windows — die Schlüssel-Sprache ist plattformneutral).
fn store_collect_keys(base: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(format!("read_dir: {err}")),
    };
    for entry in entries {
        let entry = entry.map_err(|err| format!("read_dir_entry: {err}"))?;
        let path = entry.path();
        if path.is_dir() {
            store_collect_keys(base, &path, out)?;
        } else if let Ok(rel) = path.strip_prefix(base) {
            let key = rel
                .components()
                .filter_map(|c| match c {
                    Component::Normal(seg) => Some(seg.to_string_lossy().into_owned()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/");
            out.push(key);
        }
    }
    Ok(())
}

// 4518: the store's commands run on Tauri's async runtime, not inside the call.
// On Android wry hands the page's `postMessage` straight to the handler (on the
// WebView's bridge thread, under its IPC lock), and a blocking command runs right
// there — the page waited for every file write: kind's page held 100–215 ms per
// call, an 84-byte call 0.8 s. With `async` the call returns at once and the
// answer comes back through the callback. Order per file stays the page's
// (`app-storage.ts` awaits each call and chains them per key).
#[tauri::command(async)]
fn app_storage_write(
    app: tauri::AppHandle,
    storage_key: String,
    data_b64: String,
    append: bool,
) -> Result<(), String> {
    let bytes = b64::decode(&data_b64)
        .map_err(|err| format!("bad_base64: {err}"))?;
    let target = resolve_app_store_key(&app, &storage_key)?;
    store_write(&target, &bytes, append)
}

#[tauri::command(async)]
fn app_storage_read(
    app: tauri::AppHandle,
    storage_key: String,
    offset: u64,
    max_len: u32,
) -> Result<Option<String>, String> {
    let target = resolve_app_store_key(&app, &storage_key)?;
    Ok(store_read(&target, offset, max_len)?
        .map(|bytes| b64::encode(&bytes)))
}

/// Datei-Größe in Bytes, `None` wenn es den Schlüssel (als Datei) nicht gibt.
#[tauri::command(async)]
fn app_storage_stat(app: tauri::AppHandle, storage_key: String) -> Result<Option<u64>, String> {
    let target = resolve_app_store_key(&app, &storage_key)?;
    match fs::metadata(&target) {
        Ok(m) if m.is_file() => Ok(Some(m.len())),
        Ok(_) => Ok(None),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("stat: {err}")),
    }
}

#[tauri::command(async)]
fn app_storage_delete(app: tauri::AppHandle, storage_key: String) -> Result<(), String> {
    let target = resolve_app_store_key(&app, &storage_key)?;
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("remove: {err}")),
    }
}

#[tauri::command(async)]
fn app_storage_rename(
    app: tauri::AppHandle,
    from_key: String,
    to_key: String,
) -> Result<(), String> {
    let from = resolve_app_store_key(&app, &from_key)?;
    let to = resolve_app_store_key(&app, &to_key)?;
    store_rename(&from, &to)
}

/// Schlüssel unter einem Ordner-Präfix (leer = ganze Ablage), sortiert.
#[tauri::command(async)]
fn app_storage_list(app: tauri::AppHandle, prefix: String) -> Result<Vec<String>, String> {
    let root = app_store_root(&app)?;
    let dir = if prefix.is_empty() {
        root.clone()
    } else {
        root.join(validate_storage_key(&prefix)?)
    };
    let mut out = Vec::new();
    store_collect_keys(&root, &dir, &mut out)?;
    out.sort();
    Ok(out)
}

// ── Aufgabe 799ab: OTA-Kommandos für die Auto-Update-Mechanik ────────────────
//
// Das Frontend (version-sync.ts) stößt über `ota_check_now` den Downloader an,
// sobald `/version` eine andere Bundle-Version meldet. Aktiv wird das gestagte
// Bundle beim NÄCHSTEN Start — die laufende Sitzung bleibt auf ihre Version
// gepinnt und wird nie mitten in der Nutzung getauscht (Support #91).

/// Version, die der nächste Start serviert (Aktive-Version-Zeiger, sonst der
/// Commit des eingebetteten Bundles).
#[tauri::command]
fn ota_staged_version(app: tauri::AppHandle) -> Option<String> {
    ota_downloader::staged_version(&app)
}

/// Downloader-Lauf anstoßen (Manifest → Download → Signatur-Prüfung → Stage)
/// und die danach gestagte Version zurückgeben. Läuft schon eine Prüfung,
/// kommt der aktuelle Stand zurück (kein Doppel-Download).
#[tauri::command]
async fn ota_check_now(app: tauri::AppHandle) -> Option<String> {
    ota_downloader::check_and_stage(&app).await
}

// ── Aufgabe 907f: Hintergrund-Betrieb der PC-App ────────────────────────────
//
// Die Einstellungs-Seite („App-Einstellungen" → „Im Hintergrund laufen") liest
// und setzt hierüber die zwei Schalter. Details siehe `background.rs`.

/// Aktuelle Einstellungen (mit dem PC starten / X schiebt in den Hintergrund).
#[tauri::command]
fn desktop_get_behavior(state: tauri::State<background::BehaviorState>) -> background::Behavior {
    state.0.lock().map(|b| *b).unwrap_or_default()
}

/// Beide Schalter setzen: merken, speichern und den Autostart beim
/// Betriebssystem sofort nachziehen.
#[tauri::command]
fn desktop_set_behavior(
    app: tauri::AppHandle,
    state: tauri::State<background::BehaviorState>,
    start_with_system: bool,
    close_to_tray: bool,
) -> Result<(), String> {
    let value = background::Behavior {
        start_with_system,
        close_to_tray,
    };
    if let Ok(mut guard) = state.0.lock() {
        *guard = value;
    }
    background::save(&app, value)?;
    background::apply_autostart(value.start_with_system)
}

/// Das Fenster nach vorn holen, WENN es im Hintergrund liegt (sonst passiert
/// nichts). Die fällige Erinnerung ruft das auf — eine Meldung, die niemand
/// sieht, weil das Fenster versteckt ist, wäre keine Erinnerung.
#[tauri::command]
fn desktop_present_window(app: tauri::AppHandle) -> bool {
    background::present_window(&app)
}

/// Aufgabe 493: the shell updater. 3424: a seat's check build never takes an
/// update — the live release is a different build with a higher version, and
/// it replaced the AppImage under test in place (run 10840 → v0.0.53 of 25.09).
/// 597dg: nor does the Store package — the Store updates it.
#[cfg(desktop)]
fn shell_updater<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, tauri_plugin_updater::Config> {
    let builder = tauri_plugin_updater::Builder::new();
    if ota_assets::CHECK_BUILD || ota_assets::STORE_BUILD {
        builder.default_version_comparator(|_, _| false).build()
    } else {
        builder.build()
    }
}

// WICHTIG: dieses Attribut muss DIREKT über `run()` stehen (es macht run zum
// 0-Argument-Mobile-Einstiegspunkt; auf Desktop ist es inaktiv — ein Item
// dazwischen bricht NUR den Android-Build, E0593).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 3702: WebKit's calls need more open files than the desktop's 1024 (linux_webrtc.rs).
    #[cfg(target_os = "linux")]
    linux_webrtc::raise_open_files();
    // 907f: Nur EINE Aregoland-App gleichzeitig. Muss VOR dem Fenster laufen —
    // eine zweite Instanz soll gar nichts erst aufblitzen lassen. Erst durch den
    // Hintergrund-Betrieb wird das gebraucht: Die App liegt versteckt bei der
    // Uhr, ein Klick aufs Desktop-Symbol startete sonst eine zweite mit
    // derselben Geräte-Identität.
    #[cfg(test_app)]
    test_app::log(&format!("started, build {}", env!("CONTENT_BASELINE_COMMIT")));
    #[cfg(desktop)]
    let single = match background::claim_single_instance() {
        background::SingleInstance::AlreadyRunning => {
            // 3653bj: in the test app this was the silent end of a start —
            // an older instance still held the port and kept its own page.
            #[cfg(test_app)]
            test_app::log("another instance runs already: it keeps its window, this start ends");
            // Die laufende App holt ihr Fenster selbst nach vorn.
            return;
        }
        background::SingleInstance::First(listener) => {
            // 6070: answer at once, not only after the setup.
            background::answer_single_instance(listener);
            true
        }
        background::SingleInstance::Unclear => false,
    };

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        // 1215p: Bereichs-Server für das Regal. Ohne ihn gäbe es in der Hülle
        // nur den Weg über EINEN fertigen Blob — und der stirbt gemessen
        // zwischen ~1,7 GB und 2 GiB still, während der Browser den Klartext
        // von sich aus in Dateien auslagert (**S16**). Die Hülle beantwortet
        // die Anfragen nicht selbst: sie fragt die Seite, die den Schlüssel
        // hält (siehe `regal_stream.rs`).
        .register_asynchronous_uri_scheme_protocol(
            regal_stream::SCHEME,
            regal_stream::handle,
        )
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
            .plugin(shell_updater())
            .plugin(tauri_plugin_process::init())
            // Fenster-Größe + -Position über App-Neustarts merken (Aufgabe 491).
            // Speichert beim Beenden Größe/Position/Maximiert-Status und stellt
            // sie beim nächsten Start wieder her.
            .plugin(tauri_plugin_window_state::Builder::default().build());
    }

    // OTA-Bundle-Serving (799z): das eingebettete Bundle als Fallback aus dem
    // Context ziehen und durch OtaAssets ersetzen, das zuerst den zur Laufzeit
    // heruntergeladenen OTA-Ordner liest. Zwei-Schritt-Tausch: erst ein
    // Platzhalter rein (gibt das eingebettete Bundle zurück), dann OtaAssets mit
    // dem eingebetteten Bundle als Fallback. Fenster-URL bleibt tauri://localhost
    // → Origin stabil, kein Speicherverlust über OTA-Wechsel.
    let mut context = tauri::generate_context!();
    let embedded_assets = context.set_assets(Box::new(ota_assets::EmptyAssets));
    context.set_assets(Box::new(ota_assets::OtaAssets::new(embedded_assets)));

    // 907f: X schiebt in den Hintergrund, statt zu beenden — solange der Nutzer
    // das so eingestellt hat (Vorgabe: ja). Die versteckte App bleibt am Leben
    // und löst ihre Erinnerungen weiter selbst aus, ohne Netz und ohne Server.
    // Wer über das Symbol-Menü „Beenden" wählt, kommt hier nicht mehr durch
    // (siehe should_hide_on_close) — sonst ließe sich die App nie schließen.
    #[cfg(desktop)]
    {
        builder = builder.on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if background::should_hide_on_close(window.app_handle()) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });
    }

    let builder = builder
        .setup(move |app| {
            // 3653d: the store app clears what the switch once left; the test app
            // lets dev's page call its commands (src/test_app.rs).
            #[cfg(not(test_app))]
            forget_test_world(&app.handle());
            #[cfg(test_app)]
            // 3653bf: logged, not `?` — a refused capability must show in the log, not end the setup.
            test_app::log(&format!("capability: {:?}", app.add_capability(test_app::CAPABILITY).map(|_| "added")));
            let initial = read_persisted_root(&app.handle());
            app.manage(RootFolderState(Mutex::new(initial)));
            // 4237: the folders picked for folder sync (folder_sync.rs).
            app.manage(folder_sync::load(&app.handle()));

            // 907f: Hintergrund-Einstellungen laden und den Autostart-Wunsch bei
            // JEDEM Start durchsetzen — ein Eintrag kann von außen verschwinden
            // (Aufräum-Werkzeug, neuer Pfad nach einem Update); dann stünde der
            // Schalter auf „an" und nichts passierte.
            let behavior = background::load(&app.handle());
            app.manage(background::BehaviorState(Mutex::new(behavior)));
            // 3425: WebRTC on, before the first page is made (linux_webrtc.rs).
            #[cfg(target_os = "linux")]
            linux_webrtc::enable(app);
            // 3483: camera and microphone for the shell's own page (windows_media.rs).
            #[cfg(target_os = "windows")]
            windows_media::enable(app);
            // 5035: the page's notifications under the app's own name (windows_notify.rs).
            #[cfg(target_os = "windows")]
            windows_notify::enable(app);
            // 3653d: the test app shows dev's page instead of the bundle.
            #[cfg(test_app)]
            {
                // 3653ar: `--einrichten <role>` sets the test app up for that role by itself.
                test_app::log(&format!("start page {}", test_app::start_page()));
                match (app.get_webview_window("main"), test_app::start_page().parse()) {
                    (Some(window), Ok(url)) => test_app::log(&format!("navigate: {:?}", window.navigate(url))),
                    (window, url) => test_app::log(&format!("no navigate: window {}, url {:?}", window.is_some(), url.err())),
                }
                // 4848: the window that loads nothing any more is brought back
                // to dev too — after an outage no page starts by itself, so
                // `on_page_load` below never sees the wrong one again.
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_millis(test_app::WATCH_EVERY_MS));
                    let Some(window) = handle.get_webview_window("main") else { continue };
                    let Ok(url) = window.url() else { continue };
                    if test_app::is_test_url(url.scheme(), url.host_str(), url.port()) { continue }
                    test_app::log(&format!("watch: window on {}", test_app::loggable(url.as_str())));
                    if let Some(target) = test_app::page_target(false) {
                        if test_app::take_correction() {
                            if let Ok(target) = target.parse::<tauri::Url>() {
                                test_app::log(&format!("watch correction: {:?}", window.navigate(target)));
                            }
                        }
                    }
                });
            }
            #[cfg(desktop)]
            {
                let _ = background::apply_autostart(behavior.start_with_system);
                // Symbol bei der Uhr — der einzige Weg zurück zu einer App, die
                // im Hintergrund liegt. Schlägt es fehl, läuft die App trotzdem
                // (dann eben ohne Symbol) statt gar nicht zu starten.
                if let Err(err) = background::init_tray(&app.handle()) {
                    eprintln!("[aregoland] Symbol bei der Uhr nicht möglich: {err}");
                }
                // Auf spätere Start-Versuche horchen und dann das Fenster holen —
                // ein Klick aufs Programm-Symbol soll die versteckte App zeigen.
                if single {
                    background::serve_single_instance(app.handle().clone());
                }
            }
            // OTA-Content-Update im Hintergrund prüfen (799aa): signiertes
            // Bundle holen + verifizieren + entpacken. Nicht blockierend; das
            // neue Bundle serviert die Hülle beim nächsten Start (ota_assets
            // pinnt die laufende Sitzung). Not in the test app (3653d): it runs
            // dev's page, never a content bundle of live's.
            #[cfg(not(test_app))]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = ota_downloader::check_and_stage(&handle).await;
                });
            }
            Ok(())
        });

    // 3653d/3461ef: in the test app every page that starts to load and is not
    // dev's goes to dev — on Android the setup's navigation did not always hold.
    #[cfg(test_app)]
    let builder = builder.on_page_load(|webview, payload| {
        // 3653bf: every page load in the log; a wrong page is corrected when it
        // starts and, should that not hold (Linux), again when it has loaded.
        let url = payload.url();
        let is_test = test_app::is_test_url(url.scheme(), url.host_str(), url.port());
        test_app::log(&format!("page {:?} {} (dev: {is_test})", payload.event(), test_app::loggable(url.as_str())));
        if let Some(target) = test_app::page_target(is_test) {
            if test_app::take_correction() {
                if let Ok(target) = target.parse::<tauri::Url>() {
                    test_app::log(&format!("correction: {:?}", webview.navigate(target)));
                }
            }
        }
    });

    #[cfg(test_app)]
    let builder = builder.invoke_handler(app_commands!(get_world, device_metrics));
    #[cfg(not(test_app))]
    let builder = builder.invoke_handler(app_commands!());
    builder
        .run(context)
        .expect("error while running aregoland-desktop");
}

#[cfg(test)]
mod tests {
    use super::validate_storage_key;
    use super::{check_http_url, total_timeout_for};

    #[test]
    fn http_proxy_accepts_only_http_and_https() {
        assert!(check_http_url("https://example.org/a").is_ok());
        assert!(check_http_url("http://192.168.1.5:8080/dav").is_ok());
        assert!(check_http_url("file:///etc/passwd").is_err());
        assert!(check_http_url("ftp://example.org/").is_err());
        assert!(check_http_url("not a url").is_err());
    }

    #[test]
    fn http_total_timeout_grows_with_body() {
        assert_eq!(total_timeout_for(0).as_secs(), 120);
        assert_eq!(total_timeout_for(32 * 1024 * 100).as_secs(), 220);
    }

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

    // resolve_under_root is the one door every file command of the bridge goes
    // through: a valid key lands under the root, everything else stays outside.
    use super::{resolve_under_root, RootFolderState};

    #[test]
    fn resolve_under_root_stays_under_root() {
        let root = std::path::PathBuf::from("/aregoland-root");
        let state = RootFolderState(std::sync::Mutex::new(Some(root.clone())));
        let p = resolve_under_root(&state, "user-cloud/abc/file-xyz").unwrap();
        assert_eq!(p, root.join("user-cloud/abc/file-xyz"));
        assert!(p.starts_with(&root));
        assert!(resolve_under_root(&state, "../outside").is_err());
        assert!(resolve_under_root(&state, "user-cloud/../../outside").is_err());
        assert!(resolve_under_root(&state, "/etc/passwd").is_err());
        assert!(resolve_under_root(&state, "").is_err());
    }

    #[test]
    fn resolve_under_root_without_root_is_refused() {
        let state = RootFolderState(std::sync::Mutex::new(None));
        assert_eq!(
            resolve_under_root(&state, "user-cloud/abc").unwrap_err(),
            "root_folder_not_set"
        );
    }

    // ── app-store-Helfer (799) — gegen ein temporäres Verzeichnis ────────────

    use super::{store_collect_keys, store_read, store_rename, store_write};

    // 2912y: the native HTTP door refuses this machine and link-local, keeps
    // the backend and the user's own storage hosts (public or LAN).
    use super::check_native_http_target;

    fn target(u: &str) -> Result<(), String> {
        check_native_http_target(&reqwest::Url::parse(u).unwrap())
    }

    #[test]
    fn native_http_allows_backend_and_storage_hosts() {
        assert!(target("https://app.aregoland.eu/version").is_ok());
        assert!(target("https://fsn1.your-objectstorage.com/bucket/key").is_ok());
        assert!(target("https://www.googleapis.com/drive/v3/files").is_ok());
        // A NAS on the LAN (WebDAV / MinIO) stays reachable.
        assert!(target("http://192.168.1.20:9000/bucket/key").is_ok());
        assert!(target("https://10.0.0.5/remote.php/dav/files/u/x").is_ok());
    }

    // 2941ca: a NAME that resolves to this machine or link-local is refused;
    // any one refused address refuses the whole answer.
    use super::{resolved_addrs_refused, response_too_large, HTTP_RESPONSE_MAX_BYTES};

    fn addrs(list: &[&str]) -> Vec<std::net::SocketAddr> {
        list.iter().map(|a| a.parse().unwrap()).collect()
    }

    #[test]
    fn native_http_refuses_names_resolving_to_this_machine() {
        assert!(!resolved_addrs_refused(&addrs(&["203.0.113.7:0", "192.168.1.20:0"])));
        assert!(resolved_addrs_refused(&addrs(&["127.0.0.1:0"])));
        assert!(resolved_addrs_refused(&addrs(&["203.0.113.7:0", "127.0.0.1:0"])));
        assert!(resolved_addrs_refused(&addrs(&["169.254.169.254:0"])));
        assert!(resolved_addrs_refused(&addrs(&["[::1]:0"])));
        assert!(resolved_addrs_refused(&addrs(&["[::ffff:127.0.0.1]:0"])));
    }

    #[test]
    fn native_http_response_cap() {
        assert!(!response_too_large(0, 64 * 1024 * 1024));
        assert!(!response_too_large(0, HTTP_RESPONSE_MAX_BYTES));
        assert!(response_too_large(0, HTTP_RESPONSE_MAX_BYTES + 1));
        assert!(response_too_large(HTTP_RESPONSE_MAX_BYTES, 1));
        assert!(response_too_large(u64::MAX, 1));
    }

    #[test]
    fn native_http_refuses_this_machine_and_link_local() {
        assert!(target("http://127.0.0.1:8080/").is_err());
        assert!(target("http://127.1/").is_err());
        assert!(target("http://2130706433/").is_err());
        assert!(target("http://localhost:3000/").is_err());
        assert!(target("http://LOCALHOST./").is_err());
        assert!(target("http://foo.localhost/").is_err());
        assert!(target("http://[::1]/").is_err());
        assert!(target("http://[::ffff:127.0.0.1]/").is_err());
        assert!(target("http://169.254.169.254/latest/meta-data").is_err());
        assert!(target("http://[fe80::1]/").is_err());
        assert!(target("http://0.0.0.0/").is_err());
        assert!(target("file:///etc/passwd").is_err());
        assert!(target("ftp://example.org/").is_err());
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aregoland-store-test-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_read_roundtrip_with_offsets() {
        let dir = temp_dir("roundtrip");
        let f = dir.join("kv/snapshot.json");
        store_write(&f, b"hallo ", false).unwrap();
        store_write(&f, b"welt", true).unwrap(); // append
        assert_eq!(store_read(&f, 0, 1024).unwrap().unwrap(), b"hallo welt");
        assert_eq!(store_read(&f, 6, 1024).unwrap().unwrap(), b"welt");
        assert_eq!(store_read(&f, 6, 2).unwrap().unwrap(), b"we");
        // Offset hinter Dateiende → leeres Stück, kein Fehler.
        assert_eq!(store_read(&f, 99, 8).unwrap().unwrap(), b"");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_missing_is_none_and_truncate_resets() {
        let dir = temp_dir("missing");
        let f = dir.join("fehlt.bin");
        assert!(store_read(&f, 0, 16).unwrap().is_none());
        store_write(&f, b"lang-lang-lang", false).unwrap();
        store_write(&f, b"kurz", false).unwrap(); // truncate ersetzt komplett
        assert_eq!(store_read(&f, 0, 1024).unwrap().unwrap(), b"kurz");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rename_replaces_existing_target() {
        let dir = temp_dir("rename");
        let part = dir.join("kv/a.part");
        let fin = dir.join("kv/a");
        store_write(&fin, b"alt", false).unwrap();
        store_write(&part, b"neu", false).unwrap();
        store_rename(&part, &fin).unwrap();
        assert_eq!(store_read(&fin, 0, 16).unwrap().unwrap(), b"neu");
        assert!(store_read(&part, 0, 16).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rename_with_missing_source_keeps_target() {
        // 2912y: the source is gone (the first rename already landed) — the
        // complete target must survive and the call must fail.
        let dir = temp_dir("rename-missing");
        let part = dir.join("kv/a.part");
        let fin = dir.join("kv/a");
        store_write(&fin, b"komplett", false).unwrap();
        assert!(store_rename(&part, &fin).is_err());
        assert_eq!(store_read(&fin, 0, 16).unwrap().unwrap(), b"komplett");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn collect_keys_recursive_with_slashes() {
        let dir = temp_dir("collect");
        store_write(&dir.join("kv/a.bin"), b"1", false).unwrap();
        store_write(&dir.join("kv/tief/b.bin"), b"2", false).unwrap();
        store_write(&dir.join("wurzel.txt"), b"3", false).unwrap();
        let mut keys = Vec::new();
        store_collect_keys(&dir, &dir, &mut keys).unwrap();
        keys.sort();
        assert_eq!(keys, vec!["kv/a.bin", "kv/tief/b.bin", "wurzel.txt"]);
        // Fehlender Unterordner → leer, kein Fehler.
        let mut none = Vec::new();
        store_collect_keys(&dir, &dir.join("gibtsnicht"), &mut none).unwrap();
        assert!(none.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
