//! Attacks on the room's signal frame gates (4931ak,
//! `core/src/cards/app/rest_rx.rs`). A stray answer never counts as the other
//! side's presence without a connection, nor is it taken outside our own open
//! offer; a reoffer cannot make the responder rebuild, nor interrupt a fresh
//! build; a relayed frame that claims another inner type is not read as a
//! call or an introduction; no relayed call is opened without key or session.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: &str, a: Value) -> bool {
    m.query(Card::App, json!({ "restrx": { "q": q, "a": a.to_string() } })).unwrap().as_bool().unwrap()
}

#[test]
fn stray_frames_change_nothing() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    assert!(!ask(&m, "presence", json!({ "kind": "answer", "hasPc": false })));
    for k in [json!("bye"), json!("Offer"), json!(5), Value::Null] {
        assert!(!ask(&m, "presence", json!({ "kind": k, "hasPc": true })), "{k}");
    }
    for st in ["stable", "have-remote-offer", "closed", ""] {
        assert!(!ask(&m, "answer", json!({ "state": st })), "{st}");
    }
    assert!(!ask(&m, "reoffer", json!({ "initiator": false, "fresh": false })));
    assert!(!ask(&m, "reoffer", json!({ "initiator": true, "fresh": true })));
    assert!(!ask(&m, "relayOpen", json!({ "hasKey": false, "hasSession": false })));
    assert!(!ask(&m, "relayInner", json!({ "via": "call", "t": "id" })));
    assert!(!ask(&m, "relayInner", json!({ "via": "id", "t": "msg" })));
    assert!(!ask(&m, "relayInner", json!({ "via": "id" })));
    assert!(ask(&m, "relayInner", json!({ "via": "call", "t": "call" })));
}
