//! Attacks on the live line's call gate (4931g, `core/src/cards/app/call_gate.rs`).
//! An offer on the unproven ECDH line never rings and never burns its nonce
//! (the resend after the session gets through); a replayed signal with a
//! seen nonce is a twin; a peer the calls rule refuses is dropped before
//! any other check, while a lookup that throws never blocks; no call signal
//! ever leaves over the ECDH line; the nonce window and the note window stay
//! bounded; a relay copy's lost note quiets after three; long frames in
//! bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "callgate": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn an_unproven_offer_never_rings_and_keeps_its_nonce() {
    let m = core();
    let p = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "offer", "session": false, "nonce": "n", "f": { "dropFrom": false } }));
    assert_eq!(p, json!({ "v": "unproven" }), "no seen-check asked: the nonce is not burnt");
    let p = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "offer", "session": true, "nonce": "n", "f": { "dropFrom": false, "seen": false, "size": 0 } }));
    assert_eq!(p["v"], json!("deliver"));
}

#[test]
fn a_replayed_or_refused_signal_never_rings() {
    let m = core();
    let twin = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "ice", "session": true, "nonce": "n", "f": { "dropFrom": false, "seen": true, "size": 1 } }));
    assert_eq!(twin["v"], json!("twin"));
    let refused = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "answer", "session": true, "nonce": "n", "f": { "dropFrom": true } }));
    assert_eq!(refused["v"], json!("drop"));
    let asked = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "answer", "session": true, "nonce": "n", "f": {} }));
    assert_eq!(asked, json!({ "need": ["dropFrom"], "peer": "P" }), "the calls rule is asked first");
    let threw = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "answer", "session": true, "f": { "threw": true } }));
    assert_eq!(threw["v"], json!("deliver"), "a lookup that throws never blocks");
}

#[test]
fn no_call_signal_leaves_over_the_unproven_line() {
    let m = core();
    assert_eq!(ask(&m, "sendWay", json!({ "session": false, "key": true })), json!("ecdh"));
    assert_eq!(ask(&m, "sendWay", json!({ "session": true, "key": true })), json!("signal"));
    assert_eq!(ask(&m, "sendDone", json!({ "relayed": false, "direct": false }))["ok"], json!(false));
}

#[test]
fn the_windows_stay_bounded() {
    let m = core();
    let full = ask(&m, "inbound", json!({ "room": "ME:P", "me": "ME", "action": "ice", "session": true, "nonce": "z", "f": { "dropFrom": false, "seen": false, "size": 128 } }));
    assert_eq!(full["evict"], json!(true));
    assert_eq!(ask(&m, "held", json!({ "now": 20_000, "last": null, "size": 64, "known": false }))["evict"], json!(true));
    assert_eq!(ask(&m, "opened", json!({ "raw": "x", "count": 64 }))["shift"], json!(true));
    let quiet: Vec<bool> = (1..=30).map(|n| ask(&m, "unopenedLog", json!({ "n": n })) == json!(true)).collect();
    assert_eq!(quiet.iter().filter(|q| **q).count(), 6, "1, 2, 3, 10, 20, 30");
}

#[test]
fn long_frames_in_bounded_time() {
    let m = core();
    let raw = "x".repeat(5_000_000);
    let t0 = Instant::now();
    let k = ask(&m, "opened", json!({ "raw": raw, "count": 0 }));
    assert_eq!(serde_json::from_str::<Value>(k["tail"].as_str().unwrap()).unwrap().as_str().unwrap().len(), 48);
    assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
}
