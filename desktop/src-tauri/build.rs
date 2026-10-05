// Aregoland Desktop — Build-Guard (Aufgabe 481a, umgedreht in 799v).
//
// FRÜHER (bis Weg A): Der Release lud die Oberfläche fest von der Remote-URL
// https://app.aregoland.eu (frontendDist als Remote-URL), und der Guard
// verbot ein lokal eingefrorenes Bundle.
//
// JETZT (Weg A, eingebettetes Bundle): Der Release liefert die Oberfläche als
// EINGEBETTETES lokales Bundle aus (frontendDist zeigt auf den vom Web-Build
// erzeugten Ordner). Der Guard dreht sich um: er verlangt genau diesen lokalen
// Pfad und verbietet JEDE Remote-URL (kein Nachladen fremder Oberfläche im
// Release — der eingebettete Bundle ist die Vertrauensbasis; Online-Updates
// laufen über den signierten OTA-Weg, nicht über frontendDist). devUrl
// (http://localhost:5173) bleibt erlaubt — nur für `tauri dev`.

/// Der vom Web-Build erzeugte Bundle-Ordner, relativ zu `desktop/src-tauri/`.
/// = Repo-Wurzel `dist/` (`vite build --outDir dist`). Die Build-Pipeline
/// (release.sh / android-release.sh) baut ihn VOR `cargo tauri build`.
const FRONTEND_DIST_EMBEDDED: &str = "../../dist";

fn main() {
    println!("cargo:rerun-if-changed=tauri.conf.json");

    let conf = include_str!("tauri.conf.json");
    let parsed: serde_json::Value =
        serde_json::from_str(conf).expect("tauri.conf.json ist kein gültiges JSON");
    let dist = parsed["build"]["frontendDist"]
        .as_str()
        .expect("build.frontendDist muss der lokale Bundle-Pfad als String sein");

    if dist != FRONTEND_DIST_EMBEDDED {
        panic!(
            "build.frontendDist muss exakt '{FRONTEND_DIST_EMBEDDED}' sein (eingebettetes Bundle, Weg A) — got: '{dist}'"
        );
    }
    // Kein Remote-Nachladen im Release: frontendDist darf keine URL sein.
    if dist.contains("://") || dist.starts_with("http") {
        panic!(
            "build.frontendDist darf keine Remote-URL sein — nur der lokale Bundle-Ordner ist erlaubt (got: '{dist}')"
        );
    }

    // 799aa: Commit des eingebetteten Bundles im Build verdrahten. Der
    // OTA-Downloader vergleicht ihn gegen den `buildCommit` im Server-Manifest
    // und lädt so kein Bundle, dessen Inhalt schon eingebettet ist. Fehlt git
    // (o.ä.) → leer; dann gilt jede Server-Version als neu (einmaliger
    // Nachlade-Lauf, harmlos).
    let baseline = std::process::Command::new("git")
        .args(["rev-parse", "HEAD"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .unwrap_or_default();
    println!("cargo:rustc-env=CONTENT_BASELINE_COMMIT={baseline}");

    // 2912y: commit time (unix seconds) of the embedded bundle — the OTA
    // anti-rollback floor before the first OTA bundle was activated
    // (ota_downloader.rs `rollback_floor`). SOURCE_DATE_EPOCH first (the
    // release scripts set it from the commit), then git; empty → no floor.
    let baseline_epoch = std::env::var("SOURCE_DATE_EPOCH")
        .ok()
        .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
        .or_else(|| {
            std::process::Command::new("git")
                .args(["log", "-1", "--format=%ct"])
                .output()
                .ok()
                .filter(|out| out.status.success())
                .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
                .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
        })
        .unwrap_or_default();
    println!("cargo:rustc-env=CONTENT_BASELINE_EPOCH={baseline_epoch}");
    println!("cargo:rerun-if-env-changed=SOURCE_DATE_EPOCH");
    println!("cargo:rerun-if-changed=../../.git/HEAD");

    tauri_build::build()
}
