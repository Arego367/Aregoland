//! Attacks on the live line's outbound receipts (4931e, `core/src/cards/app/rx_ack.rs`).
//! A stored yes never acknowledges an id it was not issued for (replayed:
//! a packet carrying the yes's id and others gets the receipt for that id
//! only, the others withheld); a `not-yet` and a handler that gave nothing
//! never let a receipt out and never count as filed for the Nest; a
//! stranger's frame gives up only its delivery ids, each a text of at most
//! 128 units, and none on a group room (forged ids of other shapes are
//! dropped); the spread form goes only to a peer that announced exactly
//! `true` (an older sender keeps its bare list, byte for byte); long lists
//! in bounded time.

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
    m.query(Card::App, json!({ "rxack": { "q": q, "a": a.to_string() } })).unwrap()
}

fn text(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn a_stored_yes_acknowledges_only_its_own_id() {
    let m = core();
    let p = ask(&m, "plan", json!({ "ids": ["a", "m1", "b"], "vouched": "m1", "due": true, "filed": "yes" }));
    assert_eq!(text(&p["issue"]), json!(["m1"]));
    assert_eq!(text(&p["withheld"][0]["ids"]), json!(["a", "b"]));
    let p = ask(&m, "plan", json!({ "ids": ["a"], "vouched": "m1", "due": true, "filed": "yes" }));
    assert!(p["issue"].is_null(), "a yes for another id lets nothing out");
}

#[test]
fn nothing_filed_lets_nothing_out() {
    let m = core();
    for filed in ["not-yet", "never"] {
        let p = ask(&m, "plan", json!({ "ids": ["a"], "vouched": null, "due": filed == "never", "filed": filed }));
        assert_eq!(p["issue"].is_null(), filed == "not-yet", "{filed}");
        assert_eq!(p["nest"], json!(filed == "never"));
    }
}

#[test]
fn a_stranger_gives_up_only_its_delivery_ids() {
    let m = core();
    let o = text(&ask(&m, "strangerIds", json!({ "room": "a:b", "text": json!({ "_t": "msg", "id": "x".repeat(129), "chunkId": ["k"], "_ob": { "id": 1 } }).to_string() })));
    assert_eq!(o, json!({ "messageIds": [], "ob": null }));
    assert!(ask(&m, "strangerIds", json!({ "room": "group-x", "text": "{\"_t\":\"msg\",\"id\":\"m\"}" })).is_null());
    let o = text(&ask(&m, "strangerIds", json!({ "room": "a:b", "text": "{\"_t\":\"task_invite\",\"id\":\"m\",\"_ob\":\"o\"}" })));
    assert_eq!(o, json!({ "messageIds": [], "ob": "o" }), "the id of a frame that is no chat message is no receipt");
}

#[test]
fn the_spread_form_goes_only_to_who_asked_for_it() {
    let m = core();
    for capable in [json!(1), json!("true"), Value::Null, json!(false)] {
        assert_eq!(ask(&m, "wantsSpread", json!({ "capable": capable })), json!(false), "{capable}");
    }
    assert_eq!(ask(&m, "wantsSpread", json!({ "capable": true })), json!(true));
    assert_eq!(ask(&m, "ackBody", json!({ "ids": ["a", "b"], "spread": null })), json!("[\"a\",\"b\"]"));
}

#[test]
fn long_lists_in_bounded_time() {
    let m = core();
    let ids: Vec<Value> = (0..50_000).map(|i| json!(format!("id{i}"))).collect();
    let t0 = Instant::now();
    let p = ask(&m, "plan", json!({ "ids": ids, "vouched": "id7", "due": true, "filed": "yes" }));
    assert_eq!(text(&p["issue"]), json!(["id7"]));
    assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
}
