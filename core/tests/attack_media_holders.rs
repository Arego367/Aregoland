//! Attacks on the media holder pot (3835bm, card 10). A sibling — or whoever
//! speaks in its place on the device mesh — hands buckets to this device.
//! The rules hold:
//!
//! * this device's own buckets are never taken from outside — not newer, not
//!   emptier: a sibling cannot make it forget or claim what it holds;
//! * a bucket claiming media that do not fall into it is refused whole, so a
//!   bucket cannot claim ids it would never be searched for;
//! * a device outside the account's roster is never named as a holder, nor is
//!   this device itself;
//! * an older bucket never overwrites a newer one.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) })
}

fn upsert(m: &mut AppModel, item: Value) -> Value {
    m.act(Card::Cloud, json!({ "holders": { "op": "upsert", "me": "ME", "item": item.to_string() } })).unwrap()
}

fn bucket(m: &AppModel, id: &str) -> Value {
    m.query(Card::Cloud, json!({ "holders": { "q": "bucketOf", "id": id } })).unwrap()
}

fn holders(m: &AppModel, id: &str, roster: &[&str]) -> Value {
    m.query(Card::Cloud, json!({ "holders": { "q": "holdersOf", "me": "ME", "id": id, "roster": roster } })).unwrap()
}

#[test]
fn an_own_bucket_is_never_taken_from_outside() {
    let mut m = model();
    m.act(Card::Cloud, json!({ "holders": { "op": "note", "me": "ME", "id": "cm-1", "held": true } })).unwrap();
    let b = bucket(&m, "cm-1");
    let back = upsert(&mut m, json!({ "deviceId": "ME", "bucket": b, "ids": [], "updatedAt": "2099-01-01T00:00:00.000Z" }));
    assert_eq!(back, false, "an own bucket was taken back");
    let state: Value = serde_json::from_str(m.query(Card::Cloud, json!({ "holders": { "q": "state" } })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(state[0]["ids"], json!(["cm-1"]), "this device forgot what it holds");
}

#[test]
fn a_bucket_with_media_outside_it_is_refused_whole() {
    let mut m = model();
    let b = bucket(&m, "cm-1");
    // `cm-2` falls into another bucket.
    assert_ne!(bucket(&m, "cm-2"), b);
    let r = upsert(&mut m, json!({ "deviceId": "A", "bucket": b, "ids": ["cm-1", "cm-2"], "updatedAt": "2026-10-21T12:00:00.000Z" }));
    assert_eq!(r, false);
    assert_eq!(holders(&m, "cm-1", &["A"]), json!([]), "a refused bucket still named a holder");
}

#[test]
fn only_roster_devices_and_never_this_one_are_named() {
    let mut m = model();
    let b = bucket(&m, "cm-1");
    for dev in ["A", "X"] {
        assert_eq!(upsert(&mut m, json!({ "deviceId": dev, "bucket": b, "ids": ["cm-1"], "updatedAt": "2026-10-21T12:00:00.000Z" })), true);
    }
    m.act(Card::Cloud, json!({ "holders": { "op": "note", "me": "ME", "id": "cm-1", "held": true } })).unwrap();
    assert_eq!(holders(&m, "cm-1", &["A", "ME"]), json!(["A"]));
    assert_eq!(holders(&m, "cm-1", &[]), json!([]), "an empty roster names somebody");
}

#[test]
fn an_older_bucket_never_overwrites_a_newer_one() {
    let mut m = model();
    let b = bucket(&m, "cm-1");
    assert_eq!(upsert(&mut m, json!({ "deviceId": "A", "bucket": b, "ids": ["cm-1"], "updatedAt": "2026-10-21T12:00:00.000Z" })), true);
    assert_eq!(upsert(&mut m, json!({ "deviceId": "A", "bucket": b, "ids": [], "updatedAt": "2026-10-21T11:59:59.999Z" })), false);
    assert_eq!(holders(&m, "cm-1", &["A"]), json!(["A"]));
}
