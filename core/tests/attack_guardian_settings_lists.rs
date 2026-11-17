//! Attacks on card 2's guardian settings rules (cover 4456, piece 4456at): a
//! write the store refused is never reported as applied nor recorded as the
//! guardian's lock; no fact makes a non-child locked; the switches a guardian
//! sends cannot add more than they carry; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn q(m: &AppModel, part: &str, b: Value) -> Value {
    m.query(Card::Account, json!({ part: b })).unwrap()
}

#[test]
fn a_refused_write_is_never_applied_nor_recorded() {
    let m = rig();
    for last in [json!("quota"), Value::Null] {
        let mut b = json!({ "q": "settle", "result": json!({ "applied": true, "changed": true }).to_string(), "rejected": true });
        if !last.is_null() {
            b["last"] = last.clone();
        }
        let out = q(&m, "guardianApply", b);
        assert_eq!(out["record"], json!(false), "{last}");
        let r: Value = serde_json::from_str(out["result"].as_str().unwrap()).unwrap();
        assert_eq!(r["applied"], json!(false));
        assert!(r["refused"].is_string(), "the refusal is named");
    }
}

#[test]
fn no_fact_makes_a_non_child_locked() {
    let m = rig();
    let raw = json!({ "child": false, "self": true, "locked": true, "quiet": { "enabled": true, "windows": [1] }, "hidden": 9, "fskMethod": "parent" });
    let f = q(&m, "guardianLock", json!({ "q": "factsOf", "raw": raw }));
    assert_eq!(f, json!({ "child": false, "self": false, "locked": false, "quietSet": false, "hidden": false, "fskParent": false }));
    let f = q(&m, "guardianLock", json!({ "q": "factsOf", "raw": { "child": true, "self": false, "locked": false, "quiet": { "enabled": "yes", "windows": [] }, "hidden": 0, "fskMethod": "Parent" } }));
    assert_eq!((f["quietSet"].clone(), f["fskParent"].clone()), (json!(false), json!(false)), "only a real switch and exactly the guardian's level");
}

#[test]
fn the_switches_add_nothing_they_do_not_carry() {
    let m = rig();
    let out = q(&m, "guardianApply", json!({ "q": "mergeNotif", "current": "{\"family\":false}", "switches": "{\"push\":true}" }));
    assert_eq!(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap(), json!({ "family": false, "push": true }));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for (part, b) in [
        ("guardianApply", json!({ "q": "settle", "result": "{", "rejected": false })),
        ("guardianApply", json!({ "q": "settle", "result": "{}", "rejected": "yes" })),
        ("guardianApply", json!({ "q": "mergeNotif", "current": "x", "switches": "{}" })),
        ("guardianApply", json!({ "q": "factNames" })),
        ("guardianApply", json!({ "q": "lists", "more": 1 })),
        ("guardianLock", json!({ "q": "factsOf", "raw": { "child": "true" } })),
        ("guardianLock", json!({ "q": "factsOf", "raw": { "child": true, "self": false, "locked": false, "hidden": 0 } })),
    ] {
        assert!(m.query(Card::Account, json!({ part: b.clone() })).is_err(), "{b}");
    }
}
