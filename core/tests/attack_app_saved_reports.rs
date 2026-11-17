//! Attacks on the saved-report records (4457d): what a kept report must hold
//! whatever the items, a change or our answer say.
//!
//! * A kept message carries only the record's own members — nothing of what
//!   the web describes an item with (`hasBlob`, `blobType`, `size`), nothing
//!   an item smuggles in.
//! * An amendment never hands out a media number twice: added originals come
//!   after every number the report ever kept, the kept ones keep theirs.
//! * A proof once kept is never replaced by a new signature.
//! * A copy whose fingerprint changed never reads as confirmed, whatever our
//!   server answers.
//! * A kept page report never counts „copyright" among its reasons.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "saved", "op": op, "input": input.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

fn item(kind: &str, has_blob: bool) -> Value {
    json!({ "mine": false, "name": "Pia", "deviceId": "P", "at": 1, "kind": kind, "text": "t", "reported": false, "mime": "", "hasBlob": has_blob, "blobType": "image/png", "size": 9, "evil": "x", "blob": "bytes" })
}

#[test]
fn a_kept_message_carries_only_its_own_members() {
    let m = rig();
    let out = ask(&m, "new", json!({ "target": { "kind": "person", "name": "Pia" }, "targetAlId": null, "reasons": [], "note": "", "items": [item("image", true), item("text", false)], "alIds": [null, null], "reporter": { "alId": null, "deviceId": null }, "device": "x", "id": "R", "now": 1 }));
    let rep = parse(&out["report"]);
    let allowed = ["mine", "name", "deviceId", "alId", "at", "kind", "text", "reported", "media", "missing"];
    for msg in rep["messages"].as_array().unwrap() {
        for k in msg.as_object().unwrap().keys() {
            assert!(allowed.contains(&k.as_str()), "member {k} leaked into the kept record");
        }
    }
    assert_eq!(rep["messages"][0]["media"], json!({ "n": 1, "mime": "image/png", "fileName": null, "size": 9 }));
}

#[test]
fn an_amendment_never_hands_out_a_media_number_twice() {
    let m = rig();
    let before = json!({ "id": "R", "reporter": { "alId": "A" }, "messages": [
        { "at": 1, "kind": "image", "media": { "n": 1 } }, { "at": 2, "kind": "image", "media": { "n": 7 } }, { "at": 3, "kind": "text", "media": null }
    ] });
    let plan = ask(&m, "amendPlan", json!({ "id": "R", "before": before, "add": [item("image", true), item("file", true)], "alIds": [null, null] }));
    let ns: Vec<f64> = plan["media"].as_array().unwrap().iter().map(|r| r["n"].as_f64().unwrap()).collect();
    assert_eq!(ns, vec![8.0, 9.0], "after the highest kept number, even past a dropped one");
    let next = ask(&m, "amendApply", json!({ "report": before, "added": parse(&plan["added"]), "keep": [false, true, true], "reasons": [], "note": "", "now": 5 }));
    assert_eq!(next["dropped"], json!([1]));
    let kept = parse(&next["next"]);
    let ns: Vec<Value> = kept["messages"].as_array().unwrap().iter().map(|m| m["media"]["n"].clone()).collect();
    assert_eq!(ns, vec![json!(8), json!(9), json!(7), Value::Null], "in time order; a kept original keeps its number");
    assert_eq!(kept["proof"], Value::Null, "the proof is taken anew");
}

#[test]
fn a_kept_proof_is_never_replaced() {
    let m = rig();
    let rep = json!({ "id": "R", "proof": { "fingerprint": "old", "deviceId": "D", "signature": "S1", "confirmedAt": 5, "confirmedAlId": "A" } });
    let out = parse(&ask(&m, "proofFresh", json!({ "report": rep, "signed": { "fingerprint": "new", "deviceId": "D", "signature": "S2" } })));
    assert_eq!(out["proof"]["signature"], json!("S1"));
    assert_eq!(ask(&m, "needsProof", json!({ "report": rep })), json!(false));
    assert_eq!(ask(&m, "needsConfirm", json!({ "proof": rep["proof"] })), json!(false));
}

#[test]
fn a_changed_copy_never_reads_as_confirmed() {
    let m = rig();
    let ok = json!({ "proof": { "confirmedAt": 1, "alId": "A" } });
    assert_eq!(ask(&m, "check", json!({ "hasProof": true, "same": false, "evidence": ok })), json!({ "state": "changed" }));
    assert_eq!(ask(&m, "check", json!({ "hasProof": false, "same": true, "evidence": ok })), json!({ "state": "unknown" }));
    assert_eq!(ask(&m, "check", json!({ "hasProof": true, "same": true, "evidence": ok }))["state"], json!("ok"), "the control");
}

#[test]
fn a_page_report_never_counts_copyright() {
    let m = rig();
    let r = json!({ "snapshot": { "house": "H", "data": {} }, "reasons": ["copyright", "copyright", "spam"], "note": " n " });
    let rep = parse(&ask(&m, "page", json!({ "report": r, "nodeOk": null, "reporter": {}, "device": "d", "id": "P", "now": 1 })));
    assert_eq!(rep["reasons"], json!(["spam"]));
    assert_eq!(rep["page"]["report"]["reasons"], json!(["copyright", "copyright", "spam"]), "the page itself stays as it came");
}

#[test]
fn unknown_questions_are_refused() {
    let m = rig();
    assert!(m.query(Card::App, json!({ "reports": { "q": "saved", "op": "nope", "input": "{}" } })).is_err());
    assert!(m.query(Card::App, json!({ "reports": { "q": "saved", "op": "sort", "input": "{}", "x": 1 } })).is_err());
}
