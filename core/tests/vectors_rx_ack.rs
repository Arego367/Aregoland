//! The live line's outbound receipts against the web app's vectors
//! (rx-ack.json, 4931e; writer `scripts/native-shared/vectors/rx-ack.ts`,
//! written from `p2p-manager.ts` before its receipt rules ran on the core,
//! the methods on the real manager). Every step replays through card App's
//! part `rxack` as the adapter asks it: the ids of a dropped stranger's
//! frame, what each verdict lets out (acknowledged, withheld and why, filed
//! for the Nest — the verdict's own rules as card 0's part `delivery` read
//! them: a yes or never is due, a yes from the history vouches for its id),
//! which frame carries a receipt, and the `msg_ack` body.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/rx-ack.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: String) -> Value {
    m.query(Card::App, json!({ "rxack": { "q": q, "a": a } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn every_receipt_as_the_web_issued_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 150);
    let mut seen = std::collections::BTreeMap::<&str, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        *seen.entry(f).or_default() += 1;
        match f {
            "stranger" => {
                let out = ask(&m, "strangerIds", json!({ "room": s["room"], "text": s["text"] }).to_string());
                let mut calls = Vec::new();
                if !out.is_null() {
                    let o = parse(&out);
                    if !o["messageIds"].as_array().unwrap().is_empty() {
                        calls.push(json!({ "ids": o["messageIds"], "filed": "never", "via": "message-ack" }));
                    }
                    if !o["ob"].is_null() {
                        calls.push(json!({ "ids": [o["ob"]], "filed": "never", "via": "door-ack" }));
                    }
                }
                assert_eq!(Value::Array(calls), parse(&s["calls"]), "{name}");
            }
            "verdict" => {
                let v = s["verdict"].as_str().unwrap();
                let (vouched, due, filed) = match v {
                    "never" | "a promise of never" => (Value::Null, true, "never"),
                    "a yes nobody issued" => (Value::Null, true, "yes"),
                    v if v.starts_with("the history's yes for m1") => (json!("m1"), true, "yes"),
                    _ => (Value::Null, false, "not-yet"),
                };
                let ids = parse(&s["ids"]);
                let via = s["via"].as_str().unwrap();
                let issued = parse(&s["issued"]);
                let withheld = parse(&s["withheld"]);
                if ids.as_array().unwrap().is_empty() {
                    assert_eq!(issued, json!([]), "{name}: no ids, nothing happens");
                    continue;
                }
                let plan = ask(&m, "plan", json!({ "ids": ids, "vouched": vouched, "due": due, "filed": filed }).to_string());
                let want_issued = match plan["issue"].as_str() {
                    Some(t) => json!([{ "same": true, "ids": serde_json::from_str::<Value>(t).unwrap(), "via": via }]),
                    None => json!([]),
                };
                assert_eq!(issued, want_issued, "{name}");
                assert_eq!(parse(&s["nest"]), json!([plan["nest"]]), "{name}: filed for the Nest");
                let held = plan["withheld"].as_array().unwrap();
                assert_eq!(held.len(), withheld.as_array().unwrap().len(), "{name}: withheld");
                for (h, line) in held.iter().zip(withheld.as_array().unwrap()) {
                    let n = serde_json::from_str::<Value>(h["ids"].as_str().unwrap()).unwrap().as_array().unwrap().len();
                    let line = line.as_str().unwrap();
                    assert!(line.starts_with(&format!("{n} Sendung")), "{name}: {line}");
                    assert_eq!(line.contains("bürgt für eine andere Kennung"), h["why"] == "vouched", "{name}: {line}");
                }
            }
            "route" => {
                let sent = parse(&s["sent"]);
                assert_eq!(ask(&m, "route", json!({ "via": s["via"] }).to_string()), sent[0][0], "{name}");
            }
            "body" => {
                let capable = s["capable"].as_str().unwrap_or("null");
                // The ids as their text (a lone surrogate stays as the web wrote it).
                let bodies: Vec<String> = aregoland_core::jsv::jv::Jv::parse(s["bodies"].as_str().unwrap()).map(|b| match b {
                    aregoland_core::jsv::jv::Jv::Arr(l) => l.iter().map(|x| match x { aregoland_core::jsv::jv::Jv::Str(u) => String::from_utf16_lossy(u), _ => String::new() }).collect(),
                    _ => Vec::new(),
                }).unwrap();
                if s["ids"].as_str().unwrap() == "[]" {
                    assert!(bodies.is_empty(), "{name}");
                    continue;
                }
                let wants = ask(&m, "wantsSpread", format!("{{\"capable\":{capable}}}")) == json!(true);
                assert_eq!(wants as u64, s["asked"].as_u64().unwrap(), "{name}: the mirror asked");
                let spread = if wants { json!(s["mirror"] == "travels") } else { Value::Null };
                let a = format!("{{\"ids\":{},\"spread\":{}}}", s["ids"].as_str().unwrap(), spread);
                let body = ask(&m, "ackBody", a);
                let body = aregoland_core::jsv::jv::Jv::parse(&json!(body.as_str().unwrap()).to_string()).unwrap();
                let body = match body { aregoland_core::jsv::jv::Jv::Str(u) => String::from_utf16_lossy(&u), _ => String::new() };
                assert_eq!(vec![format!("sent:msg_ack|{body}")], bodies, "{name}");
            }
            other => panic!("{name}: {other}"),
        }
    }
    assert_eq!(seen.len(), 4, "{seen:?}");
}
