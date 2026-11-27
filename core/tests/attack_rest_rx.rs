//! Attacks on the live line's last deciding branches (4931ae,
//! `core/src/cards/app/rest_rx.rs`). A peer cannot hold a send of mine on
//! another line, nor one I do not know; a reported state needs a number; a
//! moment head with an odd count or no id files nothing; a head with chunks
//! is filed at once only when its medium is held; the retired family_group
//! is dropped, never shown.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, a: Value) -> Value {
    m.query(Card::App, json!({ "restrx": { "q": "frame", "a": a.to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn holds_only_on_the_sends_own_line() {
    let m = model();
    let hold = json!({ "_t": "moment_media_hold", "sendId": "s1" }).to_string();
    let a = |line: Value| ask(&m, json!({ "t": "moment_media_hold", "text": hold, "room": "r1", "f": { "sendRoom": line } }))["v"].clone();
    assert_eq!(a(json!("r1")), json!("hold"));
    assert_eq!(a(json!("r2")), json!("ignore"));
    assert_eq!(a(Value::Null), json!("ignore"));
    let numeric = json!({ "_t": "moment_media_hold", "sendId": 5 }).to_string();
    assert_eq!(ask(&m, json!({ "t": "moment_media_hold", "text": numeric, "room": "r1" }))["v"], json!("ignore"));
}

#[test]
fn heads_and_states_need_their_forms() {
    let m = model();
    let head = |o: Value| ask(&m, json!({ "t": "moment_start", "text": o.to_string(), "room": "r", "f": { "held": null } }))["v"].clone();
    for (k, v) in [("totalChunks", json!(-1)), ("totalChunks", json!(0.5)), ("totalChunks", json!("0")), ("momentId", json!(""))] {
        let mut h = json!({ "_t": "moment_start", "momentId": "m", "totalChunks": 0 });
        h[k] = v;
        assert_eq!(head(h), json!("ignore"), "{k}");
    }
    assert_eq!(head(json!({ "_t": "moment_start", "momentId": "m", "totalChunks": 3 })), json!("buffered"));
    assert_eq!(ask(&m, json!({ "t": "delivery_state", "text": r#"{"maxSeq":"9"}"#, "room": "r" }))["v"], json!("ignore"));
    assert_eq!(ask(&m, json!({ "t": "family_group", "text": "{}", "room": "r" }))["v"], json!("drop"));
    assert_eq!(ask(&m, json!({ "t": "msg", "text": "{}", "room": "r" }))["v"], json!("other"));
}
