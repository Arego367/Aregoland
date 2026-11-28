//! The room's signal frame gates against the web app's vectors
//! (signal-gate.json, 4931ak; writer `scripts/native-shared/vectors/signal-gate.ts`,
//! written from `p2p-manager.ts` before these gates ran on the core, each frame
//! through the real `handleSignal`). Every frame is asked of card App's part
//! `restrx` as the adapter asks it, and what the core says must be what the
//! web did: the other side marked present, a reoffer answered, an answer
//! taken, a relayed call opened and dispatched, a relayed introduction read.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/signal-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> bool {
    m.query(Card::App, json!({ "restrx": { "q": q, "a": a.to_string() } })).unwrap().as_bool().unwrap()
}

#[test]
fn every_signal_frame_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 20);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let frame: Value = serde_json::from_str(s["frame"].as_str().unwrap()).unwrap();
        let set: Value = serde_json::from_str(s["set"].as_str().unwrap()).unwrap();
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        let line: Value = serde_json::from_str(s["line"].as_str().unwrap()).unwrap();
        let kinds: Vec<&str> = log.as_array().unwrap().iter().map(|e| e[0].as_str().unwrap()).collect();
        let has_pc = set.get("pc").is_some_and(|p| !p.is_null());
        let kind = frame.get("type").cloned().unwrap_or(Value::Null);
        let present = ask(&m, "presence", json!({ "kind": kind, "hasPc": has_pc }));
        assert_eq!(line["otherSideOnLine"] == json!(true), present, "{name}: presence");
        let t = kind.as_str().unwrap_or("");
        let key = set.get("key") == Some(&json!(true));
        let session = set.get("session") == Some(&json!(true));
        let inner = set.get("inner").cloned().unwrap_or(json!("id"));
        match t {
            "reoffer" => {
                let go = ask(&m, "reoffer", json!({ "initiator": set.get("initiator") == Some(&json!(true)), "fresh": set.get("fresh") == Some(&json!(true)) }));
                assert_eq!(kinds.contains(&"startWebRTC"), go, "{name}: the reoffer");
            }
            "answer" if has_pc => {
                let take = ask(&m, "answer", json!({ "state": set["pc"] }));
                assert_eq!(kinds.contains(&"remoteDescription"), take, "{name}: the answer");
            }
            "call_relay" => {
                let go = ask(&m, "relayOpen", json!({ "hasKey": key, "hasSession": session })) && ask(&m, "relayInner", json!({ "via": "call", "t": inner }));
                assert_eq!(kinds.contains(&"callSignal"), go, "{name}: the relayed call");
            }
            "id_relay" if key || session => {
                let go = ask(&m, "relayInner", json!({ "via": "id", "t": inner }));
                assert_eq!(kinds.contains(&"idFrame"), go, "{name}: the relayed introduction");
            }
            _ => {}
        }
    }
}
