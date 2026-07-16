// Aregoland Desktop — OTA-Downloader + Signatur-Prüfung (Aufgabe 799aa, Weg A).
//
// SICHERHEITSKERN des eingebetteten Modells: die Hülle aktualisiert ihre
// Oberfläche ONLINE ohne Store-Update, aber NUR mit einem gültig SIGNIERTEN
// Bundle. Ein gekaperter Web-Server kann der Hülle so KEIN fremdes UI
// unterschieben — er müsste das Bundle mit UNSEREM privaten minisign-Schlüssel
// signieren, den nur der Release-Build kennt (secrets/tauri-signing.env,
// server-seitig).
//
// Ablauf (beim Start, im Hintergrund, nicht blockierend):
//   1. Manifest holen (GET /version über den nativen HTTP-Weg, CORS-frei).
//   2. Ist die Content-Version (buildCommit) anders als die aktive?
//   3. Bundle-Archiv holen (UNKOMPRIMIERTES ustar-tar, /bundles/shell-<commit>.tar).
//   4. minisign-Signatur des Archivs gegen den im Build verdrahteten Pubkey
//      prüfen — NUR bei gültiger Signatur weiter (sonst wird nichts angefasst).
//   5. Atomar in <app-data>/ota-bundle/<commit>/ entpacken, den Aktive-Version-
//      Zeiger (ota_assets) atomar umsetzen, andere Ordner aufräumen.
// Aktiv wird das neue Bundle beim NÄCHSTEN Start/Reload — ota_assets pinnt die
// laufende Sitzung auf die beim Start aktive Version (kein Mitten-drin-Tausch).
//
// Warum Eigenbau-tar statt eines Archiv-Crates: die eiserne Regel „Wir bauen
// selbst" verbietet Wahl-Fremd-Abhängigkeiten. tar ist ein STANDARD-FORMAT,
// dessen Leser trivial selbst zu bauen ist (512-Byte-Header) — also Eigenbau,
// kein `tar`/`flate2`-Crate. Wir liefern das Bundle UNKOMPRIMIERT aus (kein
// gzip/DEFLATE nötig; die Größe ist für einen Hintergrund-Download je Release
// vertretbar, Transport-Kompression kann nginx später beisteuern). Einzige
// Fremd-Abhängigkeit hier: `minisign-verify` — geprüfte Krypto, die man NICHT
// selbst bauen soll (eiserne Regel, Signal/Verschlüsselung-Ausnahme); es ist
// exakt der Mechanismus des freigegebenen tauri-plugin-updater.
//
// Vertrauensmodell: Das Manifest selbst ist NICHT signiert — nur das Bundle.
// Ein manipuliertes Manifest kann keine gültige Signatur fälschen, also nie
// fremdes UI aktivieren; es könnte höchstens ein ANDERES von-uns-signiertes
// Bundle benennen (Rollback) oder die Prüfung ins Leere laufen lassen (DoS /
// kein Update). Die Inhalts-Echtheit garantiert allein die Bundle-Signatur.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use base64::Engine;
use tauri::Manager;

use crate::ota_assets::{sanitize_key, valid_version_segment, ACTIVE_PTR, OTA_DIR};

/// Fester Ursprung, von dem die Hülle ihr Content-Bundle bezieht (kein Laden
/// von fremden Hosts). Gleicher Host, von dem das eingebettete Bundle stammt.
const CONTENT_HOST: &str = "https://app.aregoland.eu";
/// Manifest-Pfad (liefert u.a. buildCommit + shellBundleUrl + shellBundleSignature).
const MANIFEST_PATH: &str = "/version";

/// minisign-Public-Key (base64 der 2-Zeilen-Schlüsseldatei), im Build
/// verdrahtet. IDENTISCH zu tauri.conf.json plugins.updater.pubkey — dasselbe
/// Release-Schlüsselpaar signiert Hülle UND Content-Bundle (Aufgabe 799aa).
/// Der private Gegenpart liegt nur server-seitig (secrets/tauri-signing.env).
const CONTENT_PUBKEY_B64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDRGM0ZBOEU3QTYyMDg5MjQKUldRa2lTQ201NmcvVDNWLzZFOTZwRFdKS0NaZUNjb0JFMDhrUi9RRVErcjg2SjUxTEZwY0ZaNHAK";

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    build_commit: Option<String>,
    shell_bundle_url: Option<String>,
    shell_bundle_signature: Option<String>,
}

/// Läuft gerade eine Prüfung? Verhindert parallele Downloads, wenn der
/// Start-Lauf und ein `ota_check_now`-Aufruf (799ab) zusammenfallen.
static CHECK_RUNNING: AtomicBool = AtomicBool::new(false);

/// Commit, dessen Bundle die Signatur-Prüfung NICHT bestanden hat — wird nicht
/// erneut heruntergeladen (sonst zöge ein kompromittierter/kaputter Stand bei
/// jedem Anstoß erneut Megabytes). Ein neuer Deploy ändert den Commit →
/// frischer Versuch.
static VERIFY_FAILED: Mutex<Option<String>> = Mutex::new(None);

/// Einstieg (Start-Lauf UND `ota_check_now`-Command, 799ab): prüft auf ein
/// neues signiertes Content-Bundle, aktiviert es bei Erfolg und gibt die danach
/// gestagte Version zurück. Best-effort — Fehler werden geloggt und verschluckt
/// (nie Panik, nie Blockade des Starts); läuft schon eine Prüfung, wird nicht
/// doppelt geladen, sondern der aktuelle Stand gemeldet.
pub async fn check_and_stage(app: &tauri::AppHandle) -> Option<String> {
    if CHECK_RUNNING.swap(true, Ordering::SeqCst) {
        return staged_version(app);
    }
    if let Err(err) = try_update(app).await {
        eprintln!("[ota] update check skipped: {err}");
    }
    CHECK_RUNNING.store(false, Ordering::SeqCst);
    staged_version(app)
}

/// Die Version, die der NÄCHSTE Start serviert: der Aktive-Version-Zeiger,
/// sonst der Commit des eingebetteten Bundles. Fürs Frontend (799ab,
/// version-sync.ts): weicht sie vom laufenden `__BUILD_COMMIT__` ab, wechselt
/// ein Swap-Neustart wirklich das Bundle — sonst wäre er wirkungslos.
pub fn staged_version(app: &tauri::AppHandle) -> Option<String> {
    let base = app.path().app_local_data_dir().ok()?.join(OTA_DIR);
    let v = active_version(&base);
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}

async fn try_update(app: &tauri::AppHandle) -> Result<(), String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("app_local_data_dir: {e}"))?
        .join(OTA_DIR);

    let current = active_version(&base);

    let manifest = fetch_manifest().await?;
    let commit = manifest.build_commit.unwrap_or_default();
    let url = manifest.shell_bundle_url.unwrap_or_default();
    let sig_b64 = manifest.shell_bundle_signature.unwrap_or_default();
    if commit.is_empty() || url.is_empty() || sig_b64.is_empty() {
        // Server liefert (noch) kein signiertes Shell-Bundle → bei Embedded bleiben.
        return Ok(());
    }
    if commit == current {
        return Ok(()); // schon aktuell
    }
    if !is_safe_version(&commit) {
        return Err(format!("unsafe version id: {commit:?}"));
    }
    // Ein Bundle, dessen Signatur schon durchgefallen ist, nicht bei jedem
    // Anstoß erneut laden — erst ein neuer Deploy (anderer Commit) bekommt
    // wieder einen Versuch.
    if let Ok(failed) = VERIFY_FAILED.lock() {
        if failed.as_deref() == Some(commit.as_str()) {
            return Ok(());
        }
    }

    let bundle = fetch_bundle(&url).await?;
    if let Err(e) = verify_bundle(&bundle, &sig_b64, CONTENT_PUBKEY_B64) {
        if let Ok(mut failed) = VERIFY_FAILED.lock() {
            *failed = Some(commit.clone());
        }
        return Err(format!("signature check FAILED — bundle rejected: {e}"));
    }
    if let Ok(mut failed) = VERIFY_FAILED.lock() {
        *failed = None;
    }

    activate(&base, &commit, &bundle)?;
    prune(&base, &commit, &current);
    eprintln!("[ota] activated content bundle {commit} (serves on next launch)");
    Ok(())
}

/// Aktive Content-Version: der Zeiger, sonst die im Build verdrahtete Basis
/// (Commit des eingebetteten Bundles). Leer → jede Server-Version gilt als neu.
fn active_version(base: &Path) -> String {
    if let Ok(v) = std::fs::read_to_string(base.join(ACTIVE_PTR)) {
        let v = v.trim();
        if !v.is_empty() {
            return v.to_string();
        }
    }
    env!("CONTENT_BASELINE_COMMIT").to_string()
}

/// Defensive Namensprüfung für die aus dem (unsignierten) Manifest kommende
/// Versions-Kennung: nur harmlose Zeichen, EIN Pfad-Segment. Sicherheit hängt
/// NICHT hieran (das Bundle muss ohnehin signatur-geprüft sein) — aber so wird
/// die Kennung nie zu etwas anderem als einem Ordnernamen.
fn is_safe_version(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 64
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && valid_version_segment(v)
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .build()
        .map_err(|e| format!("client_build: {e}"))
}

async fn fetch_manifest() -> Result<Manifest, String> {
    let url = format!("{CONTENT_HOST}{MANIFEST_PATH}");
    let resp = http_client()?
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("manifest request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("manifest status {}", resp.status().as_u16()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("manifest body: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("manifest parse: {e}"))
}

async fn fetch_bundle(url: &str) -> Result<Vec<u8>, String> {
    let full = if url.starts_with("http://") || url.starts_with("https://") {
        url.to_string()
    } else if let Some(rest) = url.strip_prefix('/') {
        format!("{CONTENT_HOST}/{rest}")
    } else {
        return Err(format!("bad bundle url: {url:?}"));
    };
    // Nur vom festen Content-Host laden — kein Umlenken auf fremde Hosts.
    if !full.starts_with(&format!("{CONTENT_HOST}/")) {
        return Err(format!("bundle host not allowed: {full:?}"));
    }
    // Accept-Encoding: identity — keine Transport-Kompression, damit die
    // empfangenen Bytes exakt die signierten Bytes sind.
    let resp = http_client()?
        .get(&full)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|e| format!("bundle request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("bundle status {}", resp.status().as_u16()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("bundle body: {e}"))?;
    Ok(bytes.to_vec())
}

/// base64 (STANDARD) → UTF-8-Text. Die minisign-Datei (Pubkey wie Signatur)
/// wird als base64-der-ganzen-2-Zeilen-Datei transportiert (Muster
/// tauri-plugin-updater); erst das Dekodieren ergibt den `PublicKey::decode`-
/// bzw. `Signature::decode`-tauglichen Text.
fn base64_to_string(b64: &str) -> Result<String, String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("base64: {e}"))?;
    String::from_utf8(raw).map_err(|e| format!("utf8: {e}"))
}

/// Prüft die minisign-Signatur des Archivs gegen den Public-Key. `sig_b64` und
/// `pubkey_b64` sind je base64 der 2-Zeilen-minisign-Datei. Ok(()) NUR bei
/// gültiger Signatur — der einzige Tor-Wächter des OTA-Wegs.
fn verify_bundle(bytes: &[u8], sig_b64: &str, pubkey_b64: &str) -> Result<(), String> {
    let pubkey_text = base64_to_string(pubkey_b64)?;
    let public_key = minisign_verify::PublicKey::decode(&pubkey_text)
        .map_err(|e| format!("pubkey decode: {e}"))?;
    let sig_text = base64_to_string(sig_b64)?;
    let signature = minisign_verify::Signature::decode(&sig_text)
        .map_err(|e| format!("sig decode: {e}"))?;
    // allow_legacy = true wie tauri-plugin-updater (prehashed/legacy wird aus
    // der Signatur selbst erkannt, nicht hier gewählt).
    public_key
        .verify(bytes, &signature, true)
        .map_err(|e| format!("verify: {e}"))
}

/// Entpackt das verifizierte Bundle in einen temporären Ordner, benennt ihn
/// atomar auf `<commit>` um und setzt den Aktive-Version-Zeiger atomar.
fn activate(base: &Path, commit: &str, bundle: &[u8]) -> Result<(), String> {
    std::fs::create_dir_all(base).map_err(|e| format!("mkdir base: {e}"))?;
    let tmp = base.join(format!(".tmp-{commit}"));
    let _ = std::fs::remove_dir_all(&tmp); // Reste eines abgebrochenen Laufs
    std::fs::create_dir_all(&tmp).map_err(|e| format!("mkdir tmp: {e}"))?;

    if let Err(e) = extract_tar(bundle, &tmp) {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(format!("extract: {e}"));
    }
    // index.html muss existieren — sonst ist das Bundle unbrauchbar.
    if !tmp.join("index.html").is_file() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("bundle has no index.html".to_string());
    }

    // `commit != current` ist geprüft, also ist final_dir nie der Ordner, aus
    // dem die laufende (gepinnte) Sitzung liest. Ein gleichnamiger Rest wird
    // ersetzt.
    let final_dir = base.join(commit);
    let _ = std::fs::remove_dir_all(&final_dir);
    std::fs::rename(&tmp, &final_dir).map_err(|e| format!("rename version dir: {e}"))?;

    // Zeiger ATOMAR umsetzen: erst temporär schreiben, dann umbenennen. Ein
    // Absturz zwischen Entpacken und Umsetzen lässt den ALTEN Zeiger stehen.
    let ptr_tmp = base.join(format!(".{ACTIVE_PTR}.tmp"));
    std::fs::write(&ptr_tmp, commit.as_bytes()).map_err(|e| format!("write ptr tmp: {e}"))?;
    let ptr = base.join(ACTIVE_PTR);
    match std::fs::rename(&ptr_tmp, &ptr) {
        Ok(()) => Ok(()),
        // Windows ersetzt beim rename kein bestehendes Ziel — einmal räumen.
        Err(_) if ptr.exists() => {
            std::fs::remove_file(&ptr).map_err(|e| format!("replace ptr: {e}"))?;
            std::fs::rename(&ptr_tmp, &ptr).map_err(|e| format!("rename ptr: {e}"))
        }
        Err(e) => Err(format!("rename ptr: {e}")),
    }
}

/// Räumt Versions-Ordner auf: behält nur die neue (`keep_new`, ab nächstem
/// Start aktiv) und die bisher aktive (`keep_old`, aus der die laufende Sitzung
/// noch liest). Alles andere — Reste, `.tmp-*`, ältere Versionen — fällt weg.
fn prune(base: &Path, keep_new: &str, keep_old: &str) {
    let entries = match std::fs::read_dir(base) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue; // Zeiger-Datei u.a. behalten
        }
        let name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        if name == keep_new || name == keep_old {
            continue;
        }
        let _ = std::fs::remove_dir_all(&path);
    }
}

// ── Eigenbau ustar-tar-Leser (kein Fremd-Crate) ──────────────────────────────

/// Entpackt ein UNKOMPRIMIERTES ustar-tar nach `dest`. Nur reguläre Dateien +
/// Verzeichnisse; Links/Geräte/GNU-Long-Header werden abgelehnt. Jeder
/// Eintragspfad wird über dieselbe `sanitize_key`-Regel gehärtet wie das
/// Serving (kein `..`, kein absoluter Pfad) — Symmetrie: was unter Schlüssel K
/// geschrieben wird, ist unter K lesbar.
fn extract_tar(bytes: &[u8], dest: &Path) -> Result<(), String> {
    const BLOCK: usize = 512;
    let mut pos = 0usize;
    let mut wrote_any = false;
    while pos + BLOCK <= bytes.len() {
        let header = &bytes[pos..pos + BLOCK];
        if header.iter().all(|&b| b == 0) {
            break; // Null-Block = Ende.
        }
        // ustar-Magie (offset 257..262) — schützt vor Fehl-Interpretation.
        if &header[257..262] != b"ustar" {
            return Err("not a ustar archive".to_string());
        }
        let name = read_cstr(&header[0..100])?;
        let prefix = read_cstr(&header[345..500])?;
        let typeflag = header[156];
        let size = parse_octal(&header[124..136])?;
        pos += BLOCK;
        let data_end = pos
            .checked_add(size)
            .ok_or_else(|| "size overflow".to_string())?;
        if data_end > bytes.len() {
            return Err("truncated archive".to_string());
        }
        let full_name = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        match typeflag {
            b'0' | 0 => {
                // reguläre Datei
                let rel = sanitize_key(&full_name)
                    .ok_or_else(|| format!("unsafe entry path: {full_name:?}"))?;
                let target = dest.join(&rel);
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|e| format!("mkdir {parent:?}: {e}"))?;
                }
                std::fs::write(&target, &bytes[pos..data_end])
                    .map_err(|e| format!("write {target:?}: {e}"))?;
                wrote_any = true;
            }
            b'5' => { /* Verzeichnis — Eltern entstehen beim Datei-Schreiben */ }
            b'x' | b'g' => { /* pax-Extended-Header — Daten überspringen */ }
            other => {
                return Err(format!(
                    "unsupported tar entry type {other:#04x} for {full_name:?}"
                ));
            }
        }
        // Daten sind auf ein Vielfaches von 512 aufgefüllt.
        pos = data_end + ((BLOCK - (size % BLOCK)) % BLOCK);
    }
    if !wrote_any {
        return Err("empty archive".to_string());
    }
    Ok(())
}

fn read_cstr(field: &[u8]) -> Result<String, String> {
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    std::str::from_utf8(&field[..end])
        .map(|s| s.to_string())
        .map_err(|_| "non-utf8 tar field".to_string())
}

fn parse_octal(field: &[u8]) -> Result<usize, String> {
    let s = std::str::from_utf8(field).map_err(|_| "non-utf8 octal".to_string())?;
    let s = s.trim_matches(|c: char| c == ' ' || c == '\0');
    if s.is_empty() {
        return Ok(0);
    }
    usize::from_str_radix(s, 8).map_err(|e| format!("bad octal size: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Wegwerf-minisign-Schlüsselpaar (KEIN Produktiv-Schlüssel), auf dem
    // Build-Server mit `cargo tauri signer` erzeugt; signiert TEST_PAYLOAD.
    // base64 der 2-Zeilen-minisign-Dateien (Pubkey / Signatur).
    const TEST_PUBKEY_B64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQyNTdCRTI3NTY4Mzk5RDYKUldUV21ZTldKNzVYUWl5ZzA2TTJaa2JOUGZFTVZKUmFDSndKREVQT3phU3RObkJReHRaOHJtSmQK";
    const TEST_SIG_B64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUV21ZTldKNzVYUXIvQ1hLQ1FReXh4ZG9aWEF0Y2NWUlJDMU4rb1FIYTlXV2VCOUNOQUFoNjN2a1g3MUhRWlFETUdzUlVpT0llQnpId2lQYkNXc29VRjBQdU4wY0lrRVFRPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzg0MjIzMjUzCWZpbGU6b3RhcGF5bG9hZC5iaW4KOThFTGhyakxITS8zMnFxdkl1SXBQWHdnS005bGN6elVjMDJjZ0V2cFVtbmRUekRuajROS1RRRGU0b25CamszSS9GM1pFV0RISnkycnREK21xTS9TQ3c9PQo=";
    const TEST_PAYLOAD: &[u8] = b"aregoland-ota-test-bundle\n";

    #[test]
    fn verify_accepts_valid_signature() {
        assert!(verify_bundle(TEST_PAYLOAD, TEST_SIG_B64, TEST_PUBKEY_B64).is_ok());
    }

    #[test]
    fn verify_rejects_tampered_payload() {
        let mut bad = TEST_PAYLOAD.to_vec();
        bad[0] ^= 0x01;
        assert!(verify_bundle(&bad, TEST_SIG_B64, TEST_PUBKEY_B64).is_err());
    }

    #[test]
    fn verify_rejects_wrong_key() {
        // Produktions-Pubkey passt NICHT zur Test-Signatur.
        assert!(verify_bundle(TEST_PAYLOAD, TEST_SIG_B64, CONTENT_PUBKEY_B64).is_err());
    }

    #[test]
    fn verify_rejects_malformed_signature() {
        assert!(verify_bundle(TEST_PAYLOAD, "nicht-base64!!", TEST_PUBKEY_B64).is_err());
    }

    fn ustar_header(name: &str, size: usize, typeflag: u8) -> [u8; 512] {
        let mut h = [0u8; 512];
        let nb = name.as_bytes();
        assert!(nb.len() <= 100);
        h[..nb.len()].copy_from_slice(nb);
        let oct = format!("{size:011o}");
        h[124..124 + 11].copy_from_slice(oct.as_bytes());
        h[156] = typeflag;
        h[257..262].copy_from_slice(b"ustar");
        h[263] = b'0';
        h[264] = b'0';
        h
    }

    fn tar_of(entries: &[(&str, &[u8], u8)]) -> Vec<u8> {
        let mut out = Vec::new();
        for (name, data, tf) in entries {
            out.extend_from_slice(&ustar_header(name, data.len(), *tf));
            out.extend_from_slice(data);
            let pad = (512 - (data.len() % 512)) % 512;
            out.extend(std::iter::repeat(0u8).take(pad));
        }
        out.extend(std::iter::repeat(0u8).take(512)); // EOF-Block
        out
    }

    fn scratch(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("aregoland-ota-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn extract_writes_regular_files() {
        let tar = tar_of(&[
            ("./index.html", &b"<html>ok</html>"[..], b'0'),
            ("./assets/app.js", &b"console.log(1)"[..], b'0'),
        ]);
        let dir = scratch("ex");
        extract_tar(&tar, &dir).unwrap();
        assert_eq!(
            std::fs::read(dir.join("index.html")).unwrap(),
            b"<html>ok</html>"
        );
        assert_eq!(
            std::fs::read(dir.join("assets/app.js")).unwrap(),
            b"console.log(1)"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_rejects_traversal() {
        let tar = tar_of(&[("../evil.txt", &b"x"[..], b'0')]);
        let dir = scratch("trav");
        assert!(extract_tar(&tar, &dir).is_err());
        assert!(!dir.parent().unwrap().join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_rejects_symlink_entry() {
        // typeflag '2' (Symlink) → abgelehnt (kein Link in einem UI-Bundle).
        let tar = tar_of(&[("link", &b"/etc/passwd"[..], b'2')]);
        let dir = scratch("sym");
        assert!(extract_tar(&tar, &dir).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_rejects_non_ustar() {
        // Header ohne ustar-Magie → abgelehnt.
        let mut junk = vec![b'A'; 512];
        junk.extend(std::iter::repeat(0u8).take(512));
        let dir = scratch("junk");
        assert!(extract_tar(&junk, &dir).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_safe_version_rules() {
        assert!(is_safe_version("1d26d86f054613e2757eedcff8ea2e2fc1ab52ce"));
        assert!(!is_safe_version(""));
        assert!(!is_safe_version("../etc"));
        assert!(!is_safe_version("a/b"));
        assert!(!is_safe_version(&"x".repeat(65)));
        assert!(!is_safe_version("has space"));
    }
}
