//! Since when a request waits, on a broken record (CEO 3642bt item 2, card
//! 0.134.4): only a number is a sending time. A waiting follow-up's time
//! counts first, then the request's own; with neither the answer is `null`
//! (the row then says it waits, without a time) — never a text, an object
//! or nothing at all.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

#[test]
fn a_request_without_a_sending_time_waits_without_one() {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let m = AppModel::new(cx);
    let since = |t: Value| m.query(Card::App, json!({ "reports": { "q": "waitingSince", "ticket": t.to_string() } })).unwrap();
    for broken in [
        json!({ "ticket": A, "text": "x" }),
        json!({ "ticket": A, "text": "x", "sentAt": null }),
        json!({ "ticket": A, "text": "x", "sentAt": "früh" }),
        json!({ "ticket": A, "text": "x", "sentAt": { "at": 1 } }),
        json!({ "ticket": A, "text": "x", "followups": [{ "text": "f", "sentAt": "später" }] }),
    ] {
        assert_eq!(since(broken.clone()), Value::Null, "{broken}");
    }
    assert_eq!(since(json!({ "ticket": A, "text": "x", "sentAt": 5 })), json!("5"));
    assert_eq!(since(json!({ "ticket": A, "text": "x", "sentAt": 5, "followups": [{ "text": "f", "sentAt": 9 }] })), json!("9"), "a waiting follow-up's time first");
    assert_eq!(since(json!({ "ticket": A, "text": "x", "sentAt": 5, "followups": [{ "text": "f", "sentAt": "später" }] })), json!("5"), "a follow-up without a time falls back to the request's own");
}
