//! Attacks on what a device takes back from its Nest (4931z,
//! `core/src/cards/app/nest_in.rs`). A Nest's mail runs only kinds a sender
//! hands to a Nest — no introduction, receipt, call or bare file frame; a mail
//! of several frames only file, moment and attachment frames with text
//! payloads, never a text message smuggled in between; a body only with a
//! sane unit and a base object; nothing counts as filed without an answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "nestin": { "q": q, "a": a.to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn only_handed_kinds_run() {
    let m = model();
    for t in ["id", "msg_ack", "pkt_ack", "call", "group_call_ring", "file", "moment_start", "device_roster", "nest:other", "Untagged:message"] {
        assert_eq!(ask(&m, "mail", json!({ "tag": t, "payload": "{}" }))["take"], json!(false), "{t}");
    }
    assert_eq!(ask(&m, "mail", json!({ "tag": "untagged:message", "payload": "{}" }))["take"], json!(true));
}

#[test]
fn no_text_rides_inside_the_frames() {
    let m = model();
    let list = |l: Value| ask(&m, "mail", json!({ "tag": "nest:frames", "payload": l.to_string() }))["take"].clone();
    assert_eq!(list(json!([{ "tag": "file", "payload": "{}" }, { "tag": "untagged:message", "payload": "{}" }])), json!(false));
    assert_eq!(list(json!([{ "tag": "file", "payload": {} }])), json!(false));
    assert_eq!(list(json!([])), json!(false));
    assert_eq!(list(json!({ "tag": "file", "payload": "{}" })), json!(false));
    assert_eq!(list(json!([{ "tag": "attachment_chunk", "payload": "{}" }])), json!(true));
}

#[test]
fn a_body_needs_a_sane_cut_and_an_answer() {
    let m = model();
    let form = |unit: Value, base: Value| json!({ "first": { "tag": "file", "payload": "{}" }, "chunks": { "tag": "file", "cut": "b64", "unit": unit, "base": base } });
    for u in [json!(0), json!(-1), json!(0.5), json!("3"), json!(9_007_199_254_740_992.0f64)] {
        assert_eq!(ask(&m, "body", json!({ "form": form(u.clone(), json!({})), "size": 9 }))["take"], json!(false), "{u}");
    }
    assert_eq!(ask(&m, "body", json!({ "form": form(json!(3), json!("x")), "size": 9 }))["take"], json!(false));
    assert_eq!(ask(&m, "body", json!({ "form": form(json!(3), json!({})), "size": 9 }))["total"].as_f64(), Some(3.0));
    assert_eq!(ask(&m, "filed", json!({ "verdicts": [] })), json!(false));
    assert_eq!(ask(&m, "filed", json!({ "verdicts": [true, false] })), json!(false));
    assert_eq!(ask(&m, "filed", json!({ "verdicts": [true, true] })), json!(true));
}
