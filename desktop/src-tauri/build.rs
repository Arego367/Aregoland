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

    // 3653d — the test app (card 0.130): built with AREGOLAND_TEST_APP=1, it
    // shows dev's page and answers `get_world` (src/test_app.rs, cfg
    // `test_app`). Without the variable nothing of it is compiled — the store
    // app's binary carries neither the module nor the command's name.
    println!("cargo::rustc-check-cfg=cfg(test_app)");
    println!("cargo:rerun-if-env-changed=AREGOLAND_TEST_APP");
    let test_app = match std::env::var("AREGOLAND_TEST_APP").as_deref() {
        Ok("1") => true,
        Ok("") | Ok("0") | Err(_) => false,
        Ok(other) => panic!("AREGOLAND_TEST_APP is 0 or 1, not {other:?}"),
    };
    if test_app {
        println!("cargo:rustc-cfg=test_app");
    }
    // A test-app build in the same tree leaves its commands' generated
    // permission files behind (tauri-build writes them under permissions/ and
    // never removes one), and the store build then carried `get_world` in its
    // ACL (seat build 12836, check-store-shell.mjs). So the store build clears
    // every generated file of a test-only command first.
    if !test_app {
        fn clear(dir: &std::path::Path) {
            let Ok(entries) = std::fs::read_dir(dir) else { return };
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    clear(&p);
                } else if matches!(p.file_name().and_then(|n| n.to_str()), Some("get_world.toml" | "device_metrics.toml" | "shell_commit.toml" | "screen_picker.toml")) {
                    let _ = std::fs::remove_file(&p);
                }
            }
        }
        clear(std::path::Path::new("permissions"));
        clear(std::path::Path::new("gen"));
    }

    // 3461db — the app commands in an app manifest: a REMOTE page (the test
    // app's https://dev.aregoland.eu, test-app/*.json) may call an app command
    // only when a capability grants its `allow-<command>` permission; without
    // the manifest Tauri refused every one of them (second Linux run:
    // get_world never answered). Since a manifest exists, the local
    // capabilities list the commands too (default.json, mobile.json).
    let mut commands = vec![
        "desktop_get_root_folder",
        "desktop_set_root_folder",
        "desktop_write_file",
        "desktop_read_file",
        "desktop_write_chunk",
        "desktop_read_chunk",
        "desktop_stat_file",
        "desktop_delete_file",
        "native_http_request",
        "ota_staged_version",
        "ota_check_now",
        "app_storage_write",
        "app_storage_read",
        "app_storage_stat",
        "app_storage_delete",
        "app_storage_rename",
        "app_storage_list",
        "desktop_get_behavior",
        "desktop_set_behavior",
        "desktop_set_language",
        "desktop_present_window",
        "regal_answer",
        // 7139: how a save of the page ended (src/linux_downloads.rs).
        "download_ended",
        "download_folder_open",
        // 4237: folder sync (src/folder_sync.rs).
        "folder_roots",
        "folder_pick",
        "folder_forget",
        "folder_list",
        "folder_stamp",
        "folder_read_chunk",
        "folder_write_chunk",
        "folder_write_done",
        "folder_remove",
        "folder_free_space",
        // 5995p: the Nest search in the home network (src/nest_home.rs).
        "nest_home_search",
    ];
    if test_app {
        commands.push("get_world");
        commands.push("device_metrics"); // 3653aa
        commands.push("shell_commit"); // 6480
        commands.push("screen_picker"); // 6842
    }
    // AppManifest wants a 'static list; a build script ends right after.
    let commands: &'static [&'static str] = Box::leak(commands.into_boxed_slice());
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)))
    .expect("tauri build")
}
