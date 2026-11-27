//! The live line's chat fallback against the web app's vectors (chat-rx.json,
//! 4931j; writer `scripts/native-shared/vectors/chat-rx.ts`, written from
//! `p2p-manager.ts` before its fallback ran on the core, each frame through
//! the real manager's `handleFrame`). Every frame is asked of card App's part
//! `chatrx` as the adapter asks it, and what the core says it becomes must be
//! what reached the web's handlers: nothing, a roster, an inline file with its
//! text and kind, a group text or a 1:1 text with its marks and receipt, or
//! the frame's text as it came.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/chat-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_fallback_frame_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let room = doc["room"].clone();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 50);
    let mut seen = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let text = s["text"].as_str().unwrap();
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        let log = log.as_array().unwrap();
        let k = m.query(Card::App, json!({ "chatrx": { "q": "fallback", "a": json!({ "text": text }).to_string() } })).unwrap();
        let v = k["v"].as_str().unwrap();
        seen.insert(v.to_string());
        let parsed: Value = serde_json::from_str(text).unwrap_or(Value::Null);
        match v {
            "drop" => assert!(log.is_empty(), "{name}: dropped, yet {log:?}"),
            "plain" => assert_eq!(log, &vec![json!(["message", room, { "text": text, "timestamp": "string" }])], "{name}"),
            "roster" => assert_eq!(log, &vec![json!(["roster", room, parsed])], "{name}"),
            "file" => {
                assert_eq!(log.len(), 1, "{name}");
                assert_eq!(log[0][0], json!("message"), "{name}");
                let text: Value = serde_json::from_str(k["text"].as_str().unwrap()).unwrap();
                assert_eq!(log[0][2]["text"], text, "{name}: the text");
                assert_eq!(log[0][2]["type"], k["type"], "{name}: the kind");
            }
            "group" => {
                assert_eq!(log[0][0], json!("group"), "{name}");
                assert_eq!(log[0][2]["senderMsgId"], parsed["id"], "{name}");
                assert_eq!(log[1], json!(["ack", room, [parsed["id"]], "message-ack"]), "{name}: the receipt");
            }
            "msg" => {
                assert_eq!(log[0][0], json!("message"), "{name}");
                assert_eq!(log[0][2]["senderMsgId"], parsed["id"], "{name}");
                assert_eq!(log[0][2].get("callback").is_some(), k["callback"] == json!(true), "{name}: the call-back mark");
                assert_eq!(log[0][2].get("type") == Some(&json!("task_discussion_marker")), k["task"] == json!(true), "{name}: the container comment");
                assert_eq!(log[1], json!(["ack", room, [parsed["id"]], "message-ack"]), "{name}: the receipt");
            }
            other => panic!("{other}"),
        }
    }
    for v in ["drop", "plain", "roster", "file", "group", "msg"] {
        assert!(seen.contains(v), "no frame that becomes {v}");
    }
}
