// Aregoland Desktop — Build-Guard (Aufgabe 481a).
//
// Analog zum Android `WEBVIEW_URL_PRODUCTION`-Guard in `app/build.gradle`:
// Der Desktop lädt im Release fest die Production-Domain app.aregoland.eu
// (build.frontendDist als Remote-URL). Kein Umbiegen auf dev/staging/localhost
// in Release-Builds, kein lokal eingefrorenes App-Bundle. Der Guard bricht den
// Build, sobald die URL abweicht oder ein verbotener Host reinrutscht.
// (devUrl = http://localhost:5173 bleibt erlaubt — nur für `tauri dev`.)

const FRONTEND_DIST_PRODUCTION: &str = "https://app.aregoland.eu";
const FRONTEND_DIST_FORBIDDEN_HOSTS: &[&str] = &[
    "dev.aregoland.eu",
    "staging.aregoland.eu",
    "test.aregoland.eu",
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
];

fn main() {
    println!("cargo:rerun-if-changed=tauri.conf.json");

    let conf = include_str!("tauri.conf.json");
    let parsed: serde_json::Value =
        serde_json::from_str(conf).expect("tauri.conf.json ist kein gültiges JSON");
    let dist = parsed["build"]["frontendDist"]
        .as_str()
        .expect("build.frontendDist muss exakt die Production-URL als String sein");

    if dist != FRONTEND_DIST_PRODUCTION {
        panic!("build.frontendDist muss exakt '{FRONTEND_DIST_PRODUCTION}' sein — got: '{dist}'");
    }
    for host in FRONTEND_DIST_FORBIDDEN_HOSTS {
        if dist.contains(host) {
            panic!(
                "build.frontendDist enthält verbotenen Host '{host}' — nur app.aregoland.eu ist für Release-Builds erlaubt"
            );
        }
    }

    tauri_build::build()
}
