//! Attacks on the live line's chat fallback (4931j,
//! `core/src/cards/app/chat_rx.rs`). A control packet that lost its envelope
//! is never shown as chat — whole or cut short; a roster is lifted only with
//! its sender, its list and its stamp; a group text needs its id and group,
//! a 1:1 text its id, or it is shown as the text it came as; the call-back
//! mark only for `cb: 1`; a mime that is no text does not name a kind.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn kind(m: &AppModel, text: &str) -> Value {
    m.query(Card::App, json!({ "chatrx": { "q": "fallback", "a": json!({ "text": text }).to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn control_packets_are_never_chat() {
    let m = model();
    for t in ["pkt_ack", "delivery_have", "group_call_key", "file_start", "moment_chunk", "calendar_invite"] {
        assert_eq!(kind(&m, &json!({ "_t": t, "text": "sieht aus wie Chat" }).to_string())["v"], json!("drop"), "{t}");
        assert_eq!(kind(&m, &format!("{{\"_t\":\"{t}\",\"x\":["))["v"], json!("drop"), "{t} cut short");
    }
}

#[test]
fn a_roster_is_lifted_only_whole() {
    let m = model();
    let r = json!({ "_t": "device_roster", "senderDeviceId": "d", "devices": [], "updatedAt": 1 });
    assert_eq!(kind(&m, &r.to_string())["v"], json!("roster"));
    for (k, v) in [("senderDeviceId", json!("")), ("devices", json!({})), ("devices", json!("[]")), ("updatedAt", json!(0))] {
        let mut x = r.clone();
        x[k] = v;
        assert_eq!(kind(&m, &x.to_string())["v"], json!("drop"), "{k}");
    }
}

#[test]
fn texts_without_their_ids_are_plain_and_marks_are_strict() {
    let m = model();
    assert_eq!(kind(&m, r#"{"_t":"group_msg","id":"m","text":"x"}"#)["v"], json!("plain"));
    assert_eq!(kind(&m, r#"{"_t":"group_msg","groupId":"g","text":"x"}"#)["v"], json!("plain"));
    assert_eq!(kind(&m, r#"{"_t":"msg","id":"","text":"x"}"#)["v"], json!("plain"));
    assert_eq!(kind(&m, r#"{"_t":"msg","id":"m","cb":true}"#)["callback"], json!(false));
    assert_eq!(kind(&m, r#"{"_t":"msg","id":"m","cb":"1"}"#)["callback"], json!(false));
    assert_eq!(kind(&m, r#"{"_t":"msg","id":"m","cb":1}"#)["callback"], json!(true));
    assert_eq!(kind(&m, r#"{"_t":"file","fileMime":["image/png"]}"#)["v"], json!("plain"));
    assert_eq!(kind(&m, "null")["v"], json!("plain"));
}
