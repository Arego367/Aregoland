//! The live line's chat and house signals against the web app's vectors
//! (signal-rx.json, 4931ad; writer `scripts/native-shared/vectors/signal-rx.ts`,
//! written from `p2p-manager.ts` before these branches ran on the core, each
//! frame through the real manager's `handleFrame` with the handlers standing
//! in). Every frame is asked of card App's part `signalrx` as the adapter
//! asks it: ignored frames reached nothing; taken ones reached the handler
//! (or, malformed, none), the receipt went out exactly when the core names a
//! receipt id, and an MLS welcome gave the Nest the house's verdict.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/signal-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_signal_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let room = doc["room"].clone();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 60);
    let mut seen = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let text = s["text"].as_str().unwrap();
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        let log = log.as_array().unwrap();
        let nest: Value = serde_json::from_str(s["nest"].as_str().unwrap()).unwrap();
        let k = m.query(Card::App, json!({ "signalrx": { "q": "signal", "a": json!({ "t": s["t"], "text": text }).to_string() } })).unwrap();
        let v = k["v"].as_str().unwrap().to_string();
        seen.insert(v.clone());
        let p: Value = serde_json::from_str(text).unwrap_or(Value::Null);
        let handlers: Vec<&Value> = log.iter().filter(|e| e[0] == "handler").collect();
        let acks: Vec<&Value> = log.iter().filter(|e| e[0] == "ack").collect();
        let ob: Option<Value> = k.get("ob").and_then(Value::as_str).map(|o| serde_json::from_str(o).unwrap());
        match v.as_str() {
            "ignore" => assert!(log.is_empty() && nest == json!([]), "{name}: ignored, yet {log:?}"),
            "edit" | "delete" => {
                if k["valid"] == json!(true) {
                    let want = if v == "edit" { json!(["handler", "edit", room, p["msgId"], p["text"]]) } else { json!(["handler", "delete", room, p["msgId"]]) };
                    assert_eq!(handlers, vec![&want], "{name}");
                } else {
                    assert!(handlers.is_empty(), "{name}: a malformed signal reached its handler");
                }
                assert_eq!(acks.len(), ob.iter().count(), "{name}: the receipt");
                if let Some(ob) = &ob {
                    assert_eq!(acks[0][2], json!([ob]), "{name}");
                }
            }
            "clear" => {
                assert_eq!(handlers, vec![&json!(["handler", "clear", room])], "{name}");
                assert_eq!(acks.len(), ob.iter().count(), "{name}: the receipt");
            }
            "slotGone" => {
                assert!(handlers.is_empty(), "{name}");
                assert_eq!(acks.len(), 1, "{name}");
                assert_eq!(acks[0][2], json!([ob.clone().unwrap()]), "{name}");
            }
            "welcome" => {
                assert_eq!(handlers, vec![&json!(["handler", "welcome", room, p])], "{name}");
                let want = match s["welcome"].as_str().unwrap() {
                    "yes" => json!([true]),
                    "throws" => json!([]),
                    _ => json!([false]),
                };
                assert_eq!(nest, want, "{name}: the Nest's verdict");
            }
            "profile" | "roster" => assert_eq!(handlers, vec![&json!(["handler", v, room, p])], "{name}"),
            other => panic!("{name}: {other}"),
        }
    }
    for v in ["ignore", "edit", "delete", "clear", "slotGone", "welcome", "profile", "roster"] {
        assert!(seen.contains(v), "no frame that is {v}");
    }
}
