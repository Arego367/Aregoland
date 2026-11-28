//! Small call rules against the web app's vectors (call-small.json, 4932b;
//! writer `scripts/native-shared/vectors/call-small.ts`, written from
//! `call-decline.ts`, `p2p-manager.ts` `sendCallSignal` and
//! `callback-request.ts` before they ran on the core). Every step replays
//! through card App's part `callsmall` as the adapters ask it: which signal is
//! a decline (and one while ringing), when its copies go, what an outgoing
//! signal does to the room's echo — with the manager's steps the web made —,
//! which requests to call back are open and where „Um Rückruf bitten" stands,
//! the history rows handed in as the adapter cuts them and the places mapped
//! back, byte for byte as the web wrote them.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-small.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Jv) -> Result<Value, String> {
    m.query(Card::App, json!({ "callsmall": { "q": q, "a": a.text() } })).map_err(|e| e.to_string())
}

fn arg(s: &Value, k: &str) -> Jv {
    s["args"][k].as_str().and_then(Jv::parse).unwrap_or(Jv::Null)
}

/// `{ k: v[k], … }` as the adapter writes it (an absent member left out).
fn pick(v: &Jv, keys: &[&str]) -> Jv {
    let mut o = Jv::obj();
    for k in keys {
        if let Some(x) = v.get(k) {
            o.set(k, x.clone());
        }
    }
    Jv::Obj(o)
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

const ROW: &[&str] = &["id", "type", "sender", "callbackRequest", "callDirection", "callDurationSeconds"];

/// The adapter's `rows(history)`; `None` where reading a row throws.
fn rows(history: &Jv) -> Option<Vec<Jv>> {
    let Jv::Arr(l) = history else { panic!("history no list") };
    l.iter().map(|m| if matches!(m, Jv::Null) { None } else { Some(pick(m, ROW)) }).collect()
}

fn row_at(history: &Jv, at: &Value) -> Jv {
    let Jv::Arr(l) = history else { unreachable!() };
    at.as_u64().map_or(Jv::Null, |i| l[i as usize].clone())
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 200);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let ret = s["ret"].as_str();
        let mut calls: Vec<Value> = Vec::new();
        let got: Result<String, String> = match f {
            "decline" => ask(&m, "decline", obj(vec![("signal", pick(&arg(s, "signal"), &["action", "reason"]))])).map(|v| v.to_string()),
            "declineOfRinging" => {
                let mut a = vec![("signal", pick(&arg(s, "signal"), &["action", "reason"]))];
                if s["args"]["state"].is_string() {
                    a.push(("state", arg(s, "state")));
                }
                ask(&m, "declineOfRinging", obj(a)).map(|v| v.to_string())
            }
            "echoMs" => ask(&m, "echoMs", obj(vec![])).map(|v| v.to_string()),
            "sendEcho" => {
                let signal = arg(s, "signal");
                ask(&m, "sendEcho", obj(vec![("signal", pick(&signal, &["action", "reason", "nonce"]))])).map(|v| {
                    let way = v.as_str().unwrap().to_string();
                    match way.as_str() {
                        "stop" => calls.push(json!(["stop", "room-1"])),
                        "start" => calls.push(json!(["start", "room-1", true])),
                        "none" => {}
                        other => panic!("{name}: way {other}"),
                    }
                    calls.push(json!(["held"]));
                    let kept = match signal.get("nonce") {
                        None => Jv::Null,
                        Some(_) => Jv::Bool(way != "start"),
                    };
                    obj(vec![("sent", Jv::Bool(false)), ("nonceKept", kept)]).text()
                })
            }
            "callbacks" | "unanswered" | "isOpen" => {
                let history = arg(s, "history");
                match rows(&history) {
                    None => Err("TypeError: Cannot read properties of null".into()),
                    Some(rows) => {
                        let mut a = vec![("rows", Jv::Arr(rows))];
                        if f == "isOpen" && s["args"]["id"].is_string() {
                            a.push(("id", arg(s, "id")));
                        }
                        ask(&m, f, obj(a)).map(|v| match f {
                            "callbacks" => obj(vec![("mine", row_at(&history, &v["mine"])), ("theirs", row_at(&history, &v["theirs"]))]).text(),
                            "unanswered" => match row_at(&history, &v) {
                                Jv::Null => "null".into(),
                                r => r.get("id").map_or("undefined".into(), Jv::text),
                            },
                            _ => v.to_string(),
                        })
                    }
                }
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        match (ret, got) {
            (Some(r), Err(e)) if r.starts_with("throws ") => assert!(e.contains(&format!("{}:", &r[7..])), "{name}: {e}"),
            (Some(r), Ok(t)) => assert_eq!(t, r, "{name}"),
            // `undefined` on the web: a call line without an id.
            (None, Ok(t)) => assert_eq!(t, "undefined", "{name}"),
            (r, g) => panic!("{name}: web {r:?}, core {g:?}"),
        }
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what the manager did");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 7, "{seen:?}");
    assert!(seen["decline"] >= 80 && seen["isOpen"] >= 100 && seen["sendEcho"] >= 10, "{seen:?}");
}
