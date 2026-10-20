// Aregoland Desktop — OTA-Bundle-Serving (Aufgabe 799z, Weg A).
//
// Damit sich die eingebettete Oberfläche ONLINE aktualisieren kann OHNE
// Store-Update, serviert die Hülle ihr Frontend aus einem zur Laufzeit
// heruntergeladenen, app-privaten, versionierten Ordner — mit dem eingebetteten
// Bundle als Fallback. Der Origin bleibt dabei STABIL `tauri.localhost` (kein
// neues URI-Scheme), sodass der Browser-Speicher über OTA-Wechsel erhalten
// bleibt.
//
// Mechanismus (gegen tauri-2.11.x-Quellen belegt): `Context::set_assets` ersetzt
// den Asset-Provider VOR `builder.run(context)` und GIBT den bisherigen
// (eingebetteten) zurück — genau als Fallback gedacht. Wir stülpen [`OtaAssets`]
// darüber: `get()` liest zuerst den OTA-Ordner, sonst das eingebettete Bundle.
// Das eingebettete Bundle selbst ist in die Binary/.so gebacken und NICHT
// überschreibbar — deshalb der Ordner-davor-Ansatz.
//
// Aktive-Version-Zeiger: `<app-data>/ota-bundle/active` enthält den Namen des
// gültigen Versions-Ordners. Der Downloader (Aufgabe 799aa) setzt ihn ATOMAR
// erst NACH vollständiger, signatur-geprüfter Entpackung. Fehlt der Zeiger oder
// der Ordner, wird ausschließlich das eingebettete Bundle serviert.

use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Manager, Runtime};

/// Basis-Ordnername unter dem app-lokalen Datenordner.
pub(crate) const OTA_DIR: &str = "ota-bundle";
/// Zeiger-Datei mit dem Namen des aktiven Versions-Ordners.
pub(crate) const ACTIVE_PTR: &str = "active";

/// 3424: a seat's check build (scripts/seat-build.sh sets AREGOLAND_CHECK_BUILD
/// at compile time). It tests exactly its own code over restarts: it serves
/// only its embedded bundle, never fetches the live OTA bundle (an `active`
/// pointer a live install left in the same profile is ignored) and never
/// takes a shell update (lib.rs). Release builds never set the variable.
pub(crate) const CHECK_BUILD: bool = matches!(option_env!("AREGOLAND_CHECK_BUILD"), Some(v) if !v.is_empty());

/// 597dg: the Microsoft Store package (MSIX, `scripts/build-msix.ts`; the
/// seat build's kind `msix` sets AREGOLAND_STORE_BUILD at compile time). The
/// Store updates the shell, so it never takes a shell update of its own
/// (lib.rs), and autostart is the package's startup task instead of the
/// registry Run key (background.rs). The content bundle (OTA) stays as in
/// every build — it is the app's web content, not the shell.
pub(crate) const STORE_BUILD: bool = matches!(option_env!("AREGOLAND_STORE_BUILD"), Some(v) if !v.is_empty());

/// 2912y: name of the OTA version folder THIS session is pinned to (set once in
/// `setup`, unset = the session serves only the embedded bundle). The
/// downloader must never delete or replace this folder while the process runs
/// — the on-disk pointer may already name a newer staged version.
pub(crate) static SESSION_VERSION: OnceLock<String> = OnceLock::new();

/// Asset-Provider, der zuerst den OTA-Ordner liest und sonst auf das
/// eingebettete Bundle zurückfällt.
pub struct OtaAssets<R: Runtime> {
    /// Der beim Start EINMAL aufgelöste aktive OTA-Versions-Ordner (oder `None`
    /// = nur eingebettetes Bundle). Bewusst einmalig gepinnt: der Downloader
    /// (799aa) kann den Zeiger MITTEN in der Sitzung auf eine neue Version
    /// umsetzen — würde `get()` den Zeiger je Asset frisch lesen, käme ein
    /// später nachgeladener Chunk aus der NEUEN Version, der Rest aus der alten
    /// → Misch-Bundle. Das Pinnen hält die laufende Sitzung auf EINER Version;
    /// die neue greift erst beim nächsten Start (dann läuft `setup()` erneut).
    active: OnceLock<Option<PathBuf>>,
    /// Eingebettetes Bundle — Fallback für alles, was der OTA-Ordner nicht hat.
    embedded: Box<dyn Assets<R>>,
}

impl<R: Runtime> OtaAssets<R> {
    pub fn new(embedded: Box<dyn Assets<R>>) -> Self {
        Self { active: OnceLock::new(), embedded }
    }

    fn read_ota(&self, key: &str) -> Option<Vec<u8>> {
        let dir = self.active.get()?.as_ref()?;
        let target = resolve_under(dir, key)?;
        std::fs::read(target).ok()
    }
}

impl<R: Runtime> Assets<R> for OtaAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
        // App-lokalen Datenordner auflösen und den aktiven Versions-Ordner
        // EINMAL bestimmen. setup() läuft bei der App-Init, VOR dem ersten
        // Asset-Request (die WebView navigiert erst danach) — der OnceLock ist
        // dann gesetzt und pinnt die Sitzung auf diese Version.
        if CHECK_BUILD {
            eprintln!("[ota] check build: serving the embedded bundle only");
            let _ = self.active.set(None);
            return;
        }
        let resolved = app.path().app_local_data_dir().ok().and_then(|dir| {
            let base = dir.join(OTA_DIR);
            let pointer = std::fs::read_to_string(base.join(ACTIVE_PTR)).ok()?;
            let version = pointer.trim();
            let dir = active_version_dir(&base, version)?;
            // 3461dz: an OTA bundle older than the embedded one does not serve.
            if !crate::ota_downloader::ota_serves(&base) {
                eprintln!("[ota] embedded bundle is newer than {version}; serving it");
                return None;
            }
            let _ = SESSION_VERSION.set(version.to_string());
            Some(dir)
        });
        let _ = self.active.set(resolved);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if let Some(bytes) = self.read_ota(key.as_ref()) {
            return Some(Cow::Owned(bytes));
        }
        self.embedded.get(key)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        // Enumeration + CSP-Hashes kommen vom eingebetteten Bundle: das OTA-
        // Bundle hat denselben Datei-Satz und (weil unser index.html KEINE
        // Inline-Scripts trägt, 799v) keine abweichenden CSP-Hashes.
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(html_path)
    }
}

/// Trivialer Platzhalter, um das eingebettete Bundle per `set_assets` aus dem
/// Context zu ziehen (steht nur einen Augenblick drin, bedient nie einen
/// Request).
pub struct EmptyAssets;

impl<R: Runtime> Assets<R> for EmptyAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

// ── reine Pfad-Logik (ohne App, damit unit-testbar) ──────────────────────────

/// Genau EIN normales Pfad-Segment (nicht leer, kein `..`, nicht absolut, kein
/// `a/b`). Gemeinsame Regel für den Zeiger-Namen (hier) und die vom Downloader
/// (799aa) aus dem Manifest übernommene Versions-Kennung.
pub(crate) fn valid_version_segment(version: &str) -> bool {
    if version.is_empty() {
        return false;
    }
    let mut comps = Path::new(version).components();
    matches!(
        (comps.next(), comps.next()),
        (Some(Component::Normal(_)), None)
    )
}

/// Prüft den Versions-Namen (ein normales Segment) und gibt den Ordner zurück,
/// falls er existiert.
fn active_version_dir(base: &Path, version: &str) -> Option<PathBuf> {
    if !valid_version_segment(version) {
        return None;
    }
    let dir = base.join(version);
    if dir.is_dir() {
        Some(dir)
    } else {
        None
    }
}

/// Löst einen Asset-Key relativ zu `dir` auf — nur normale Segmente, kein
/// Ausbruch. Gibt den Pfad nur zurück, wenn die Datei existiert UND (per
/// Canonicalize) tatsächlich unter `dir` liegt (Schutz auch gegen Symlinks).
fn resolve_under(dir: &Path, key: &str) -> Option<PathBuf> {
    let rel = sanitize_key(key)?;
    let target = dir.join(rel);
    let canon_dir = dir.canonicalize().ok()?;
    let canon_target = target.canonicalize().ok()?; // schlägt fehl, wenn Datei fehlt
    if canon_target.starts_with(&canon_dir) {
        Some(canon_target)
    } else {
        None
    }
}

/// Asset-Key (z.B. `index.html`, `/assets/main.js`) in einen sicheren relativen
/// Pfad umwandeln — führendes `/` weg, nur `Component::Normal`, `.` erlaubt,
/// `..`/absolut/Prefix abgelehnt. Auch vom Downloader (799aa) genutzt, um
/// tar-Eintragspfade zu härten (Symmetrie Schreiben/Lesen).
pub(crate) fn sanitize_key(key: &str) -> Option<PathBuf> {
    let key = key.trim_start_matches('/');
    if key.is_empty() {
        return None;
    }
    let mut out = PathBuf::new();
    for comp in Path::new(key).components() {
        match comp {
            Component::Normal(seg) => {
                if seg.to_string_lossy().contains('\0') {
                    return None;
                }
                out.push(seg);
            }
            Component::CurDir => {}
            _ => return None, // ParentDir / RootDir / Prefix
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_rejects_traversal() {
        // Jedes `..`-Segment lehnt der Component-Filter ab.
        assert!(sanitize_key("../secret").is_none());
        assert!(sanitize_key("assets/../../etc/passwd").is_none());
        assert!(sanitize_key("").is_none());
        // Ein führendes `/` wird getrimmt → der Rest ist RELATIV und bleibt damit
        // unter dem OTA-Ordner (kein Ausbruch nach /etc); daher `Some`, nicht None.
        assert_eq!(sanitize_key("/etc/passwd").unwrap(), PathBuf::from("etc/passwd"));
    }

    #[test]
    fn sanitize_accepts_normal_keys() {
        assert_eq!(sanitize_key("index.html").unwrap(), PathBuf::from("index.html"));
        assert_eq!(sanitize_key("/index.html").unwrap(), PathBuf::from("index.html"));
        assert_eq!(
            sanitize_key("assets/main-abc.js").unwrap(),
            PathBuf::from("assets/main-abc.js")
        );
        assert_eq!(sanitize_key("./x.css").unwrap(), PathBuf::from("x.css"));
    }

    #[test]
    fn active_version_rejects_bad_names() {
        let tmp = std::env::temp_dir().join(format!("aregoland-ota-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("2026-07-16-a")).unwrap();
        // gültig
        assert!(active_version_dir(&tmp, "2026-07-16-a").is_some());
        // Traversal / mehrsegmentig / absolut → None
        assert!(active_version_dir(&tmp, "..").is_none());
        assert!(active_version_dir(&tmp, "a/b").is_none());
        assert!(active_version_dir(&tmp, "/abs").is_none());
        assert!(active_version_dir(&tmp, "").is_none());
        // nicht existierender Ordner → None
        assert!(active_version_dir(&tmp, "gibtsnicht").is_none());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn resolve_under_serves_existing_and_blocks_escape() {
        let tmp = std::env::temp_dir().join(format!("aregoland-ota-r-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("assets")).unwrap();
        std::fs::write(tmp.join("index.html"), b"<html>ota</html>").unwrap();
        std::fs::write(tmp.join("assets/app.js"), b"ota-js").unwrap();
        // existierende Datei → Pfad
        assert!(resolve_under(&tmp, "index.html").is_some());
        assert!(resolve_under(&tmp, "/assets/app.js").is_some());
        // fehlende Datei → None (Fallback aufs Embedded)
        assert!(resolve_under(&tmp, "fehlt.js").is_none());
        // Traversal → None
        assert!(resolve_under(&tmp, "../../etc/passwd").is_none());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
