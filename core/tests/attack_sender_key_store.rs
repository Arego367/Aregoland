//! Attacks on the sender-key stores (4930g, `core/src/cards/app/sender_key_store.rs`).
//! A received key opens every message of its sender in its channel, so the
//! bar (1262) hands it out only while the sender may be read now: a sender a
//! tombstone proves removed gets nothing — not on reading (and its key is
//! dropped), not on arriving (forged comeback); a sender merely unknown is not
//! read either but keeps its key (a member whose join has not reached this
//! device yet); a key of no house is left alone; an own key's device list
//! follows only the key still current (replayed old key); long stores read in
//! bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    let store = Arc::new(MemoryStore::default());
    let houses = json!([{ "id": "h", "founderId": "A", "members": [{ "deviceId": "A", "role": "founder" }, { "deviceId": "B", "role": "member" }],
        "removedMembers": [{ "deviceId": "M", "removedAt": "2026-11-20T10:00:00.000Z" }], "channels": [{ "id": "ch", "isGlobal": true }], "rooms": [] }]);
    store.put(&LocalKey::known("aregoland_spaces").unwrap(), houses.to_string().as_bytes()).unwrap();
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "skstore": { "q": q, "a": a.to_string() } })).unwrap()
}

fn key(s: &str, ch: &str) -> Value {
    json!({ "senderDeviceId": s, "channelId": ch, "keyBase64": "K", "receivedAt": "x" })
}

#[test]
fn a_removed_sender_gets_nothing_and_loses_its_key() {
    let m = core();
    let store = json!({ "M": { "ch": key("M", "ch") }, "B": { "ch": key("B", "ch") } }).to_string();
    let got = ask(&m, "recvGet", json!({ "text": store, "sender": "M", "channel": "ch" }));
    assert_eq!(got["entry"], Value::Null);
    assert!(!got["text"].as_str().unwrap().contains("\"M\""), "the removed sender's key is dropped");
    assert_eq!(ask(&m, "recvSave", json!({ "text": null, "entry": key("M", "ch") })), Value::Null, "its fresh key is refused on arrival");
    let pruned = ask(&m, "recvPrune", json!({ "text": store }));
    assert_eq!(pruned["dropped"], json!(1));
}

#[test]
fn an_unknown_sender_is_not_read_but_keeps_its_key() {
    let m = core();
    let store = json!({ "U": { "ch": key("U", "ch") } }).to_string();
    let got = ask(&m, "recvGet", json!({ "text": store, "sender": "U", "channel": "ch" }));
    assert_eq!(got, json!({ "entry": null, "text": null }));
    assert_eq!(ask(&m, "recvPrune", json!({ "text": store }))["dropped"], json!(0));
    assert!(ask(&m, "recvSave", json!({ "text": null, "entry": key("U", "ch") })).is_string(), "kept until its join arrives");
    let call = json!({ "M": { "call:group:1": key("M", "call:group:1") } }).to_string();
    assert!(ask(&m, "recvGet", json!({ "text": call, "sender": "M", "channel": "call:group:1" }))["entry"].is_string(), "a key of no house is no house's business");
}

#[test]
fn a_replayed_old_key_never_takes_the_new_list() {
    let m = core();
    let own = json!({ "ch": { "channelId": "ch", "keyBase64": "NEW", "generatedAt": "x", "sharedWith": ["B"] } }).to_string();
    assert_eq!(ask(&m, "ownShared", json!({ "text": own, "channel": "ch", "key": "OLD", "devices": ["M"] })), Value::Null);
    let next = ask(&m, "ownShared", json!({ "text": own, "channel": "ch", "key": "NEW", "devices": ["C", "", "B"] }));
    assert!(next.as_str().unwrap().contains(r#""sharedWith":["B","C"]"#), "{next}");
}

#[test]
fn long_stores_in_bounded_time() {
    let m = core();
    let mut map = serde_json::Map::new();
    for i in 0..3000 {
        map.insert(format!("S{i}"), json!({ "ch": key(&format!("S{i}"), "ch") }));
    }
    let store = Value::Object(map).to_string();
    let t = Instant::now();
    assert_eq!(ask(&m, "recvPrune", json!({ "text": store }))["dropped"], json!(0));
    let members: Vec<String> = (0..3000).map(|i| format!("S{i}")).collect();
    let own = json!({ "ch": { "channelId": "ch", "keyBase64": "A" } }).to_string();
    assert_eq!(ask(&m, "ready", json!({ "own": own, "text": store, "channel": "ch", "me": "S0", "members": members })), json!(true));
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}
