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
//   1. Manifest holen (2912ap: das SIGNIERTE /ota-manifest.json samt
//      /ota-manifest.json.sig über den nativen HTTP-Weg, CORS-frei) und VOR
//      jeder Nutzung eines Feldes prüfen.
//   2. Ist die Content-Version (buildCommit) anders als die aktive?
//   3. Bundle-Archiv holen (UNKOMPRIMIERTES ustar-tar, /bundles/shell-<commit>.tar).
//   4. minisign-Signatur des Archivs gegen den im Build verdrahteten Pubkey
//      prüfen — NUR bei gültiger Signatur weiter (sonst wird nichts angefasst).
//   5. Atomar in <app-data>/ota-bundle/<commit>/ entpacken, den Aktive-Version-
//      Zeiger (ota_assets) atomar umsetzen, andere Ordner aufräumen.
// Aktiv wird das neue Bundle beim NÄCHSTEN Start (ein Reload reicht nicht) — ota_assets pinnt die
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
// Vertrauensmodell (bis 2912ap): Das Manifest war NICHT signiert — nur das
// Bundle. Seit 2912ap ist es signiert, siehe unten.
//
// 2912y — anti-rollback without signing the manifest: the minisign signature
// carries a SIGNED trusted comment `timestamp:<unix seconds>` (cargo tauri
// signer writes it, minisign-verify checks the global signature over it). The
// device keeps the highest signing time it ever activated (`signed-floor`) and
// refuses any bundle whose signing time is not newer; with no floor yet, the
// floor is the commit time of the embedded bundle minus one day of clock slack.
// So an old genuinely signed bundle can no longer be served as new. The tar's
// own `build-commit.txt` (inside the signed bytes) must match the manifest's
// `buildCommit`, so a bundle cannot be relabelled either. What stays open
// without a signed manifest: holding updates back (DoS), and an intended
// rollback deploy needs a FRESH signature (a re-signed old build is accepted,
// an old artefact with its old signature is not).
//
// 2912ap — the manifest is signed too. The build writes a static
// `ota-manifest.json` (kind, channel, buildCommit, shellBundleUrl,
// shellBundleSignature) and signs it with the same release key
// (`ota-manifest.json.sig`, base64 of the minisign file, restart-frontend.sh
// `write_ota_manifest`). The device fetches both, verifies the signature over
// the exact bytes BEFORE parsing a single field, checks kind and channel (so
// no other signed file of ours passes as a manifest), and refuses a manifest
// whose signed time is older than the newest manifest it accepted
// (`manifest-floor`) or the bundle floor. There is no fallback to the unsigned
// `/version`: no valid signed manifest → no update, the active bundle stays.
// `/version` stays as it was for app versions before 2912ap.
// What stays open: a server can still withhold the manifest (no update, DoS),
// and can serve an older SIGNED manifest only as long as nothing newer was
// accepted on this device.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::Manager;

use crate::ota_assets::{
    sanitize_key, valid_version_segment, ACTIVE_PTR, CHECK_BUILD, OTA_DIR, SESSION_VERSION,
};

/// 2912y: highest minisign signing time (unix seconds) of a bundle this
/// device activated — the anti-rollback floor.
const FLOOR_FILE: &str = "signed-floor";
/// Clock slack between a committer's clock and the signer's clock when the
/// floor comes from the embedded bundle's commit time.
const BASELINE_SLACK_SECS: u64 = 24 * 60 * 60;

/// 2912y: no request may hang forever (CHECK_RUNNING would stick) and no body
/// may exhaust memory before the signature check. The bundle cap matches the
/// signer's own input limit (deploy/hosts/aregoland-sign, 200 MiB).
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(30);
const BUNDLE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const MANIFEST_MAX_BYTES: usize = 1024 * 1024;
const BUNDLE_MAX_BYTES: usize = 200 * 1024 * 1024;

/// 2912ap: newest minisign signing time (unix seconds) of a signed OTA
/// manifest this device accepted — a manifest signed earlier is refused.
const MANIFEST_FLOOR_FILE: &str = "manifest-floor";

/// Fester Ursprung, von dem die Hülle ihr Content-Bundle bezieht (kein Laden
/// von fremden Hosts). Gleicher Host, von dem das eingebettete Bundle stammt.
const CONTENT_HOST: &str = "https://app.aregoland.eu";
/// 2912ap: the SIGNED static manifest (buildCommit + shellBundleUrl +
/// shellBundleSignature) and its minisign signature (base64 of the 2-line
/// .sig file, like the bundle signature). The unsigned `/version` is not read.
const MANIFEST_PATH: &str = "/ota-manifest.json";
const MANIFEST_SIG_PATH: &str = "/ota-manifest.json.sig";
const MANIFEST_SIG_MAX_BYTES: usize = 64 * 1024;
/// What a manifest must say about itself (inside the signed bytes): no other
/// file signed with the same key — SHA256SUMS, an updater artefact, a dev
/// manifest — can stand in for it.
const MANIFEST_KIND: &str = "aregoland-ota-manifest";
const MANIFEST_CHANNEL: &str = "app";

/// minisign-Public-Key (base64 der 2-Zeilen-Schlüsseldatei), im Build
/// verdrahtet. IDENTISCH zu tauri.conf.json plugins.updater.pubkey — dasselbe
/// Release-Schlüsselpaar signiert Hülle UND Content-Bundle (Aufgabe 799aa).
/// Der private Gegenpart liegt nur server-seitig (secrets/tauri-signing.env).
const CONTENT_PUBKEY_B64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDRGM0ZBOEU3QTYyMDg5MjQKUldRa2lTQ201NmcvVDNWLzZFOTZwRFdKS0NaZUNjb0JFMDhrUi9RRVErcjg2SjUxTEZwY0ZaNHAK";

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    kind: Option<String>,
    channel: Option<String>,
    build_commit: Option<String>,
    shell_bundle_url: Option<String>,
    shell_bundle_signature: Option<String>,
}

/// Läuft gerade eine Prüfung? Verhindert parallele Downloads, wenn der
/// Start-Lauf und ein `ota_check_now`-Aufruf (799ab) zusammenfallen.
static CHECK_RUNNING: AtomicBool = AtomicBool::new(false);

/// Commit, dessen Bundle die Signatur-Prüfung NICHT bestanden hat (2912y: oder
/// als Rollback / falsch beschriftet abgelehnt wurde) — wird nicht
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
    if CHECK_BUILD {
        return staged_version(app);
    }
    if CHECK_RUNNING.swap(true, Ordering::SeqCst) {
        return staged_version(app);
    }
    // 2912y: released on every way out (error, panic, dropped future).
    let _running = CheckRunningGuard;
    if let Err(err) = try_update(app).await {
        eprintln!("[ota] update check skipped: {err}");
    }
    staged_version(app)
}

struct CheckRunningGuard;

impl Drop for CheckRunningGuard {
    fn drop(&mut self) {
        CHECK_RUNNING.store(false, Ordering::SeqCst);
    }
}

fn remember_rejected(commit: &str) {
    if let Ok(mut failed) = VERIFY_FAILED.lock() {
        *failed = Some(commit.to_string());
    }
}

/// Die Version, die der NÄCHSTE Start serviert: der Aktive-Version-Zeiger,
/// sonst der Commit des eingebetteten Bundles. Fürs Frontend (799ab,
/// version-sync.ts): weicht sie vom laufenden `__BUILD_COMMIT__` ab, wechselt
/// ein Swap-Neustart wirklich das Bundle — sonst wäre er wirkungslos.
pub fn staged_version(app: &tauri::AppHandle) -> Option<String> {
    // 3424: a check build serves its embedded bundle on every start.
    if CHECK_BUILD {
        let v = env!("CONTENT_BASELINE_COMMIT");
        return (!v.is_empty()).then(|| v.to_string());
    }
    let base = app.path().app_local_data_dir().ok()?.join(OTA_DIR);
    // 3461dz: the same choice as `OtaAssets::setup`, or the frontend would
    // restart again and again for a bundle that never serves.
    let v = if ota_serves(&base) {
        active_version(&base)
    } else {
        env!("CONTENT_BASELINE_COMMIT").to_string()
    };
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

    // 2912ap: verified (signature, kind, channel, signed-time floor) before
    // any field is used.
    let (manifest, manifest_signed_at) = fetch_signed_manifest(&base).await?;
    if let Err(e) = write_manifest_floor(&base, manifest_signed_at) {
        eprintln!("[ota] could not record the manifest signing time: {e}");
    }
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
    let signed_at = match verify_bundle(&bundle, &sig_b64, CONTENT_PUBKEY_B64) {
        Ok(t) => t,
        Err(e) => {
            remember_rejected(&commit);
            return Err(format!("signature check FAILED — bundle rejected: {e}"));
        }
    };
    // 2912y: anti-rollback — only a bundle signed AFTER everything this
    // device already runs or ran.
    let floor = rollback_floor(&base);
    if !is_newer_than_floor(signed_at, floor) {
        remember_rejected(&commit);
        return Err(format!(
            "rollback refused — bundle {commit} was signed at {signed_at}, not after {floor}"
        ));
    }

    if let Err(e) = activate(&base, &commit, &bundle) {
        if e.starts_with(COMMIT_MISMATCH) {
            remember_rejected(&commit);
        }
        return Err(e);
    }
    if let Ok(mut failed) = VERIFY_FAILED.lock() {
        *failed = None;
    }
    if let Err(e) = write_floor(&base, signed_at) {
        eprintln!("[ota] could not record the signing time: {e}");
    }
    prune(&base, &[commit.as_str(), current.as_str(), session_version()]);
    eprintln!("[ota] activated content bundle {commit} (serves on next launch)");
    Ok(())
}

/// The OTA version the running session serves from ("" = embedded only).
fn session_version() -> &'static str {
    SESSION_VERSION.get().map(|s| s.as_str()).unwrap_or("")
}

fn is_newer_than_floor(signed_at: u64, floor: u64) -> bool {
    signed_at > floor
}

/// The anti-rollback floor: the recorded signing time of the last activated
/// bundle, never below the embedded bundle's commit time minus the slack.
fn rollback_floor(base: &Path) -> u64 {
    recorded_floor(base).max(baseline_floor(env!("CONTENT_BASELINE_EPOCH")))
}

/// The signing time of the last activated OTA bundle (0 = none recorded).
fn recorded_floor(base: &Path) -> u64 {
    std::fs::read_to_string(base.join(FLOOR_FILE))
        .ok()
        .and_then(|t| t.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

/// 3461dz — does the active OTA bundle serve, or is the embedded one newer?
/// A shell installed over an older install found that install's OTA bundle
/// and served it (the Linux VM ran 16.10's 50f459fe under the 20.10 release,
/// without the test-world switch and with the folder picker of before 3202ax).
/// The OTA bundle serves only when it was signed after the embedded bundle's
/// commit time; otherwise the embedded bundle does, until a newer one arrives.
pub(crate) fn ota_serves(base: &Path) -> bool {
    signed_after_embedded(recorded_floor(base), env!("CONTENT_BASELINE_EPOCH"))
}

fn signed_after_embedded(signed_at: u64, embedded_epoch: &str) -> bool {
    match embedded_epoch.trim().parse::<u64>() {
        Ok(epoch) if epoch > 0 => signed_at > epoch,
        _ => true,
    }
}

fn baseline_floor(epoch: &str) -> u64 {
    epoch
        .trim()
        .parse::<u64>()
        .map(|t| t.saturating_sub(BASELINE_SLACK_SECS))
        .unwrap_or(0)
}

fn write_floor(base: &Path, signed_at: u64) -> Result<(), String> {
    write_time_file(base, FLOOR_FILE, signed_at)
}

/// 2912ap: the floor a signed manifest must reach — the newest manifest
/// accepted here, never below the bundle floor (a build's manifest is signed
/// after its bundle, so the manifest of the active bundle always passes).
fn manifest_floor(base: &Path) -> u64 {
    std::fs::read_to_string(base.join(MANIFEST_FLOOR_FILE))
        .ok()
        .and_then(|t| t.trim().parse::<u64>().ok())
        .unwrap_or(0)
        .max(rollback_floor(base))
}

/// The same manifest again is fine (it is fetched on every check); only an
/// OLDER signing time is a rollback.
fn manifest_not_older(signed_at: u64, floor: u64) -> bool {
    signed_at >= floor
}

/// Raises the manifest floor, never lowers it.
fn write_manifest_floor(base: &Path, signed_at: u64) -> Result<(), String> {
    let recorded = std::fs::read_to_string(base.join(MANIFEST_FLOOR_FILE))
        .ok()
        .and_then(|t| t.trim().parse::<u64>().ok())
        .unwrap_or(0);
    if signed_at <= recorded {
        return Ok(());
    }
    std::fs::create_dir_all(base).map_err(|e| format!("mkdir base: {e}"))?;
    write_time_file(base, MANIFEST_FLOOR_FILE, signed_at)
}

fn write_time_file(base: &Path, name: &str, signed_at: u64) -> Result<(), String> {
    let tmp = base.join(format!(".{name}.tmp"));
    let target = base.join(name);
    std::fs::write(&tmp, signed_at.to_string()).map_err(|e| format!("write floor tmp: {e}"))?;
    match std::fs::rename(&tmp, &target) {
        Ok(()) => Ok(()),
        Err(_) if tmp.exists() && target.exists() => {
            std::fs::remove_file(&target).map_err(|e| format!("replace floor: {e}"))?;
            std::fs::rename(&tmp, &target).map_err(|e| format!("rename floor: {e}"))
        }
        Err(e) => Err(format!("rename floor: {e}")),
    }
}

/// The signing time from the minisign trusted comment
/// (`timestamp:<secs>\tfile:<name>`).
fn parse_signed_timestamp(trusted_comment: &str) -> Option<u64> {
    trusted_comment
        .split('\t')
        .find_map(|part| part.trim().strip_prefix("timestamp:"))
        .and_then(|v| v.trim().parse::<u64>().ok())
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

/// Defensive Namensprüfung für die aus dem (seit 2912ap signierten) Manifest kommende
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

fn http_client(total: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .timeout(total)
        .build()
        .map_err(|e| format!("client_build: {e}"))
}

/// Reads the body up to `cap` bytes — refuses a larger Content-Length up front
/// and stops a body that grows past the cap while streaming.
async fn read_capped(mut resp: reqwest::Response, cap: usize, what: &str) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.content_length() {
        if len > cap as u64 {
            return Err(format!("{what} too large: {len} bytes (cap {cap})"));
        }
    }
    let mut out: Vec<u8> = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("{what} body: {e}"))?
    {
        if out.len() + chunk.len() > cap {
            return Err(format!("{what} too large: more than {cap} bytes"));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// GET on the content host, no transport compression (the bytes must be the
/// signed bytes; reqwest here has no decompression feature).
async fn fetch_small(path: &str, cap: usize, what: &str) -> Result<Vec<u8>, String> {
    let url = format!("{CONTENT_HOST}{path}");
    let resp = http_client(MANIFEST_TIMEOUT)?
        .get(&url)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|e| format!("{what} request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("{what} status {}", resp.status().as_u16()));
    }
    read_capped(resp, cap, what).await
}

/// 2912ap: fetches the signed manifest and its signature and hands the
/// manifest out only once it is proven ours, current and meant for this
/// channel. Returns the manifest and its signing time.
async fn fetch_signed_manifest(base: &Path) -> Result<(Manifest, u64), String> {
    let bytes = fetch_small(MANIFEST_PATH, MANIFEST_MAX_BYTES, "manifest").await?;
    let sig = fetch_small(MANIFEST_SIG_PATH, MANIFEST_SIG_MAX_BYTES, "manifest signature").await?;
    let sig = String::from_utf8(sig).map_err(|_| "manifest signature is not text".to_string())?;
    check_signed_manifest(&bytes, &sig, CONTENT_PUBKEY_B64, manifest_floor(base))
}

/// The pure part of the manifest check (tested without network): signature
/// over the exact bytes first, then the signed-time floor, then parse and
/// kind/channel.
fn check_signed_manifest(
    bytes: &[u8],
    sig_b64: &str,
    pubkey_b64: &str,
    floor: u64,
) -> Result<(Manifest, u64), String> {
    let signed_at = verify_bundle(bytes, sig_b64, pubkey_b64)
        .map_err(|e| format!("manifest signature check FAILED — manifest refused: {e}"))?;
    if !manifest_not_older(signed_at, floor) {
        return Err(format!(
            "rollback refused — manifest signed at {signed_at}, older than {floor}"
        ));
    }
    let manifest: Manifest =
        serde_json::from_slice(bytes).map_err(|e| format!("manifest parse: {e}"))?;
    if manifest.kind.as_deref() != Some(MANIFEST_KIND) {
        return Err(format!("signed file is not an OTA manifest (kind {:?})", manifest.kind));
    }
    if manifest.channel.as_deref() != Some(MANIFEST_CHANNEL) {
        return Err(format!("manifest is for channel {:?}, not {MANIFEST_CHANNEL}", manifest.channel));
    }
    Ok((manifest, signed_at))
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
    let resp = http_client(BUNDLE_TIMEOUT)?
        .get(&full)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|e| format!("bundle request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("bundle status {}", resp.status().as_u16()));
    }
    read_capped(resp, BUNDLE_MAX_BYTES, "bundle").await
}

/// base64 (STANDARD) → UTF-8-Text. Die minisign-Datei (Pubkey wie Signatur)
/// wird als base64-der-ganzen-2-Zeilen-Datei transportiert (Muster
/// tauri-plugin-updater); erst das Dekodieren ergibt den `PublicKey::decode`-
/// bzw. `Signature::decode`-tauglichen Text.
fn base64_to_string(text: &str) -> Result<String, String> {
    let raw = crate::b64::decode(text.trim()).map_err(|e| format!("base64: {e}"))?;
    String::from_utf8(raw).map_err(|e| format!("utf8: {e}"))
}

/// Prüft die minisign-Signatur des Archivs (2912ap: oder des OTA-Manifests) gegen den Public-Key. `sig_b64` und
/// `pubkey_b64` sind je base64 der 2-Zeilen-minisign-Datei. Ok NUR bei
/// gültiger Signatur — der einzige Tor-Wächter des OTA-Wegs. 2912y: Ok carries
/// the SIGNED signing time from the trusted comment (covered by the global
/// signature); a signature without one is refused.
fn verify_bundle(bytes: &[u8], sig_b64: &str, pubkey_b64: &str) -> Result<u64, String> {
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
        .map_err(|e| format!("verify: {e}"))?;
    parse_signed_timestamp(signature.trusted_comment())
        .ok_or_else(|| "signature has no signed timestamp".to_string())
}

/// Error prefix for a bundle whose own `build-commit.txt` names another commit.
const COMMIT_MISMATCH: &str = "commit mismatch";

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
    // 2912y: the signed bytes name their own commit (build-commit.txt, written
    // by the build before the tar). The manifest must say the same.
    if let Ok(inner) = std::fs::read_to_string(tmp.join("build-commit.txt")) {
        let inner = inner.trim();
        if inner != commit {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(format!(
                "{COMMIT_MISMATCH}: manifest says {commit}, the signed bundle says {inner}"
            ));
        }
    }

    // `commit != current` ist geprüft. 2912y: the session may still be pinned
    // to `commit` while the pointer names a newer one — that folder is in use
    // and stays; only the pointer moves back to it.
    let final_dir = base.join(commit);
    if commit == session_version() && final_dir.is_dir() {
        let _ = std::fs::remove_dir_all(&tmp);
    } else {
        // Ein gleichnamiger Rest wird ersetzt.
        let _ = std::fs::remove_dir_all(&final_dir);
        std::fs::rename(&tmp, &final_dir).map_err(|e| format!("rename version dir: {e}"))?;
    }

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

/// Räumt Versions-Ordner auf: behält nur, was in `keep` steht — die neue
/// Version (ab nächstem Start aktiv), die bisher gezeigte, und (2912y) die, aus
/// der die laufende Sitzung WIRKLICH liest (gepinnt beim Start; der Zeiger kann
/// schon zwei Versionen weiter sein). Alles andere — Reste, `.tmp-*`, ältere
/// Versionen — fällt weg. Leere Einträge in `keep` zählen nicht.
fn prune(base: &Path, keep: &[&str]) {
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
        if keep.iter().any(|k| !k.is_empty() && *k == name) {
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
    fn verify_returns_signed_timestamp() {
        // The test signature's trusted comment is `timestamp:1784223253\tfile:otapayload.bin`.
        assert_eq!(
            verify_bundle(TEST_PAYLOAD, TEST_SIG_B64, TEST_PUBKEY_B64).unwrap(),
            1784223253
        );
    }

    #[test]
    fn signed_timestamp_parsing() {
        assert_eq!(parse_signed_timestamp("timestamp:42\tfile:x.tar"), Some(42));
        assert_eq!(parse_signed_timestamp("file:x.tar\ttimestamp:7"), Some(7));
        assert_eq!(parse_signed_timestamp("file:x.tar"), None);
        assert_eq!(parse_signed_timestamp("timestamp:abc"), None);
    }

    #[test]
    fn rollback_floor_rules() {
        // Strictly newer only — the same signing time again is no update.
        assert!(is_newer_than_floor(101, 100));
        assert!(!is_newer_than_floor(100, 100));
        assert!(!is_newer_than_floor(99, 100));
        // Embedded baseline: commit time minus one day of slack; unknown → 0.
        assert_eq!(baseline_floor("1784223253"), 1784223253 - BASELINE_SLACK_SECS);
        assert_eq!(baseline_floor(""), 0);
        assert_eq!(baseline_floor("10"), 0);
    }

    #[test]
    fn embedded_bundle_wins_over_an_older_ota_bundle() {
        // 3461dz: signed before the embedded commit → the embedded serves.
        assert!(!signed_after_embedded(1_760_000_000, "1760900000"));
        assert!(!signed_after_embedded(1_760_900_000, "1760900000"));
        assert!(signed_after_embedded(1_760_900_001, "1760900000"));
        // No recorded signing time (an install before 2912y) → embedded.
        assert!(!signed_after_embedded(0, "1760900000"));
        // Unknown embedded time → the OTA bundle serves as before.
        assert!(signed_after_embedded(0, ""));
        let dir = scratch("serves");
        write_floor(&dir, 1).unwrap();
        assert_eq!(recorded_floor(&dir), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn floor_file_roundtrip_and_max() {
        let dir = scratch("floor");
        write_floor(&dir, 5_000_000_000).unwrap();
        assert_eq!(rollback_floor(&dir), 5_000_000_000);
        write_floor(&dir, 5_000_000_001).unwrap(); // replaces the existing file
        assert_eq!(rollback_floor(&dir), 5_000_000_001);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn manifest_floor_rules() {
        // The same manifest again passes; an older one does not.
        assert!(manifest_not_older(100, 100));
        assert!(manifest_not_older(101, 100));
        assert!(!manifest_not_older(99, 100));
        let dir = scratch("mfloor");
        write_manifest_floor(&dir, 5_000_000_010).unwrap();
        assert_eq!(manifest_floor(&dir), 5_000_000_010);
        // Never lowered.
        write_manifest_floor(&dir, 5_000_000_000).unwrap();
        assert_eq!(manifest_floor(&dir), 5_000_000_010);
        // Never below the bundle floor.
        write_floor(&dir, 5_000_000_020).unwrap();
        assert_eq!(manifest_floor(&dir), 5_000_000_020);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn signed_manifest_is_verified_before_use() {
        // TEST_PAYLOAD is no JSON manifest: a valid signature alone is not
        // enough — it fails at parse, after the signature passed.
        let err = check_signed_manifest(TEST_PAYLOAD, TEST_SIG_B64, TEST_PUBKEY_B64, 0)
            .err()
            .unwrap();
        assert!(err.starts_with("manifest parse"), "{err}");
        // A tampered or unsigned manifest never reaches the parser.
        let fake = br#"{"kind":"aregoland-ota-manifest","channel":"app","buildCommit":"x"}"#;
        let err = check_signed_manifest(fake, TEST_SIG_B64, TEST_PUBKEY_B64, 0)
            .err()
            .unwrap();
        assert!(err.contains("signature check FAILED"), "{err}");
        let err = check_signed_manifest(fake, "", TEST_PUBKEY_B64, 0).err().unwrap();
        assert!(err.contains("signature check FAILED"), "{err}");
        // The floor is checked against the signed time (1784223253).
        let err = check_signed_manifest(TEST_PAYLOAD, TEST_SIG_B64, TEST_PUBKEY_B64, u64::MAX)
            .err()
            .unwrap();
        assert!(err.starts_with("rollback refused"), "{err}");
        let err = check_signed_manifest(TEST_PAYLOAD, TEST_SIG_B64, TEST_PUBKEY_B64, 1784223253)
            .err()
            .unwrap();
        assert!(err.starts_with("manifest parse"), "same signing time passes the floor: {err}");
    }

    #[test]
    fn prune_keeps_every_listed_version() {
        let dir = scratch("prune");
        for v in ["a", "b", "c", "old", ".tmp-x"] {
            std::fs::create_dir_all(dir.join(v)).unwrap();
        }
        std::fs::write(dir.join(ACTIVE_PTR), b"c").unwrap();
        // c = new, b = previous pointer, a = pinned session (two deploys back).
        prune(&dir, &["c", "b", "a", ""]);
        assert!(dir.join("a").is_dir());
        assert!(dir.join("b").is_dir());
        assert!(dir.join("c").is_dir());
        assert!(!dir.join("old").exists());
        assert!(!dir.join(".tmp-x").exists());
        assert!(dir.join(ACTIVE_PTR).is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn activate_refuses_relabelled_bundle() {
        let dir = scratch("relabel");
        let tar = tar_of(&[
            ("./index.html", &b"<html>ok</html>"[..], b'0'),
            ("./build-commit.txt", &b"aaaa\n"[..], b'0'),
        ]);
        let err = activate(&dir, "bbbb", &tar).unwrap_err();
        assert!(err.starts_with(COMMIT_MISMATCH));
        assert!(!dir.join("bbbb").exists());
        assert!(!dir.join(ACTIVE_PTR).exists());
        // The matching commit activates.
        activate(&dir, "aaaa", &tar).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join(ACTIVE_PTR)).unwrap(), "aaaa");
        let _ = std::fs::remove_dir_all(&dir);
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
