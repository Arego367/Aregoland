//! Card 0's part `delivery`, where a tapped notification leads (4454ay),
//! against the web app's own run (`vectors/notification-tap.json`, writer
//! `scripts/native-shared/vectors/notification-tap.ts`): every step replayed
//! through the JSON face as `notification-tap.ts` and `notification-start.ts`
//! now drive it — the targets read and built, the reservation's answers and
//! diagnostic lines on the web's clock, the shell's taps by their numbers, the
//! first screen and chat over the web's chat lists.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: f64 = 1_792_584_000_000.0; // FIXED_NOW of the writer's env (2026-10-21T12:00:00Z)

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/notification-tap.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?}"),
    }
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?}"),
    }
}

fn args(step: &Value) -> Option<Value> {
    let a = step["args"].as_str().unwrap();
    (a != "(undefined)").then(|| serde_json::from_str(a).unwrap())
}

/// A raw target as the adapter hands it in: a text as itself, else as JSON text.
fn decode(m: &AppModel, raw: Option<&Value>) -> Value {
    match raw {
        None => ask(m, json!({ "q": "ntDecode", "raw": null, "form": "value" })),
        Some(Value::String(s)) => ask(m, json!({ "q": "ntDecode", "raw": s, "form": "text" })),
        Some(v) => ask(m, json!({ "q": "ntDecode", "raw": v.to_string(), "form": "value" })),
    }
}

fn claim_lines(step: &Value) -> Vec<Value> {
    step["events"].as_array().unwrap().iter().filter(|e| e["event"] == "aregoland-notification-tap-claim").map(|e| e["detail"].clone()).collect()
}

fn resolved_lines(step: &Value) -> Vec<Value> {
    step["events"].as_array().unwrap().iter().filter(|e| e["event"] == "aregoland-notification-target-resolved").map(|e| e["detail"].clone()).collect()
}

fn line_of(v: &Value) -> Vec<Value> {
    if v.is_null() { vec![] } else { vec![v.clone()] }
}

#[test]
fn every_step_as_the_web_went() {
    let v = vectors();
    let mut m = model();
    let mut chats: Vec<Value> = vec![];
    let mut last_tid: Option<f64> = None;
    let mut counted = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let what = step["do"].as_str().unwrap();
        let now = T0 + step["now"].as_f64().unwrap();
        let a = args(step);
        let at = format!("step {i} {what} {}", step["args"]);
        match what {
            "decode" => {
                let a = a.as_ref().filter(|x| !x.is_null());
                let got = if step["args"] == "null" { decode(&m, Some(&Value::Null)) } else { decode(&m, a) };
                assert_eq!(got, step["ret"], "{at}");
            }
            w if w.starts_with("build:") => {
                let a = a.unwrap();
                let a = a.as_array().unwrap();
                let s = |k: usize| a.get(k).cloned().filter(|x| x.is_string()).unwrap_or(Value::Null);
                let q = match &w[6..] {
                    "kreis" if a[0].get("kids").is_some() => json!({ "q": "ntBuild", "kind": "kreis", "a": null, "b": null, "kids": true }),
                    "kreis" => json!({ "q": "ntBuild", "kind": "kreis", "a": a[0]["groupId"], "b": null }),
                    k => json!({ "q": "ntBuild", "kind": k, "a": s(0), "b": s(1) }),
                };
                assert_eq!(ask(&m, q), step["ret"], "{at}");
            }
            "tap:note" => {
                let t = a.filter(|x| !x.is_null()).map(|t| t.to_string());
                let line = act(&mut m, json!({ "op": "ntNote", "target": t, "now": now }));
                assert_eq!(line_of(&line), claim_lines(step), "{at}");
            }
            "tap:claim" => {
                let r = act(&mut m, json!({ "op": "ntClaim", "chat": a.unwrap(), "now": now }));
                assert_eq!(r["claimed"], step["ret"], "{at}");
                assert_eq!(line_of(&r["probe"]), claim_lines(step), "{at}");
            }
            "tap:notHere" => {
                let line = act(&mut m, json!({ "op": "ntNotHere", "reason": a.unwrap(), "now": now }));
                assert_eq!(line_of(&line), claim_lines(step), "{at}");
            }
            "tap:drop" => {
                let reason = match a.unwrap().as_str().unwrap() {
                    "(default)" => "navigated".to_string(),
                    r => r.to_string(),
                };
                let line = act(&mut m, json!({ "op": "ntDrop", "reason": reason, "now": now }));
                assert_eq!(line_of(&line), claim_lines(step), "{at}");
            }
            "tap:circle" => {
                let when = match a.as_ref().and_then(Value::as_str) {
                    Some("T0+364s") => T0 + 364_000.0,
                    Some("T0+365s+1") => T0 + 365_001.0,
                    _ => now,
                };
                assert_eq!(act(&mut m, json!({ "op": "ntCircle", "now": when })), step["ret"], "{at}");
            }
            "click" => {
                let detail = a.unwrap_or(Value::Null);
                let target = decode(&m, detail.get("target"));
                let tid = detail.get("tid").and_then(Value::as_f64);
                let verdict = ask(&m, json!({ "q": "ntVerdict", "decoded": !target.is_null(), "tid": tid, "last": last_tid }));
                let outcome = step["events"].as_array().unwrap().iter().find(|e| e["event"] == "aregoland-notification-tap").unwrap()["detail"]["outcome"].as_str().unwrap().to_string();
                let want = match outcome.as_str() {
                    "buffered" | "delivered" => "take",
                    o => o,
                };
                assert_eq!(verdict, want, "{at}");
                if want == "take" {
                    let line = act(&mut m, json!({ "op": "ntNote", "target": target.to_string(), "now": now }));
                    assert_eq!(line_of(&line), claim_lines(step), "{at}");
                }
                counted += 1;
            }
            "sw" => {
                let data = a.unwrap();
                if data.get("type").and_then(Value::as_str) == Some("notification-click") {
                    let target = decode(&m, data["payload"].get("target"));
                    let t = (!target.is_null()).then(|| target.to_string());
                    let line = act(&mut m, json!({ "op": "ntNote", "target": t, "now": now }));
                    assert_eq!(line_of(&line), claim_lines(step), "{at}");
                }
            }
            "inbox:init" => {
                // the address's fragment `{"screen":"family"}`: a real tap, noted (no line: not a message)
                let t = decode(&m, Some(&json!("{\"screen\":\"family\"}")));
                assert_eq!(t, json!({ "screen": "family" }));
                let line = act(&mut m, json!({ "op": "ntNote", "target": t.to_string(), "now": now }));
                assert_eq!(line_of(&line), claim_lines(step), "{at}");
            }
            "chats" => {
                chats = step["ret"].as_array().unwrap().iter().map(|c| json!({ "id": c["id"], "group": c["isGroup"], "unread": c["unread"], "sortKey": c["sortKey"] })).collect();
            }
            "start:chat" => {
                let r = ask(&m, json!({ "q": "ntStart", "part": "chat", "target": a.unwrap().to_string(), "chats": chats, "now": now }));
                let id = r["chat"].as_u64().map(|i| chats[i as usize]["id"].clone()).unwrap_or(Value::Null);
                assert_eq!(id, if step["ret"].is_null() { Value::Null } else { step["ret"]["id"].clone() }, "{at}");
                assert_eq!(line_of(&r["resolved"]), resolved_lines(step), "{at}");
            }
            "start:screen" => {
                let r = ask(&m, json!({ "q": "ntStart", "part": "screen", "target": a.unwrap().to_string(), "chats": chats, "now": now }));
                assert_eq!(r, step["ret"], "{at}");
            }
            "start:state" if step["ret"].is_null() => {}
            "start:state" => {
                let r = ask(&m, json!({ "q": "ntStart", "part": "state", "target": a.unwrap().to_string(), "chats": chats, "now": now }));
                assert_eq!(r["screen"], step["ret"]["screen"], "{at}");
                let id = r["chat"].as_u64().map(|i| chats[i as usize]["id"].clone()).unwrap_or(Value::Null);
                let want = if step["ret"]["chat"].is_null() { Value::Null } else { step["ret"]["chat"]["id"].clone() };
                assert_eq!(id, want, "{at}");
                assert_eq!(line_of(&r["resolved"]), resolved_lines(step), "{at}");
            }
            "start:fallback" => {
                assert_eq!(ask(&m, json!({ "q": "ntStart", "part": "fallback", "chats": chats, "now": now })), step["ret"], "{at}");
            }
            // the buffer, the listener and the delivery are the platform's
            "peek" | "listen" | "received" | "deliver" | "unlisten" => {}
            other => panic!("unknown step {other}"),
        }
        last_tid = step["tid"].as_str().and_then(|t| t.parse::<f64>().ok()).filter(|n| n.is_finite());
    }
    assert!(counted > 5, "the shell's taps were replayed");
}


#[test]
fn the_windows_are_the_webs() {
    let m = model();
    assert_eq!(ask(&m, json!({ "q": "ntNames" })), json!({ "ttlMs": 30_000, "coarseTtlMs": 180_000, "freshMs": 600_000 }));
}
