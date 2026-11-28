//! Attacks on who may ring the locked device (4932e,
//! `core/src/cards/app/ring_gate.rs`). A blocked contact never rings it,
//! whether as a contact, a profile's contact or a group member (550q); a
//! group that is not really mine never opens its rooms, and a member never
//! rings from my own device (3509p); a group room never admits a direct call
//! (only a group ring); without an own device id nothing is allowed; with
//! strangers closed a room nobody named stays shut and an empty room never
//! passes; malformed questions are refused, never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "ringgate": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

fn text(m: &AppModel, q: &str, a: Value) -> Value {
    serde_json::from_str(ask(m, q, a).as_str().unwrap()).unwrap()
}

#[test]
fn a_blocked_person_never_rings() {
    let m = core();
    let p = text(&m, "pairs", json!({ "me": "me", "contacts": [{ "deviceId": "b", "blocked": true }, { "deviceId": "ok", "blocked": false }], "identities": [{ "deviceId": "b", "blocked": true, "own": "p" }] }));
    assert_eq!(p, json!([["me", "ok"]]));
    let g = text(&m, "groupPairs", json!({ "me": "me", "groups": [{ "own": "me", "mine": true, "members": [{ "deviceId": "b", "blocked": 1 }, { "deviceId": "ok", "blocked": false }] }] }));
    assert_eq!(g, json!([["me", "ok"]]), "a truthy block mark is a block");
}

#[test]
fn only_my_groups_open_rooms_and_never_to_myself() {
    let m = core();
    let g = text(&m, "groupPairs", json!({ "me": "me", "groups": [
        { "own": "me", "mine": false, "members": [{ "deviceId": "x" }] },
        { "own": "me", "mine": "yes", "members": [{ "deviceId": "me" }, { "deviceId": "y" }] },
        { "own": "k", "mine": true, "members": [{ "deviceId": "k" }, { "deviceId": "me" }] },
    ] }));
    assert_eq!(g, json!([["me", "y"], ["k", "me"]]));
    assert_eq!(text(&m, "owners", json!({ "me": "me", "kreis": [null, "k", ""] })), json!(["me", "k", ""]), "only a missing profile device falls back to mine");
}

#[test]
fn a_group_room_never_admits_a_direct_call() {
    let m = core();
    let a = |room: Value, group: Value| ask(&m, "allowed", json!({ "strangers": false, "room": room, "groupRing": group, "rooms": ["r1"], "groupRooms": ["g1"] }));
    assert_eq!(a(json!("g1"), json!(false)), json!(false));
    assert_eq!(a(json!("g1"), json!(true)), json!(true));
    assert_eq!(a(json!("r1"), json!(false)), json!(true));
    assert_eq!(a(json!("nobody"), json!(true)), json!(false));
    assert_eq!(a(json!(""), json!(true)), json!(false));
    assert_eq!(a(json!(["r1"]), json!(false)), json!(false), "a list is no room");
    assert_eq!(ask(&m, "allowed", json!({ "strangers": true, "room": "", "groupRing": false, "rooms": [], "groupRooms": [] })), json!(true), "strangers open: everything");
}

#[test]
fn without_an_own_device_nothing_is_allowed() {
    let m = core();
    for me in [json!(null), json!(""), json!(0)] {
        assert_eq!(text(&m, "pairs", json!({ "me": me, "contacts": [{ "deviceId": "c" }], "identities": [{ "deviceId": "c", "own": "p" }] })), json!([]), "{me}");
        assert_eq!(text(&m, "groupPairs", json!({ "me": me, "groups": [{ "own": "k", "mine": true, "members": [{ "deviceId": "c" }] }] })), json!([]), "{me}");
    }
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [("pairs", json!({ "me": "me" })), ("groupPairs", json!({ "me": "me", "groups": {} })), ("payload", json!({ "rooms": [] })), ("allowed", json!({ "room": "r" })), ("owners", json!({ "me": "me" })), ("nope", json!({}))] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "ringgate": { "q": "pairs", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "ringgate": { "q": "pairs", "a": "{}", "x": 1 } })).is_err());
}
