//! The PWv1 copy's key part against the web app's vectors
//! (cross-owner-crypto.json, 3835an card 10; writer
//! `scripts/native-shared/vectors/cross-owner-crypto.ts`, written before the
//! web ran it on the core). Every blob the web sealed opens through the
//! core's key and IV to its plaintext (the AES here stands in for the web's
//! WebCrypto); under another device id or another key it does not open; every
//! refusal reads as the web's did; names, magic and sizes give the same.

use std::sync::Arc;

use aregoland_core::crypto::{aes_gcm_decrypt, b64_decode};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn unhex(t: &str) -> Vec<u8> {
    (0..t.len()).step_by(2).map(|i| u8::from_str_radix(&t[i..i + 2], 16).unwrap()).collect()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The web's open: the core's key part, then AES-GCM; `Err` = what it threw.
fn open(m: &AppModel, my: &str, id: &str, blob: &[u8]) -> Result<Vec<u8>, String> {
    let head = &blob[..blob.len().min(81)];
    let r = m.query(Card::Cloud, json!({ "crossOwner": { "q": "open", "my": my, "deviceId": id, "head": hex(head), "len": blob.len() } })).unwrap();
    if let Some(t) = r["throws"].as_str() {
        return Err(format!("Error: {t}"));
    }
    aes_gcm_decrypt(&unhex(r["key"].as_str().unwrap()), &unhex(r["iv"].as_str().unwrap()), b"", &blob[81..])
        .map(|p| p.to_vec())
        .map_err(|_| "OperationError: The operation failed for an operation-specific reason".to_string())
}

fn recorded(v: &Value) -> Result<String, String> {
    match v.get("ok") {
        Some(t) => Ok(t.as_str().unwrap().to_string()),
        None => Err(v["throws"].as_str().unwrap().to_string()),
    }
}

#[test]
fn every_seal_name_and_refusal_as_the_web_did_it() {
    let p = format!("{}/../native/shared/generated/vectors/cross-owner-crypto.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let seals = v["seals"].as_array().unwrap();
    let key_of = |id: &str| seals.iter().find(|s| s["recipient"] == id).unwrap()["myKey"].as_str().unwrap().to_string();

    for s in seals {
        let (id, my) = (s["recipient"].as_str().unwrap(), s["myKey"].as_str().unwrap());
        let blob = unhex(s["blob"].as_str().unwrap());
        assert_eq!(open(&m, my, id, &blob).map(|p| hex(&p)), recorded(&s["opened"]), "open {id} {}", s["plain"]);
        assert_eq!(open(&m, my, &format!("{id}X"), &blob).map(|p| hex(&p)), recorded(&s["otherId"]), "other id {id}");
        let other = key_of(if id == "AC-DEV-A" { "AC-DEV-B" } else { "AC-DEV-A" });
        assert_eq!(open(&m, &other, id, &blob).map(|p| hex(&p)), recorded(&s["otherKey"]), "other key {id}");
        // The recipient's key is good for sealing.
        let ok = m.query(Card::Cloud, json!({ "crossOwner": { "q": "recipientOk", "recipient": s["recipientKey"] } })).unwrap();
        assert_eq!(ok, Value::Null, "{id}'s key refused");
    }
    for r in v["recipientRefusals"].as_array().unwrap() {
        let got = m.query(Card::Cloud, json!({ "crossOwner": { "q": "recipientOk", "recipient": r["key"] } })).unwrap();
        assert_eq!(format!("Error: {}", got.as_str().unwrap()), r["ret"]["throws"].as_str().unwrap(), "recipient {}", r["key"]);
    }
    for b in v["blobRefusals"].as_array().unwrap() {
        let blob = unhex(b["blob"].as_str().unwrap());
        assert_eq!(open(&m, b["key"].as_str().unwrap(), "AC-DEV-A", &blob).map(|p| hex(&p)), recorded(&b["ret"]), "blob {}", b["name"]);
    }
    let b_key = key_of("AC-DEV-B");
    for n in v["names"].as_array().unwrap() {
        let stored = n["stored"].as_str().unwrap();
        let blob = b64_decode(stored.strip_prefix("enc:pw1:").unwrap()).unwrap();
        let text = open(&m, &b_key, "AC-DEV-B", &blob).map(|p| String::from_utf8(p).unwrap());
        assert_eq!(text, recorded(&n["read"]), "name {stored}");
    }
    for n in v["plainNames"].as_array().unwrap() {
        assert_eq!(m.query(Card::Cloud, json!({ "crossOwner": { "q": "isSealedName", "stored": n["stored"] } })).unwrap(), n["isEncrypted"], "{n}");
    }
    for g in v["magic"].as_array().unwrap() {
        let first = &g["bytes"].as_str().unwrap()[..g["bytes"].as_str().unwrap().len().min(8)];
        assert_eq!(m.query(Card::Cloud, json!({ "crossOwner": { "q": "isPwcv1", "first": first } })).unwrap(), g["ret"], "{g}");
    }
    for s in v["sizes"].as_array().unwrap() {
        assert_eq!(m.query(Card::Cloud, json!({ "crossOwner": { "q": "plainSize", "n": s["n"] } })).unwrap(), s["ret"], "{s}");
    }
}
