//! Card 0's part `delivery`, the stalled-outbox check (4454aj), against the
//! web app's own run (`vectors/outbox-stall.json`, writer
//! `scripts/native-shared/vectors/outbox-stall.ts`): every check replayed
//! through the JSON face as `outbox-stall-check.ts` now drives it — the
//! waiting peers, the plan with the facts the web read, one check per server
//! answer — must ask the web's peers in the web's order, give the web's
//! result, end the trying of the web's rooms and leave the web's stored
//! ledger text, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::transport::delivery::json::parse_iso;
use aregoland_core::transport::delivery::stall::{RECHECK_AFTER_MS, STALL_AFTER_MS};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/outbox-stall.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

/// What the platform does with the ledger after an answer's `save`.
fn save(stored: &mut Option<String>, answer: &Value) {
    match answer["save"].as_str().unwrap() {
        "keep" => {}
        "remove" => *stored = None,
        "write" => *stored = Some(answer["ledger"].as_str().unwrap().to_string()),
        other => panic!("save {other}"),
    }
}

#[test]
fn the_windows_are_the_webs() {
    let v = vectors();
    assert_eq!(json!(STALL_AFTER_MS as i64), v["stallAfterMs"]);
    assert_eq!(json!(RECHECK_AFTER_MS as i64), v["recheckAfterMs"]);
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    assert_eq!(ask(&m, json!({ "q": "stallNames" })), json!({ "stallAfterMs": v["stallAfterMs"], "recheckAfterMs": v["recheckAfterMs"] }));
}

#[test]
fn every_check_as_the_web_took_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let me = v["me"].as_str().unwrap();
    let mut stored: Option<String> = None;
    let mut session: Vec<String> = vec![];
    let mut checks = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        let now = a["now"].as_f64().unwrap();
        let at = format!("step {i} ({op})");
        let mut asked: Vec<String> = vec![];
        let mut ended: Vec<String> = vec![];
        let mut result = Value::Null;
        match op {
            "ledger" => stored = Some(a["text"].as_str().unwrap().to_string()),
            "reset" => session.clear(),
            "seen" => {}
            "check" if a["me"].is_null() && a.get("me").is_some() => result = json!(false),
            "check" => {
                checks += 1;
                let waiting = ask(&m, json!({ "q": "stallWaiting", "me": me, "rooms": a["rooms"] }));
                let facts = step["facts"].as_array().unwrap();
                let fact = |p: &str| facts.iter().find(|f| f["peer"] == p).cloned().unwrap_or(json!({ "seen": null, "deleted": false }));
                let peers: Vec<Value> = waiting
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|w| {
                        let p = w["peer"].as_str().unwrap();
                        let f = fact(p);
                        let seen = f["seen"].as_str().map(|s| parse_iso(s).unwrap());
                        json!({ "peer": p, "seen": seen, "deleted": f["deleted"], "asked": session.iter().any(|x| x == p) })
                    })
                    .collect();
                let plan = ask(&m, json!({ "q": "stallPlan", "ledger": stored, "now": now, "peers": peers }));
                save(&mut stored, &plan);
                let mut ledger = plan["ledger"].as_str().unwrap().to_string();
                let mut marked = false;
                for p in plan["ask"].as_array().unwrap() {
                    let p = p.as_str().unwrap();
                    session.push(p.to_string());
                    asked.push(p.to_string());
                    let c = ask(&m, json!({ "q": "stallChecked", "ledger": ledger, "peer": p, "at": now, "status": v["answers"][p] }));
                    ledger = c["ledger"].as_str().unwrap().to_string();
                    save(&mut stored, &c);
                    if c["gone"] == json!(true) {
                        marked = true;
                        let w = waiting.as_array().unwrap().iter().find(|w| w["peer"] == p).unwrap();
                        ended.extend(w["rooms"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()));
                    }
                }
                result = json!(marked);
            }
            other => panic!("unknown op {other}"),
        }
        assert_eq!(json!(asked), step["asked"], "{at}: asked");
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(json!(stored), step["stored"], "{at}: stored ledger text");
        // The web watched the pair rooms of its five peers; every room the core ends is one of them.
        assert_eq!(json!(ended), step["ended"], "{at}: rooms whose trying ended");
        for t in step["endedAt"].as_array().unwrap() {
            assert_eq!(t.as_f64(), Some(now), "{at}: the trying ends now");
        }
    }
    assert!(checks > 10);
}
