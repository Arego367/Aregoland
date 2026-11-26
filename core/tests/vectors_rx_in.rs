//! The live line's inbound receipts against the web app's vectors
//! (rx-in.json, 4931f; writer `scripts/native-shared/vectors/rx-in.ts`,
//! written from `p2p-manager.ts` before its receipt reading ran on the core,
//! `handleFrame` on the real manager with the frame opened). Every receipt
//! frame replays through card App's part `rxin`: what a `msg_ack` (both
//! shapes) and a `pkt_ack` settle, which asks before a resend are taken (an
//! answered one carries the core's `pid`; one the core refuses is never
//! answered) and which answers go on; the alarms and spread waiters the
//! manager kept are exactly the keys the core forms.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/rx-in.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "rxin": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn every_receipt_frame_settles_what_the_web_settled() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 50);
    let (mut frames, mut keys) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        match s["fn"].as_str().unwrap() {
            "frame" => {
                frames += 1;
                let took = parse(&s["took"]);
                let sent = parse(&s["sent"]);
                let a = json!({ "text": s["text"], "room": s["room"] });
                match s["t"].as_str().unwrap() {
                    "msg_ack" => {
                        let out = ask(&m, "msgAck", a);
                        let want = if out.is_null() { json!([]) } else { json!([{ "msgIds": parse(&out["ids"]), "packetIds": [], "via": "ack", "spreads": out["spreads"] }]) };
                        assert_eq!(took, want, "{name}");
                    }
                    "pkt_ack" => {
                        let out = ask(&m, "pktAck", a);
                        let want = if out.is_null() { json!([]) } else { json!([{ "msgIds": [], "packetIds": parse(&out), "via": "ack", "spreads": null }]) };
                        assert_eq!(took, want, "{name}");
                    }
                    "delivery_have_request" => {
                        let out = ask(&m, "haveRequest", a);
                        if out.is_null() {
                            assert_eq!(sent, json!([]), "{name}: refused, never answered");
                        } else if let Some(first) = sent.as_array().unwrap().first() {
                            assert_eq!(first["pid"], parse(&out["pid"]), "{name}");
                        }
                    }
                    "delivery_have" => {
                        let out = ask(&m, "have", a);
                        if out.is_null() {
                            assert_eq!(took, json!([]), "{name}: no answer, nothing settled");
                        } else if !took.as_array().unwrap().is_empty() {
                            assert!(out["have"].as_str().unwrap().contains("m9"), "{name}");
                        }
                    }
                    other => panic!("{name}: {other}"),
                }
            }
            "keys" => {
                keys += 1;
                let log = parse(&s["log"]);
                for entry in log.as_array().unwrap() {
                    if entry[0] == "alarms" || entry[0] == "waiters" {
                        for k in entry[1].as_array().unwrap() {
                            let k = k.as_str().unwrap();
                            let (room, id) = k.split_once('|').unwrap();
                            assert_eq!(parse(&ask(&m, "key", json!({ "room": room, "id": id }))), json!(k), "{name}");
                        }
                    }
                    if entry[0] == "second" {
                        assert_eq!(ask(&m, "spreadFirst", json!({ "waiting": true })), json!(false), "{name}");
                    }
                }
            }
            _ => {}
        }
    }
    assert!(frames >= 45 && keys >= 10, "{frames} frames, {keys} key runs");
    assert_eq!(parse(&ask(&m, "key", json!({ "room": "a:b", "id": "x|y" }))), json!("a:b|x|y"));
}
