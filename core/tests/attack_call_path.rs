//! Attacks on the call path rules (5462, `core/src/cards/app/call_path.rs`).
//! A call never starts relay-only without relay credentials (it would have
//! no candidate at all); the switch off always starts with all types; a
//! direct chat line never forces the relay; only the exact word `off` turns
//! the relay start off; a pair the report does not name or mark is never
//! taken for the chosen one, nor one whose candidates are missing; the
//! answer never carries an address; malformed questions are refused, never
//! a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callpath": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn never_relay_only_without_a_relay() {
    let m = core();
    for servers in [json!([]), json!([{ "urls": "stun:x" }]), json!([{ "urls": "turn:x", "username": "u" }]), json!([{ "urls": "turn:x", "username": "u", "credential": "" }])] {
        let a = ask(&m, "start", json!({ "servers": servers, "chatLineDirect": false, "relayStart": true }));
        assert_eq!(a["policy"], json!("all"), "{servers}");
    }
    let turn = json!([{ "urls": "turn:x", "username": "u", "credential": "p" }]);
    assert_eq!(ask(&m, "start", json!({ "servers": turn, "chatLineDirect": false, "relayStart": false }))["policy"], json!("all"), "switch off");
    assert_eq!(ask(&m, "start", json!({ "servers": turn, "chatLineDirect": true, "relayStart": true }))["policy"], json!("all"), "chat line direct");
    assert_eq!(ask(&m, "start", json!({ "servers": turn, "chatLineDirect": false }))["policy"], json!("relay"), "missing switch = on");
}

#[test]
fn only_off_turns_the_relay_start_off() {
    let m = core();
    assert_eq!(ask(&m, "relayStartOn", json!({ "raw": "off" })), json!(false));
    for raw in [json!(null), json!(""), json!("OFF"), json!("on"), json!(0), json!(false)] {
        assert_eq!(ask(&m, "relayStartOn", json!({ "raw": raw })), json!(true), "{raw}");
    }
}

#[test]
fn an_unnamed_pair_is_never_chosen_and_no_address_leaves() {
    let m = core();
    let l = json!(["L", { "type": "local-candidate", "candidateType": "host", "protocol": "udp", "address": "192.0.2.1" }]);
    let r = json!(["R", { "type": "remote-candidate", "candidateType": "srflx", "address": "198.51.100.2" }]);
    let route = |p: Value| ask(&m, "route", json!({ "stats": [l.clone(), r.clone(), ["P", p]] }));
    assert_eq!(route(json!({ "type": "candidate-pair", "state": "succeeded", "localCandidateId": "L", "remoteCandidateId": "R" })), Value::Null, "not marked");
    assert_eq!(route(json!({ "type": "candidate-pair", "state": "failed", "selected": true, "localCandidateId": "L", "remoteCandidateId": "R" })), Value::Null, "not succeeded");
    assert_eq!(route(json!({ "type": "candidate-pair", "state": "succeeded", "selected": true, "localCandidateId": "L", "remoteCandidateId": "X" })), Value::Null, "remote gone");
    let ok = route(json!({ "type": "candidate-pair", "state": "succeeded", "selected": true, "localCandidateId": "L", "remoteCandidateId": "R" }));
    assert_eq!(ok, json!({ "local": "host", "remote": "srflx", "protocol": "udp", "rtt": null }));
    assert!(!ok.to_string().contains("192.0.2") && !ok.to_string().contains("198.51"), "never an address");
    assert_eq!(ask(&m, "relayed", json!({ "route": ok })), json!(false));
    assert_eq!(ask(&m, "relayed", json!({ "route": { "local": "host", "remote": "relay" } })), json!(true));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    assert!(try_ask(&m, "nope", json!({})).is_err());
    assert!(try_ask(&m, "hasRelay", json!({})).is_err(), "no server list");
    assert!(try_ask(&m, "route", json!({ "stats": {} })).is_err(), "stats no list");
    assert!(try_ask(&m, "route", json!({ "stats": [[1, {}]] })).is_err(), "id no text");
    assert!(m.query(Card::App, json!({ "callpath": { "q": "hasRelay", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "callpath": { "q": "hasRelay", "a": "{\"servers\":[]}", "x": 1 } })).is_err());
}
