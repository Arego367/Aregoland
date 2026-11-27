//! The live line's last deciding branches against the web app's vectors
//! (rest-rx.json, 4931ae; writer `scripts/native-shared/vectors/rest-rx.ts`,
//! written from `p2p-manager.ts` before these branches ran on the core, each
//! frame through the real manager's `handleFrame`). Every frame is asked of
//! card App's part `restrx` as the adapter asks it — a held medium and the
//! line of my send given as the scenario set them — and what the core says
//! must be what reached the web's handlers, receipts, holds and held sends.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/rest-rx.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, a: Value) -> Value {
    m.query(Card::App, json!({ "restrx": { "q": "frame", "a": a.to_string() } })).unwrap()
}

#[test]
fn every_frame_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let room = doc["room"].clone();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 40);
    let mut seen = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let text = s["text"].as_str().unwrap();
        let set: Value = serde_json::from_str(s["set"].as_str().unwrap()).unwrap();
        let log: Value = serde_json::from_str(s["log"].as_str().unwrap()).unwrap();
        let log = log.as_array().unwrap();
        let held_sends: Value = serde_json::from_str(s["heldSends"].as_str().unwrap()).unwrap();
        let p: Value = serde_json::from_str(text).unwrap_or(Value::Null);
        let base = json!({ "t": s["t"], "text": text, "room": room });
        let mut k = ask(&m, base.clone());
        if let Some(need) = k.get("need").and_then(|n| n[0].as_str()) {
            let mut a = base.clone();
            a["f"] = match need {
                // The receive bound held the medium when it answered other than „take".
                "held" => json!({ "held": match set.get("admit").and_then(Value::as_str) {
                    Some(c) if c != "take" => json!({ "cause": c, "sendId": p.get("sendId").filter(|x| x.is_string()) }),
                    _ => Value::Null,
                } }),
                "sendRoom" => {
                    let id = serde_json::from_str::<Value>(k["sendId"].as_str().unwrap()).unwrap();
                    let line = set["sends"].as_array().unwrap().iter().find(|e| e[0] == id).map(|e| e[1].clone()).unwrap_or(Value::Null);
                    json!({ "sendRoom": line })
                }
                other => panic!("{other}"),
            };
            k = ask(&m, a);
        }
        let v = k["v"].as_str().unwrap().to_string();
        seen.insert(v.clone());
        let ob: Option<Value> = k.get("ob").and_then(Value::as_str).map(|o| serde_json::from_str(o).unwrap());
        let kinds: Vec<&str> = log.iter().map(|e| e[0].as_str().unwrap()).collect();
        match v.as_str() {
            "ignore" | "drop" | "buffered" => assert!(log.is_empty() && held_sends == json!([]), "{name}: {v}, yet {log:?}"),
            "stateRequest" => {
                assert_eq!((log.len(), &log[0][1]), (1, &json!("stateRequest")), "{name}");
                assert_eq!(log[0][3].as_f64(), k["since"].as_f64(), "{name}: since");
            }
            "state" => assert_eq!(log[0][3].as_f64(), k["maxSeq"].as_f64(), "{name}"),
            "post" | "held" => {
                assert_eq!(log[0][1], json!("momentPost"), "{name}");
                assert_eq!(log[0][3], p["moment"], "{name}: the moment");
                assert_eq!(log[0].as_array().unwrap().len() == 5, v == "held", "{name}: filed without its medium");
                assert_eq!(kinds.contains(&"ack"), ob.is_some(), "{name}: the receipt");
                if let Some(ob) = &ob {
                    assert_eq!(log[1][2], json!([ob]), "{name}");
                }
                assert_eq!(kinds.contains(&"holdSent"), k["hold"] == json!(true), "{name}: the hold sent back");
            }
            "hold" => assert_eq!(held_sends, json!([p["sendId"]]), "{name}"),
            "mediaRequest" => assert_eq!(log, &vec![json!(["handler", "mediaRequest", room, p])], "{name}"),
            other => panic!("{name}: {other}"),
        }
    }
    for v in ["ignore", "drop", "buffered", "stateRequest", "state", "post", "held", "hold", "mediaRequest"] {
        assert!(seen.contains(v), "no frame that is {v}");
    }
}
