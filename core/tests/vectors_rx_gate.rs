//! The live line's sender gate against the web app's vectors (rx-gate.json,
//! 4931d; writer `scripts/native-shared/vectors/rx-gate.ts`, written from
//! `p2p-manager.ts` before its gate ran on the core, `handleFrame` on the
//! real manager with the lookups played). Every step replays through card
//! App's part `rxgate` as the adapter asks it: `sender` with the facts it
//! names (a lookup that throws lets the frame pass; the Haus lookup catches
//! its own throw and says no), then `frame` — where the frame went is where
//! the web sent it. The co-member rule on its own and the group areas' list
//! answer as the web's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/rx-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "rxgate": { "q": q, "a": a.to_string() } })).unwrap()
}

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";

#[test]
fn every_frame_goes_where_the_web_sent_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 300);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let facts: Value = serde_json::from_str(s["facts"].as_str().unwrap()).unwrap();
        let mut f = serde_json::Map::new();
        let verdict = loop {
            let out = ask(&m, "sender", json!({ "room": s["room"], "me": ME, "f": f }));
            if let Some(v) = out["v"].as_str() {
                break v.to_string();
            }
            for n in out["need"].as_array().unwrap() {
                let n = n.as_str().unwrap();
                let v = &facts[n];
                if v == "throw" && n == "house" {
                    f.insert(n.into(), json!(false));
                } else if v == "throw" {
                    f.insert("threw".into(), json!(true));
                    break;
                } else {
                    f.insert(n.into(), v.clone());
                }
            }
        };
        let t: Value = serde_json::from_str(s["t"].as_str().unwrap()).unwrap();
        let out = match verdict.as_str() {
            "blocked" => "dropped",
            "pass" => "on",
            v => match ask(&m, "frame", json!({ "verdict": v, "t": t, "text": s["text"] })).as_str().unwrap() {
                "ack" | "ackRing" => "acknowledged",
                "drop" => "dropped",
                _ => "on",
            },
        };
        assert_eq!(out, s["out"].as_str().unwrap(), "{name}");
    }
    for p in doc["passes"].as_array().unwrap() {
        let t: Value = serde_json::from_str(p["t"].as_str().unwrap()).unwrap();
        assert_eq!(ask(&m, "coMemberPasses", json!({ "t": t, "text": p["text"] })), p["ret"], "{p}");
    }
    assert_eq!(ask(&m, "areaTypes", json!({})), doc["areaTypes"]);
}
