//! The core's side of the MLS vectors (N1, 3640h), in two steps around the
//! web side's writer (`scripts/native-shared/vectors/mls.ts`):
//!
//!   cargo run --example mls_vectors -- client
//!       writes `mls-core-client.json`: a core device „AL-KERN" with one key
//!       package and its whole state — the web writer adds that key package
//!       to its group, so `mls.json` carries a Welcome the core can open.
//!   (then `pnpm native:gen` writes `mls.json`)
//!   cargo run --example mls_vectors -- line
//!       reads both and writes `mls-core.json`: AL-KERN, a member of the web's
//!       group through its Welcome, speaks, turns the keys and speaks again;
//!       and the core founds a group of its own that adds the web's device
//!       „AL-WEB-D" (its private key package is in `mls.json`), with a message,
//!       a commit and a message after it. `pnpm build` opens all of it with
//!       ts-mls.
//!
//!   cargo run --example mls_vectors -- legacy
//!       reads `mls-legacy.json` (3901a) and writes `mls-legacy-core.json`:
//!       Alice's ts-mls group record, opened by the core, speaks, removes
//!       Carol and speaks after it. `pnpm build` opens it with ts-mls (Bob and
//!       Carol at the records' point).
//!
//! openmls draws from the system here, so both files are written once and
//! committed, not compared.

use aregoland_core::mls::MlsClient;
use serde_json::{json, Value};

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/");

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn read(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{DIR}{name}")).unwrap_or_else(|_| panic!("{name} missing"))).unwrap()
}

fn write(name: &str, doc: &Value) {
    std::fs::write(format!("{DIR}{name}"), format!("{}\n", serde_json::to_string_pretty(doc).unwrap())).unwrap();
    println!("written {DIR}{name}");
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("client") => {
            let client = MlsClient::new("AL-KERN").unwrap();
            let kp = client.key_package().unwrap();
            write(
                "mls-core-client.json",
                &json!({
                    "format": "mls-core-client",
                    "note": "A core device (core/src/mls.rs) with one key package; stateHex = MlsClient::export_state (version, device id, signature key, openmls storage). Written once by cargo run --example mls_vectors -- client.",
                    "deviceId": client.device_id(),
                    "keyPackageHex": hex(&kp),
                    "stateHex": hex(&client.export_state().unwrap()),
                }),
            );
        }
        Some("line") => {
            let web = read("mls.json");
            // 1. In the web's group as the member the Welcome made (AL-KERN):
            //    read the web's whole line, then speak, turn the keys,
            //    speak again. (An external join cannot work while the web is on
            //    ts-mls: its GroupInfo carries external_pub without the
            //    length prefix RFC 9420 asks for — card 0.133.)
            let client = MlsClient::import_state(&unhex(read("mls-core-client.json")["stateHex"].as_str().unwrap())).unwrap();
            let mut g = client.join_from_welcome(&unhex(web["welcomeHex"].as_str().unwrap())).unwrap();
            for m in web["messages"].as_array().unwrap() {
                g.process(&client, &unhex(m["hex"].as_str().unwrap())).unwrap();
            }
            let hello_epoch = g.epoch();
            let member_hello = g.encrypt(&client, "Hallo aus dem Kern ins Web-Haus".as_bytes()).unwrap();
            let member_update = g.self_update(&client).unwrap();
            let after_epoch = g.epoch();
            let member_after = g.encrypt(&client, "nach dem Schlüsselwechsel im Web-Haus".as_bytes()).unwrap();
            // 2. A group of the core's own, with the web's device D.
            let founder = MlsClient::new("AL-KERN-F").unwrap();
            let mut own = founder.create_group("kern-haus").unwrap();
            let (_, welcome) = own.add_members(&founder, &[&unhex(web["dave"]["keyPackageHex"].as_str().unwrap())]).unwrap();
            let first = own.encrypt(&founder, "Willkommen im Kern-Haus".as_bytes()).unwrap();
            let update = own.self_update(&founder).unwrap();
            let second = own.encrypt(&founder, "nach dem Schlüsselwechsel".as_bytes()).unwrap();
            write(
                "mls-core.json",
                &json!({
                    "format": "mls-core",
                    "note": "Written by the native core (cargo run --example mls_vectors -- line), committed once. member: AL-KERN, in the group of mls.json through its Welcome and its whole line read, sends in order — application, commit (a key update), application. own: AL-KERN-F founds aregoland-space:kern-haus and adds AL-WEB-D (whose private key package is in mls.json): welcomeHex, then messages in order — application, commit (a key update), application.",
                    "member": {
                        "deviceId": "AL-KERN",
                        "messages": [
                            { "kind": "application", "hex": hex(&member_hello), "text": "Hallo aus dem Kern ins Web-Haus", "epoch": hello_epoch },
                            { "kind": "commit", "hex": hex(&member_update), "epoch": after_epoch },
                            { "kind": "application", "hex": hex(&member_after), "text": "nach dem Schlüsselwechsel im Web-Haus", "epoch": after_epoch },
                        ],
                    },
                    "own": {
                        "founder": "AL-KERN-F",
                        "groupId": "aregoland-space:kern-haus",
                        "welcomeHex": hex(&welcome),
                        "messages": [
                            { "kind": "application", "hex": hex(&first), "text": "Willkommen im Kern-Haus", "epoch": 1 },
                            { "kind": "commit", "hex": hex(&update), "epoch": 2 },
                            { "kind": "application", "hex": hex(&second), "text": "nach dem Schlüsselwechsel", "epoch": 2 },
                        ],
                    },
                }),
            );
        }
        Some("legacy") => {
            let doc = read("mls-legacy.json");
            let space = doc["groupId"].as_str().unwrap().trim_start_matches("aregoland-space:").to_string();
            let state = aregoland_core::crypto::b64_decode(doc["records"]["alice"]["encodedState"].as_str().unwrap()).unwrap();
            let alice = aregoland_core::mls::import_group_state(&state).unwrap();
            let mut g = alice.load_group(&space).unwrap().unwrap();
            let epoch = g.epoch();
            let hello = g.encrypt(&alice, "Alice spricht jetzt aus dem Kern".as_bytes()).unwrap();
            let removal = g.remove_members(&alice, &["AL-ALT-C"]).unwrap();
            let after = g.encrypt(&alice, "ohne Carol".as_bytes()).unwrap();
            write(
                "mls-legacy-core.json",
                &json!({
                    "format": "mls-legacy-core",
                    "note": "Written by the native core (cargo run --example mls_vectors -- legacy), committed once: Alice's ts-mls record of mls-legacy.json, opened by the core (import_group_state), sends in order — application, commit (removes AL-ALT-C), application after the removal (Bob reads it, Carol must not).",
                    "messages": [
                        { "kind": "application", "hex": hex(&hello), "text": "Alice spricht jetzt aus dem Kern", "epoch": epoch },
                        { "kind": "commit", "hex": hex(&removal), "epoch": epoch + 1 },
                        { "kind": "after-removal", "hex": hex(&after), "text": "ohne Carol", "epoch": epoch + 1 },
                    ],
                }),
            );
        }
        _ => eprintln!("usage: cargo run --example mls_vectors -- client|line|legacy"),
    }
}
