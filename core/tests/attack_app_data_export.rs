//! Attacks on the data export (4457e): what `daten.json` must never carry, and
//! what it must always say.
//!
//! * No private key as any object's member, however deep, nor as a list's
//!   element (4457u); the identity keeps
//!   only its allowed fields, a cloud provider only its own (no tokens).
//! * The EUDI anchor's value never stands in the export; its omission is named.
//! * An omission is named only where its key lies on this device.
//! * Every way the server part fails leaves a named gap; only a real answer
//!   with its export leaves none.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "dataExport": { "q": q, "input": input.to_string() } })).unwrap()
}

fn collect(m: &AppModel, raws: Value) -> (String, Value) {
    let out = ask(m, "collect", json!({ "raws": raws, "prefixed": [], "exportDate": "d", "appVersion": "v" }));
    let text = out.as_str().unwrap().to_string();
    let v: Value = serde_json::from_str(&text).unwrap();
    (text, v)
}

#[test]
fn no_private_key_as_a_member_however_deep() {
    let m = rig();
    let identity = json!({ "deviceId": "D", "privateKeyJwk": { "kty": "EC", "d": "SECRET1" }, "signingPrivateKeyJwk": { "kty": "EC", "d": "SECRET2" }, "seed": "SECRET3" });
    let profile = json!({ "a": { "b": { "c": { "kty": "RSA", "q": "SECRET4" } } }, "pub": { "kty": "EC", "x": "ok" } });
    let providers = json!([{ "id": "c", "provider": "p", "config": { "refresh_token": "SECRET5", "access_token": "SECRET6" } }]);
    let (text, _) = collect(&m, json!([
        ["aregoland_identity", identity.to_string()],
        ["aregoland_profile", profile.to_string()],
        ["aregoland_cloud_index_providers", providers.to_string()],
    ]));
    for s in ["SECRET1", "SECRET2", "SECRET3", "SECRET4", "SECRET5", "SECRET6"] {
        assert!(!text.contains(s), "{s} reached the export");
    }
    assert!(text.contains("\"x\":\"ok\""), "a public key stays (the control)");
}

#[test]
fn the_anchor_never_stands_in_the_export_but_its_omission_is_named() {
    let m = rig();
    let (text, v) = collect(&m, json!([["aregoland_eudi_hash", "ANCHOR-VALUE"]]));
    assert!(!text.contains("ANCHOR-VALUE"));
    let keys: Vec<&str> = v["omissions"].as_array().unwrap().iter().map(|o| o["key"].as_str().unwrap()).collect();
    assert_eq!(keys, vec!["aregoland_eudi_hash"], "named, and only the one that lies here");
    assert!(v["omissions"][0]["reason"].as_str().unwrap().len() > 40, "with its sentence for people");
}

#[test]
fn nothing_held_names_no_omission() {
    let m = rig();
    let (_, v) = collect(&m, json!([]));
    assert!(v.get("omissions").is_none());
}

#[test]
fn every_failing_server_part_leaves_a_gap() {
    let m = rig();
    for stage in [json!({ "stage": "signFailed" }), json!({ "stage": "thrown" }), json!({ "stage": "answered", "ok": false, "status": 500, "hasExport": true }), json!({ "stage": "answered", "ok": true, "status": 200, "hasExport": false })] {
        let gap = ask(&m, "serverGap", stage.clone());
        assert_eq!(gap["category"], json!("server_konto"), "{stage}");
        assert!(gap["reason"].is_string(), "{stage}");
    }
    assert_eq!(ask(&m, "serverGap", json!({ "stage": "answered", "ok": true, "status": 200, "hasExport": true })), Value::Null, "the control");
}

#[test]
fn unknown_questions_are_refused() {
    let m = rig();
    assert!(m.query(Card::App, json!({ "dataExport": { "q": "nope" } })).is_err());
    assert!(m.query(Card::App, json!({ "dataExport": { "q": "plan", "x": 1 } })).is_err());
}

#[test]
fn a_private_key_in_a_list_never_reaches_the_export() {
    let m = rig();
    let held = json!({ "liste": [{ "kty": "oct", "k": "SECRET-K" }, { "kty": "RSA", "d": "SECRET-D", "p": "1" }, { "kty": "EC", "x": "pub" }, [{ "kty": "EC", "d": "SECRET-DEEP" }], 7] });
    let (text, _) = collect(&m, json!([["aregoland_profile", held.to_string()]]));
    for s in ["SECRET-K", "SECRET-D", "SECRET-DEEP"] {
        assert!(!text.contains(s), "{s} reached the export");
    }
    assert!(text.contains("\"x\":\"pub\""), "a public key in a list stays (the control)");
    let server = ask(&m, "strip", json!({ "value": [{ "kty": "oct", "k": "SERVER-K" }, { "a": 1 }] }));
    assert_eq!(server, json!("[{\"a\":1}]"), "the server part and the moment archive go through the same strip");
}
