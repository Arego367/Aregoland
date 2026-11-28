//! Attacks on the call log's rules (4932c, `core/src/cards/app/call_log.rs`).
//! A stored log that grew by a foreign hand never grows the store: at most
//! 500 entries are written, and no picture rides along, however many stood
//! there (oversized); a forged entry without the call log's shape never
//! reaches the list (forged); removing one contact never takes another's
//! entries, nor a look-alike id's (foreign); a seen time is only a finite
//! number of the contact's own member — never a text, a list or a member of
//! the prototype (`constructor`, `__proto__`); malformed questions are
//! refused, never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "calllog": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

fn entry(i: usize, contact: &str) -> Value {
    json!({ "id": format!("e{i}"), "contactId": contact, "contactName": "A", "callType": "audio", "direction": "missed", "timestamp": i, "durationSeconds": null, "contactAvatar": "data:image/png;base64,".to_string() + &"A".repeat(1000) })
}

fn written(v: Value) -> Vec<Value> {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn a_grown_log_never_grows_the_store() {
    let m = core();
    let raw = Value::Array((0..5_000).map(|i| entry(i, "k")).collect()).to_string();
    let log = written(ask(&m, "add", json!({ "raw": raw, "entry": entry(9_999, "k") })));
    assert_eq!(log.len(), 500);
    assert_eq!(log[0]["id"], "e9999", "the new entry first");
    assert!(log.iter().all(|e| e.get("contactAvatar").is_none()), "no picture is written");
    let trimmed = written(ask(&m, "trim", json!({ "log": Value::Array(log).to_string() })));
    assert_eq!(trimmed.len(), 100);
}

#[test]
fn a_forged_entry_never_reaches_the_list() {
    let m = core();
    let good = entry(1, "k");
    let mut forged = Vec::new();
    for (k, v) in [("id", json!(1)), ("contactId", json!(["k"])), ("timestamp", json!("1")), ("callType", json!("screen")), ("callType", json!("AUDIO")), ("direction", json!("outgoing "))] {
        let mut e = good.clone();
        e[k] = v;
        forged.push(e);
    }
    let mut missing = good.clone();
    missing.as_object_mut().unwrap().remove("direction");
    forged.push(missing);
    forged.extend([json!(null), json!("e1"), json!([good.clone()])]);
    let mut all = forged.clone();
    all.push(good);
    let valid = ask(&m, "valid", json!({ "raw": Value::Array(all).to_string() }));
    assert_eq!(valid, json!([forged.len()]), "only the well-formed one");
    for raw in [json!(null), json!(""), json!("{\"0\":{}}"), json!("[{"), json!(5)] {
        assert_eq!(ask(&m, "valid", json!({ "raw": raw })), json!([]), "{raw}: no list, no entries");
    }
}

#[test]
fn removing_one_contact_never_takes_another() {
    let m = core();
    let raw = Value::Array(vec![entry(1, "k1"), entry(2, "k10"), entry(3, "K1"), entry(4, "k1 "), entry(5, "k1")]).to_string();
    let left = written(ask(&m, "remove", json!({ "raw": raw, "contactId": "k1" })));
    let ids: Vec<&str> = left.iter().map(|e| e["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["e2", "e3", "e4"]);
    assert_eq!(ask(&m, "remove", json!({ "raw": raw, "contactId": 1 })), json!(null), "a number never equals a text id");
    assert_eq!(ask(&m, "remove", json!({ "raw": raw, "contactId": "k9" })), json!(null), "nothing to remove, nothing written");
}

#[test]
fn a_seen_time_is_only_a_finite_own_number() {
    let m = core();
    let raw = "{\"k1\":\"9\",\"k2\":[9],\"k3\":true,\"k4\":1e999,\"k5\":-1e999,\"__proto__\":9,\"k6\":7}";
    for k in ["k1", "k2", "k3", "k4", "k5", "__proto__", "constructor", "toString", "hasOwnProperty", "k9"] {
        assert_eq!(ask(&m, "seenAt", json!({ "raw": raw, "contactId": k })), json!(0), "{k}");
    }
    assert_eq!(ask(&m, "seenAt", json!({ "raw": raw, "contactId": "k6" })), json!(7));
    let marked: Value = serde_json::from_str(ask(&m, "seenMark", json!({ "raw": raw, "contactId": "__proto__", "now": 5 })).as_str().unwrap()).unwrap();
    assert_eq!(marked, json!({ "k6": 7 }), "the proto key is never written, the garbage goes");
    assert_eq!(ask(&m, "seenClear", json!({ "raw": raw, "contactId": "constructor" })), json!(null), "no own member, nothing written");
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("add", json!({ "raw": "[]" })),
        ("add", json!({ "raw": "[]", "entry": [] })),
        ("trim", json!({ "log": "{}" })),
        ("trim", json!({ "log": [] })),
        ("chatLine", json!({ "p": null })),
        ("seenMark", json!({ "raw": "{}", "contactId": "k", "now": "5" })),
        ("nope", json!({})),
    ] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "calllog": { "q": "valid", "a": "[]" } })).is_err(), "arguments no object");
    assert!(m.query(Card::App, json!({ "calllog": { "q": "valid", "a": "{}", "x": 1 } })).is_err(), "an unknown member");
}
