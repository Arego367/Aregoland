//! The vault feed against the web app's vectors (vault-feed.json, 3828e;
//! writer `scripts/native-shared/vectors/vault-feed.ts`, written before the
//! web ran it on the core): card 13 builds the snapshot a full device seals
//! for its vault devices from the same stored vault, lets through exactly the
//! frames the web let through, reads the server's vault devices and an
//! extension's pairing label as the web read them.

mod vault_rig;

use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};
use vault_rig::{rig, vectors, Rig};

fn v() -> Value {
    vectors("vault-feed.json")
}

fn ask(r: &Rig, q: Value) -> Value {
    r.ask("feed", q).unwrap()
}

const KEYS: [(&str, &str); 5] = [
    ("entries", "aregoland_passwords"),
    ("filters", "aregoland_vault_filters"),
    ("menu", "aregoland_vault_filter_menu"),
    ("passkeys", "aregoland_vault_passkeys"),
    ("cards", "aregoland_vault_cards"),
];

#[test]
fn the_snapshot_is_the_one_the_web_sealed() {
    let v = v();
    let r = rig();
    for s in v["snapshots"].as_array().unwrap() {
        r.reset(&KEYS.map(|(_, k)| k));
        for (m, k) in KEYS {
            r.set_raw(k, &s[m]);
        }
        let got = ask(&r, json!({ "q": "snapshot", "at": s["at"] }));
        assert_eq!(got, s["snapshot"], "the snapshot of {}", s["name"]);
    }
}

#[test]
fn only_want_comes_through() {
    let v = v();
    let r = rig();
    for f in v["frames"].as_array().unwrap() {
        assert_eq!(ask(&r, json!({ "q": "accept", "frame": f["frame"] })), f["accepted"], "acceptFromVaultDevice({})", f["frame"]);
    }
}

#[test]
fn the_vault_devices_as_the_server_declares_them() {
    let v = v();
    let r = rig();
    for d in v["devices"].as_array().unwrap() {
        let got = ask(&r, json!({ "q": "devices", "answer": d["answer"] }));
        let want = d["devices"].as_str().unwrap();
        match got["devices"].as_str() {
            Some(text) => assert_eq!(text, want, "listVaultDevices over {}", d["answer"]),
            None => assert_eq!(want, "null", "listVaultDevices over {}: no answer", d["answer"]),
        }
    }
}

#[test]
fn the_pairing_label_and_its_browser() {
    let v = v();
    let r = rig();
    let mut labels = 0;
    for c in v["codes"].as_array().unwrap() {
        // Read with the core's JSON reader: a label cut at 60 units may end in half a pair.
        let parsed = Jv::parse(c["parsed"].as_str().unwrap()).unwrap();
        let Some(label) = parsed.get("label") else { continue };
        let got = ask(&r, json!({ "q": "label", "bytes": c["labelBytes"] }));
        assert_eq!(got.as_str().unwrap(), label.text(), "the label of {}", c["code"]);
        labels += 1;
    }
    assert!(labels >= 8, "the labels were read");
    for b in v["browsers"].as_array().unwrap() {
        let got = ask(&r, json!({ "q": "browser", "label": serde_json::to_string(&b["label"]).unwrap() }));
        assert_eq!(got, b["browser"], "vaultDeviceBrowser({})", b["label"]);
    }
}
