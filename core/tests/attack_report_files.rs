//! Attacks on the files of a kept report (4457af): what the evidence files
//! must hold whatever the report holds.
//!
//! * `echtheit.txt` never claims a confirmation that is not there, and the
//!   signed string always names the very device and fingerprint.
//! * `pruefwert.json` never carries a fingerprint or a signer without a proof.
//! * Quotes, line breaks and lone surrogates in a report keep both JSON
//!   files valid JSON that reads back to the same values.
//! * A medium's name never leaves `medien/`, whatever its file name says.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn files(m: &AppModel, input: Value) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "share", "op": "files", "input": input.to_string() } })).unwrap()
}

fn rep(over: Value) -> Value {
    let mut r = json!({ "id": "r", "savedAt": 0, "sentAt": null, "target": { "kind": "message", "name": "N", "alId": null }, "reasons": [], "note": "", "reporter": { "alId": "AL-1", "deviceId": "D" }, "device": "", "messages": [] });
    for (k, v) in over.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

#[test]
fn no_confirmation_is_claimed_that_is_not_there() {
    let m = rig();
    let pending = files(&m, json!({ "report": rep(json!({ "proof": { "fingerprint": "F1", "deviceId": "DEV", "signature": "S", "confirmedAt": null, "confirmedAlId": "AL-9" } })), "canonical": "c" }));
    let t = pending["proofText"].as_str().unwrap();
    assert!(t.contains("Bestätigt von Aregoland: noch nicht"), "{t}");
    assert!(t.contains("Unterschrieben: aregoland/report-proof/v1|DEV|F1"), "{t}");
    let none = files(&m, json!({ "report": rep(json!({})), "canonical": "c" }));
    assert_eq!(none["proofText"], json!("Kein Prüfwert.\n"));
}

#[test]
fn no_fingerprint_or_signer_without_a_proof() {
    let m = rig();
    let r = files(&m, json!({ "report": rep(json!({ "proof": null })), "canonical": "c" }));
    let j: Value = serde_json::from_str(r["json"]["text"].as_str().unwrap()).unwrap();
    assert_eq!(j["fingerprint"], json!(null));
    assert_eq!(j["signed"], json!(null));
    assert_eq!(j["confirmed_at"], json!(null));
}

#[test]
fn the_json_files_stay_valid_whatever_the_report_says() {
    let m = rig();
    let nasty = "a\"b\\c\n}\u{2028},\t\u{0}";
    let chat = files(&m, json!({ "report": rep(json!({ "note": nasty })), "canonical": nasty }));
    let j: Value = serde_json::from_str(chat["json"]["text"].as_str().unwrap()).unwrap();
    assert_eq!(j["canonical"], json!(nasty));
    let page = json!({ "report": { "snapshot": { "house": nasty, "data": { "x": [nasty, { "y": [] }, {}] } } }, "nodeOk": null });
    let p = files(&m, json!({ "report": rep(json!({ "page": page })), "fingerprint": "f" }));
    let j: Value = serde_json::from_str(p["json"]["text"].as_str().unwrap()).unwrap();
    assert_eq!(j["report"], page["report"]);
    // A lone surrogate is written escaped (as `JSON.stringify` does), never as a broken byte.
    let lone = m.query(Card::App, json!({ "reports": { "q": "share", "op": "files", "input": r#"{"report":{"savedAt":0,"page":{"report":{"x":"\ud800"}}},"fingerprint":"f"}"# } })).unwrap();
    assert!(lone["json"]["text"].as_str().unwrap().contains("\\ud800"));
}

#[test]
fn a_medium_never_leaves_its_folder() {
    let m = rig();
    let msgs: Vec<Value> = ["../../evil.exe", "/etc/passwd", "a/b.png", "..", "x.tar.gz"].iter().enumerate().map(|(n, f)| json!({ "mine": false, "name": "P", "at": 0, "kind": "file", "text": "", "media": { "n": n + 1, "mime": "", "fileName": f } })).collect();
    let r = files(&m, json!({ "report": rep(json!({ "messages": msgs })), "canonical": "c" }));
    for x in r["media"].as_array().unwrap() {
        let name = x["name"].as_str().unwrap();
        let rest = name.strip_prefix("medien/").unwrap();
        assert!(!rest.contains('/') && !rest.starts_with('.'), "{name}");
    }
}
