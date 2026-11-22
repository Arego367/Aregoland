//! Card 10's Nest door flow (5200g, `core/src/cards/cloud/nest_auth_flow.rs`)
//! against the web app's vectors (nest-auth-flow.json; writer
//! `scripts/native-shared/vectors/nest-auth-flow.ts`, written before
//! `nest-auth.ts` ran on the core). The rest answers with the remembered
//! origins and the five-minute „no", the retry and hand-over decisions, the
//! sealed answers' checks and the envelope heads replay here from the
//! scripted answers; the seals (fresh keys) are held byte for byte through
//! the web adapter, the rules asserted in `attack_nest_auth_flow.rs`.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The writer's script, as it stands in `nest-auth-flow.ts` (the file records names and results).
fn rest_script(name: &str) -> (Value, Value, bool, f64, Option<&'static str>) {
    // (health answer, open health answer, no door, minutes after, stored)
    let ok = |b: Value| json!({ "status": 200, "body": b });
    let text = |t: &str| json!({ "status": 200, "text": t });
    match name {
        "says rest" => (ok(json!({ "ok": true, "rest": 1 })), Value::Null, false, 1.0, None),
        "remembered, says no now" => (ok(json!({ "ok": true })), Value::Null, false, 1.0, None),
        "says no" => (ok(json!({ "ok": true, "rest": 0 })), Value::Null, false, 1.0, None),
        "no again within 5 min" => (ok(json!({ "ok": true, "rest": 1 })), Value::Null, false, 4.0, None),
        "asked again after 5 min" => (ok(json!({ "ok": true, "rest": 1 })), Value::Null, false, 6.0, None),
        "rest as text" => (ok(json!({ "rest": "1" })), Value::Null, false, 1.0, None),
        "body no object" => (text("5"), Value::Null, false, 1.0, None),
        "body not readable" => (text("kaputt"), Value::Null, false, 1.0, None),
        "body null" => (text("null"), Value::Null, false, 1.0, None),
        "no door, open health cannot seal" => (Value::Null, ok(json!({ "ok": true })), true, 1.0, None),
        "no door, open health seals" => (Value::Null, ok(json!({ "ok": true, "seal": 1 })), true, 1.0, None),
        "no door, open health down" => (Value::Null, json!({ "status": 500 }), true, 1.0, None),
        "no door, open health no JSON" => (Value::Null, text("x"), true, 1.0, None),
        "no door, open health throws" => (Value::Null, json!("throw"), true, 1.0, None),
        "health throws" => (json!("throw"), Value::Null, false, 1.0, None),
        "health 500" => (json!({ "status": 500 }), ok(json!({ "seal": 1 })), false, 1.0, None),
        _ => (Value::Null, Value::Null, false, 1.0, Some("stored")),
    }
}

#[test]
fn nest_auth_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-auth-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestAuthFlow": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let body_of = |a: &Value| -> Value {
        match a.get("text").and_then(Value::as_str) {
            Some(t) => serde_json::from_str(t).unwrap_or(Value::Null),
            None => a.get("body").cloned().unwrap_or(Value::Null),
        }
    };
    let mut n = 0;
    // The rest answers in order, with this device's memory carried along.
    let mut stored = json!("[]");
    let mut no: HashMap<String, f64> = HashMap::new();
    let mut now = 0.0;
    for (i, r) in doc["rest"].as_array().unwrap().iter().enumerate() {
        let name = r["name"].as_str().unwrap();
        let (health, open, no_door, after, preset) = rest_script(name);
        now += after * 60_000.0;
        if preset.is_some() {
            stored = json!(r["stored"].as_str().unwrap()); // the last steps lay their own list; checked by the adapter
            continue;
        }
        let port = [1, 1, 2, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13][i];
        let origin = format!("http://192.168.1.50:{port}");
        let list = ask(json!({ "q": "restOrigins", "stored": stored.to_string() }));
        let got = if list.as_array().unwrap().iter().any(|o| o == &json!(origin)) {
            json!("yes")
        } else if ask(json!({ "q": "restAsked", "askedAt": no.get(&origin).map(|a| json!(a)).unwrap_or(Value::Null).to_string(), "now": now })) == true {
            json!("no")
        } else if health == json!("throw") {
            json!("unknown")
        } else {
            let ok = !no_door && health["status"] == 200;
            let body = if ok { body_of(&health) } else { Value::Null };
            let mut a = ask(json!({ "q": "restAnswer", "ok": ok, "body": body.to_string(), "noSeal": "null" }));
            if a["answer"] == "askOpen" {
                let says = if open == json!("throw") { false } else {
                    let ok2 = open["status"] == 200;
                    ask(json!({ "q": "noSealSays", "ok": ok2, "body": if ok2 { body_of(&open) } else { Value::Null }.to_string() })) == true
                };
                a = ask(json!({ "q": "restAnswer", "ok": ok, "body": body.to_string(), "noSeal": says.to_string() }));
            }
            if a["answer"] == "yes" {
                let l = ask(json!({ "q": "restRemember", "list": list.to_string(), "origin": origin }));
                if !l.is_null() {
                    stored = json!(l.to_string());
                }
            }
            if a["clearNo"] == true { no.remove(&origin); }
            if a["noteNo"] == true { no.insert(origin.clone(), now); }
            a["answer"].clone()
        };
        assert_eq!(got, r["ret"], "{name}");
        assert_eq!(stored, json!(r["stored"].as_str().unwrap()), "{name}");
        n += 1;
    }
    // A request's retry and the hand-over a 401 starts.
    for r in doc["retry"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let sealed_calls = r["calls"].as_array().unwrap().iter().filter(|c| c.as_str().unwrap().starts_with("sealed")).count();
        match name {
            "dead line once" | "dead line twice" => assert_eq!((ask(json!({ "q": "retry", "aborted": false, "healthDown": false })), sealed_calls), (json!(true), 2)),
            "health down too" => assert_eq!((ask(json!({ "q": "retry", "aborted": false, "healthDown": true })), sealed_calls), (json!(false), 1)),
            "cut by its caller" => assert_eq!((ask(json!({ "q": "retry", "aborted": true, "healthDown": false })), sealed_calls), (json!(false), 1)),
            _ => {
                let st = r["ret"]["status"].as_f64().unwrap();
                let err = serde_json::from_str::<Value>(r["ret"]["body"].as_str().unwrap()).ok().and_then(|b| b.get("error").cloned()).unwrap_or(Value::Null);
                let due = ask(json!({ "q": "handoverDue", "status": st, "error": err.to_string() }));
                assert_eq!(due, json!(name == "401 unauthorized"), "{name}");
            }
        }
        n += 1;
    }
    // The sealed answers.
    let heads: HashMap<&str, Value> = [
        ("right", json!({ "status": 200, "headers": { "x-nest-size": "7", "content-type": "text/plain" } })),
        ("another request", json!({ "id": "other", "status": 200 })), ("status 199", json!({ "status": 199 })), ("status 600", json!({ "status": 600 })),
        ("status as text", json!({ "status": "200" })), ("status 200.5", json!({ "status": 200.5 })),
        ("headers not text", json!({ "status": 200, "headers": { "a": 5, "b": null, "c": "ok", "bad header": "x" } })),
        ("headers a list", json!({ "status": 200, "headers": ["a"] })), ("204 with a body", json!({ "status": 204 })),
    ].into_iter().collect();
    for r in doc["sealed"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let Some(h) = heads.get(name) else { continue };
        let id = h.get("id").cloned().unwrap_or(json!("this"));
        let a = ask(json!({ "q": "sealedAnswer", "headId": id.to_string(), "id": "this", "status": h["status"].to_string() }));
        if a["ok"] == false {
            assert_eq!(r["ret"]["throws"], "NestSealedAnswerError", "{name}");
        } else {
            assert_eq!(r["ret"]["status"], a["status"], "{name}");
            if a["noBody"] == true { assert_eq!(r["ret"]["body"], "", "{name}"); }
            let pairs = ask(json!({ "q": "answerHeaders", "h": h.get("headers").unwrap_or(&Value::Null).to_string() }));
            let keys: Vec<&str> = pairs.as_array().unwrap().iter().map(|p| p[0].as_str().unwrap()).filter(|k| !k.contains(' ')).collect();
            let mut want: Vec<&str> = r["ret"]["headers"].as_object().unwrap().keys().map(String::as_str).collect();
            let mut keys = keys;
            keys.sort();
            want.sort();
            assert_eq!(keys, want, "{name}");
        }
        n += 1;
    }
    // The envelope heads.
    for (name, head) in [("right", json!({ "v": 1, "id": "a" })), ("v 2", json!({ "v": 2 })), ("no v", json!({ "id": "a" })), ("a list", json!([1])), ("a text", json!("x")), ("null", Value::Null)] {
        let want = doc["envelopes"].as_array().unwrap().iter().find(|e| e["name"] == name).unwrap();
        assert_eq!(ask(json!({ "q": "envelopeHead", "head": head.to_string() })), json!(!want["ret"].is_null()), "{name}");
        n += 1;
    }
    assert_eq!(n, 16 + 9 + 9 + 6);
}
