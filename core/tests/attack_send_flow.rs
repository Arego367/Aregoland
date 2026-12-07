//! Attacks on the gated send ways of the live line's send table (5984l,
//! `core/src/cards/app/send_table.rs`). A text and a group's Welcome never
//! leave over the unproven line; the have-ask and its answer carry the ids of
//! held content, so they too only go over the proven line and never to a
//! blocked peer, the ask only to a peer that understands it; nothing goes
//! for nothing to say; the receipt timer is armed only for a way that asks
//! for it, with an id, on a pair room — never for a group room or a task
//! comment; a Welcome without a line goes to my own Nest, never to the
//! peer's; odd questions are refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, v: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "sendtable": v })).map_err(|e| format!("{e:?}"))
}

fn steps(m: &AppModel, way: &str) -> Vec<String> {
    ask(m, json!({ "q": "row", "way": way })).unwrap()["steps"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

fn pos(s: &[String], step: &str) -> usize {
    s.iter().position(|x| x == step).unwrap_or_else(|| panic!("{step} missing in {s:?}"))
}

#[test]
fn texts_and_welcomes_never_over_the_unproven_line() {
    let m = core();
    for way in ["send", "sendTaskDiscussion", "sendMlsWelcome", "sendDeliveryHaveRequest", "sendDeliveryHave"] {
        assert!(steps(&m, way).contains(&"closed".to_string()), "{way} holds fail-closed");
    }
}

#[test]
fn the_have_ask_only_to_a_peer_that_understands_it_and_never_blocked() {
    let m = core();
    let s = steps(&m, "sendDeliveryHaveRequest");
    assert!(pos(&s, "haveAsk") < pos(&s, "block"), "the peer's understanding before the block lookup");
    assert!(pos(&s, "items") < pos(&s, "haveAsk"), "nothing to ask asks nothing");
    assert!(steps(&m, "sendDeliveryHave").contains(&"block".to_string()));
}

#[test]
fn nothing_to_say_sends_nothing() {
    let m = core();
    for way in ["sendPacketAck", "sendDeliveryAck", "sendDeliveryHaveRequest"] {
        assert!(steps(&m, way).contains(&"items".to_string()), "{way}");
    }
}

#[test]
fn the_receipt_timer_only_where_it_belongs() {
    let m = core();
    let arm = |way: &str, id: bool, room: &str| ask(&m, json!({ "q": "arm", "way": way, "id": id, "room": room })).unwrap();
    assert_eq!(arm("send", true, "a:b"), json!(6000));
    assert_eq!(arm("send", false, "a:b"), Value::Null, "no id, no timer");
    assert_eq!(arm("send", true, "group-abc"), Value::Null, "a group room has its own receipts");
    assert_eq!(arm("sendTaskDiscussion", true, "a:b"), Value::Null, "a task comment arms none");
    assert_eq!(arm("sendMlsWelcome", true, "a:b"), Value::Null);
    assert_eq!(arm("nope", true, "a:b"), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "ackMs" })).unwrap(), json!(6000));
    assert_eq!(ask(&m, json!({ "q": "row", "way": "send" })).unwrap()["after"], json!("ack"));
    assert_eq!(ask(&m, json!({ "q": "row", "way": "sendTaskDiscussion" })).unwrap()["after"], Value::Null);
}

#[test]
fn a_welcome_without_a_line_goes_to_my_nest_only() {
    let m = core();
    let s = steps(&m, "sendMlsWelcome");
    assert!(s.contains(&"ownNest".to_string()) && !s.contains(&"nest".to_string()), "{s:?}");
    assert_eq!(ask(&m, json!({ "q": "row", "way": "sendMlsWelcome" })).unwrap()["after"], json!("welcome"));
}

#[test]
fn odd_questions() {
    let m = core();
    assert!(ask(&m, json!({ "q": "arm", "way": "send", "room": "a:b" })).is_err(), "an arm needs its id flag");
    assert!(ask(&m, json!({ "q": "arm", "way": "send", "id": "yes", "room": "a:b" })).is_err());
    assert!(ask(&m, json!({ "q": "arm", "way": "send", "id": true })).is_err());
    assert!(ask(&m, json!({ "q": "ackMs", "way": "send" })).is_err());
}
