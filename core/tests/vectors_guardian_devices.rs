//! A child's guardian devices (cover 4456, piece 4456ap), against the web
//! app's vectors (guardian-devices.json; writer
//! `scripts/native-shared/vectors/guardian-devices.ts`, written before the
//! four copies asked the core): the child's state (attested, keys), the
//! reports (listed, keys), the house scope (attested, ids) and the pulls (listed,
//! ids) — through the part `guardianRelay`, q `devices`, over the facts the web
//! read. One step differs on purpose: the reports' copy took a contact key
//! unchecked, and sealed for a key that was not the guardian's own; the core
//! takes only a key that certifies itself for its id (S17) and, for the
//! reports, holds such a device back by name (3642af).

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

#[test]
fn one_answer_for_the_four_copies_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-devices.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 60, "too few steps");
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let mut fixed = 0;
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("devices step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let (attested, keys, hold_back) = match op {
            "state" => (true, true, false),
            "relay" => (false, true, true),
            "scope" => (true, false, false),
            "current" => (false, false, false),
            _ => continue, // the world the web read
        };
        let ret = &step["ret"];
        let out = m
            .query(Card::Account, json!({ "guardianRelay": { "q": "devices", "guardians": ret["facts"].to_string(), "attested": attested, "keys": keys, "holdBack": hold_back } }))
            .unwrap_or_else(|e| panic!("{at}: {e}"));
        let out = if keys { serde_json::from_str(out.as_str().unwrap()).unwrap() } else { out };
        if op == "relay" && step["label"] == "a foreign contact key, no list" {
            // The fix: the web sealed for the contact key under the guardian's id;
            // it is not his own, so nothing is sealed for it — he is held back and
            // named (3642af), the entry does not go out half.
            let web = ret["out"].as_array().unwrap();
            assert_eq!(web.len(), 1, "{at}: the web took the foreign key");
            assert_eq!(out, json!([{ "deviceId": web[0]["deviceId"], "jwk": null }]), "{at}: held back, never sealed for");
            fixed += 1;
            continue;
        }
        assert_eq!(&out, &ret["out"], "{at}");
    }
    assert_eq!(fixed, 1, "the one step that differs on purpose");
}
