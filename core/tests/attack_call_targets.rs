//! Attacks on which devices of a contact ring (4932d,
//! `core/src/cards/app/call_targets.rs`). The anchor — the device the person
//! called — always rings and always first, whatever the lists say (S12);
//! a list never makes this device ring itself, never adds an empty id and
//! never adds a device twice, however often it is named (replayed); in the
//! wide set a roster entry is a main device only with `isMain: true`
//! (forged marks stay plain); a contact's id can never pull a stranger into
//! the pair room of another — every room is the sorted pair of this device
//! and the target; a long list reads in bounded time; malformed questions
//! are refused, never a panic.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "calltargets": { "q": "collect", "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn targets(m: &AppModel, a: Value) -> Vec<Value> {
    serde_json::from_str(try_ask(m, a).unwrap().as_str().unwrap()).unwrap()
}

#[test]
fn the_anchor_always_rings_first() {
    let m = core();
    let t = targets(&m, json!({ "me": "me", "contact": "c", "wide": false, "listed": [{ "deviceId": "x", "isMain": true }, { "deviceId": "c", "isMain": true }], "person": [{ "deviceId": "y", "isMain": true }], "guardians": ["g"] }));
    let ids: Vec<&str> = t.iter().map(|x| x["deviceId"].as_str().unwrap()).collect();
    assert_eq!(ids, ["c", "x", "y", "g"]);
    assert_eq!(t[0]["isKnown"], json!(true));
    assert_eq!(t[0]["isMain"], json!(false), "a later list saying main never changes the anchor");
    assert!(t[1..].iter().all(|x| x["isKnown"] == json!(false)));
    let alone = targets(&m, json!({ "me": "me", "contact": "c", "wide": true, "listed": [], "person": [], "guardians": [] }));
    assert_eq!(alone.len(), 1, "with no list the anchor alone");
}

#[test]
fn lists_never_add_me_empties_or_twins() {
    let m = core();
    let many: Vec<Value> = (0..200).map(|i| json!({ "deviceId": if i % 2 == 0 { "dup" } else { "me" }, "isMain": true })).collect();
    let t = targets(&m, json!({ "me": "me", "contact": "c", "wide": false, "listed": many, "person": [{ "deviceId": "" }, { "deviceId": null }, { "deviceId": 0 }, { "deviceId": false }, {}], "guardians": ["me", "", "dup", "c"] }));
    let ids: Vec<&str> = t.iter().map(|x| x["deviceId"].as_str().unwrap()).collect();
    assert_eq!(ids, ["c", "dup"]);
    assert!(targets(&m, json!({ "me": "me", "contact": "me", "wide": false, "listed": [], "person": [], "guardians": [] })).is_empty(), "never myself");
    assert!(targets(&m, json!({ "me": "me", "contact": "", "wide": false, "listed": [], "person": [], "guardians": [] })).is_empty(), "never an empty anchor");
}

#[test]
fn a_forged_main_mark_stays_plain_in_the_wide_set() {
    let m = core();
    let roster = json!([{ "deviceId": "a", "isMain": "true" }, { "deviceId": "b", "isMain": 1 }, { "deviceId": "c2", "isMain": true }, { "deviceId": "" , "isMain": true }, null, { "isMain": true }]);
    let t = targets(&m, json!({ "me": "me", "contact": "c", "wide": true, "listed": roster, "person": [], "guardians": [] }));
    let marks: Vec<(String, Value)> = t.iter().map(|x| (x["deviceId"].as_str().unwrap().to_string(), x["isMain"].clone())).collect();
    assert_eq!(marks, [("c".into(), json!(false)), ("a".into(), json!(false)), ("b".into(), json!(false)), ("c2".into(), json!(true))]);
}

#[test]
fn every_room_is_the_sorted_pair() {
    let m = core();
    let t = targets(&m, json!({ "me": "m5", "contact": "z", "wide": false, "listed": [{ "deviceId": "a" }, { "deviceId": "m5:x" }, { "deviceId": "M" }], "person": [], "guardians": [] }));
    let rooms: Vec<&str> = t.iter().map(|x| x["roomId"].as_str().unwrap()).collect();
    assert_eq!(rooms, ["m5:z", "a:m5", "m5:m5:x", "M:m5"]);
}

#[test]
fn a_long_list_reads_in_bounded_time() {
    let m = core();
    let listed: Vec<Value> = (0..5_000).map(|i| json!({ "deviceId": format!("d{i}"), "isMain": false })).collect();
    let t0 = Instant::now();
    assert_eq!(targets(&m, json!({ "me": "me", "contact": "c", "wide": false, "listed": listed, "person": [], "guardians": [] })).len(), 5_001);
    assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for a in [json!({ "me": "me", "contact": "c" }), json!({ "me": "me", "contact": "c", "listed": {}, "person": [], "guardians": [] }), json!({ "me": "me", "contact": "c", "listed": [], "person": [], "guardians": "g" })] {
        assert!(try_ask(&m, a.clone()).is_err(), "{a}");
    }
    assert!(m.query(Card::App, json!({ "calltargets": { "q": "nope", "a": "{}" } })).is_err());
    assert!(m.query(Card::App, json!({ "calltargets": { "q": "collect", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "calltargets": { "q": "collect", "a": "{}", "x": 1 } })).is_err());
}
