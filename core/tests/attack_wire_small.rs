//! Attacks on the live line's small receive rules (4931b,
//! `core/src/cards/app/wire_small.rs`). A control packet whose envelope type
//! got lost never shows as chat: its `_t` is on the list whatever spaces
//! stand around the colon (forged), while a chat type, a type that only
//! resembles one (case, a suffix) or a marker not in JSON form stays chat
//! text; a quote from the wire carries no more than 400 units and no id or
//! author beyond 200 (oversized), a quote that names somebody else's message
//! never labels it „Du" unless that device is the person's own (foreign),
//! and the label from the own history wins over what the wire claims
//! (replayed); long texts read in bounded time.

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
    m.query(Card::App, json!({ "wire": { "q": q, "a": a.to_string() } })).unwrap()
}

fn text(m: &AppModel, q: &str, a: Value) -> Value {
    serde_json::from_str(ask(m, q, a).as_str().unwrap()).unwrap()
}

#[test]
fn a_lost_control_packet_never_shows_as_chat() {
    let m = core();
    for t in ["device_roster", "pkt_ack", "delivery_have", "mls_welcome", "family_group"] {
        assert_eq!(ask(&m, "internal", json!({ "t": t })), json!(true), "{t}");
        assert_eq!(ask(&m, "looksInternal", json!({ "raw": format!("{{\"_t\" \u{2028}:\u{a0} \"{t}\",\"x\":1}}") })), json!(true), "{t} behind any space");
    }
    for t in ["msg", "group_msg", "file", "Device_roster", "pkt_ack2", "", "__proto__"] {
        assert_eq!(ask(&m, "internal", json!({ "t": t })), json!(false), "{t} stays chat");
    }
    assert_eq!(ask(&m, "internal", json!({ "t": ["device_roster"] })), json!(false), "only a text names a type");
    assert_eq!(ask(&m, "looksInternal", json!({ "raw": "{'_t':'device_roster'}" })), json!(false));
    assert_eq!(ask(&m, "looksInternal", json!({ "raw": "{\"_t\":\"msg\",\"in\":{\"_t\":\"pkt_ack\"}}" })), json!(false), "the first marker decides");
    assert_eq!(ask(&m, "looksInternal", json!({ "raw": "{\"_t\":\"\",\"_t\":\"pkt_ack\"}" })), json!(true), "an empty type is no match, the next one is");
    assert_eq!(ask(&m, "looksInternal", json!({ "raw": "{\"_t\":\"device_roster" })), json!(false), "a cut type is no type");
}

#[test]
fn a_quote_from_the_wire_is_bounded() {
    let m = core();
    let re = text(&m, "read", json!({ "raw": { "id": "m", "text": "x".repeat(10_000), "mine": false, "by": "b".repeat(201) } }));
    assert_eq!(re["text"].as_str().unwrap().len(), 400);
    assert!(re.get("by").is_none(), "an author past 200 units is dropped");
    assert_eq!(text(&m, "read", json!({ "raw": { "id": "i".repeat(201), "text": "x", "mine": true } })), Value::Null);
    assert_eq!(text(&m, "read", json!({ "raw": { "id": "m", "text": "x", "mine": "true" } })), Value::Null, "mine must be a boolean");
    assert_eq!(text(&m, "read", json!({ "raw": "{\"id\":\"m\",\"text\":\"x\",\"mine\":true}" })), Value::Null, "a text is no quote");
}

#[test]
fn somebody_elses_message_is_never_labelled_mine() {
    let m = core();
    // no history: a circle quote by another device asks whether it is mine first
    let a = text(&m, "fromWire", json!({ "re": { "id": "q", "text": "t", "mine": false, "by": "dev-x" }, "own": null, "senderName": "Bert" }));
    assert_eq!(a["isMe"], json!("dev-x"));
    assert!(a["reply"].get("sender").is_none(), "the label waits for the lookup");
    // the own history wins over the wire's claim
    let own = json!({ "id": "q", "text": "mein Text", "sender": "them", "senderLabel": "Carla" });
    let a = text(&m, "fromWire", json!({ "re": { "id": "q", "text": "gefälscht", "mine": true }, "own": own, "senderName": "Bert" }));
    assert_eq!(a["reply"], json!({ "id": "q", "text": "mein Text", "sender": "Carla" }));
    let a = text(&m, "fromWire", json!({ "re": { "id": "q", "text": "gefälscht", "mine": false }, "own": { "id": "q", "text": "x", "sender": "me" }, "senderName": "Bert" }));
    assert_eq!(a["reply"]["sender"], json!("Du"));
    // a resend says „mine" only for the own stored label
    assert_eq!(text(&m, "ofStored", json!({ "msg": { "replyTo": { "id": "g", "text": "x", "sender": "Anna" } }, "quoted": null }))["mine"], json!(false));
    assert_eq!(text(&m, "ofStored", json!({ "msg": { "replyTo": { "id": "g", "text": "x", "sender": "Du" } }, "quoted": null }))["mine"], json!(true));
}

#[test]
fn long_texts_read_in_bounded_time() {
    let m = core();
    let raw = format!("{}{}", "\"_t\" ".repeat(50_000), "x");
    let t0 = Instant::now();
    assert_eq!(ask(&m, "looksInternal", json!({ "raw": raw })), json!(false));
    let long = "y".repeat(2_000_000);
    assert_eq!(text(&m, "forWire", json!({ "quoted": { "id": "m", "text": long, "sender": "me" } }))["text"].as_str().unwrap().len(), 400);
    assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
}
