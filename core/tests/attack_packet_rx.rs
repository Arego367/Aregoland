//! Attacks on the live line's packet table (4931aa,
//! `core/src/cards/app/packet_rx.rs`). A packet whose inner type is not its
//! envelope's never reaches a handler (the stranger gate reads the inner
//! one); a group event without its group, a history packet without its
//! request id neither; a receipt id that is no text is never acknowledged
//! where only text counts, and never reaches a split-off handler; group call
//! frames are never acknowledged; an envelope type outside the table is left
//! to the other branches.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn packet(m: &AppModel, t: &str, p: Value) -> Value {
    m.query(Card::App, json!({ "packetrx": { "q": "packet", "a": json!({ "t": t, "text": p.to_string() }).to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn the_inner_type_must_be_the_envelopes() {
    let m = model();
    assert_eq!(packet(&m, "calendar_invite", json!({ "_t": "group_event", "groupId": "g" }))["v"], json!("ignore"));
    assert_eq!(packet(&m, "group_event", json!({ "_t": "calendar_invite" }))["v"], json!("ignore"));
    assert_eq!(packet(&m, "task_invite", json!({ "_t": "task_invite" }))["handler"], json!("taskInviteCb"));
}

#[test]
fn needed_fields_and_receipt_forms_hold() {
    let m = model();
    assert_eq!(packet(&m, "group_event", json!({ "_t": "group_event", "groupId": "" }))["v"], json!("ignore"));
    assert_eq!(packet(&m, "history_restore_chunk", json!({ "_t": "history_restore_chunk", "_ob": "o" }))["v"], json!("ignore"));
    assert_eq!(packet(&m, "history_restore_chunk", json!({ "_t": "history_restore_chunk", "requestId": "r", "_ob": 5 }))["ob"], Value::Null);
    let relay = packet(&m, "booking_relay", json!({ "_t": "booking_relay", "_ob": 5 }));
    assert_eq!((relay["ob"].clone(), relay["split"].clone()), (Value::Null, json!(true)));
    assert_eq!(packet(&m, "group_call_ring", json!({ "_t": "group_call_ring", "_ob": "o" }))["ob"], Value::Null);
    assert_eq!(packet(&m, "poll_post", json!({ "_t": "poll_post", "_ob": 7 }))["ob"], json!("7"));
    for t in ["id", "call", "msg_ack", "file", "moment_start", "msg_edit", "device_roster"] {
        assert_eq!(packet(&m, t, json!({ "_t": t }))["v"], json!("other"), "{t}");
    }
}
