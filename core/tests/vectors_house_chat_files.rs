//! House chat large files and the attachment records, slice d, against the
//! web app's vectors (house-chat-files.json, 4014d; writer
//! `scripts/native-shared/vectors/house-chat-files.ts`, written before the
//! web ran them on the core). The cases are one function each, other cards'
//! answers from `facts` (the device's auto-fetch limit, the providers that
//! transfer directly); the scenarios replay the consent store and the wanted
//! transfers through the JSON face — the same answers and stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-chat-files.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn answer(facts: &Value, f: &str, args: &[Value]) -> Value {
    match f {
        "mayAutoFetch" => {
            let limit = facts["mayFetch"].as_f64().unwrap_or(0.0);
            json!(limit > 0.0 && args[0].as_f64().is_some_and(|s| s <= limit))
        }
        "direct" => json!(facts["direct"].as_array().is_some_and(|d| d.contains(&args[0]))),
        other => panic!("asked {other}"),
    }
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, facts: &Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let parsed: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())).collect();
            answers.insert(n["key"].as_str().unwrap().into(), answer(facts, n["fn"].as_str().unwrap(), &parsed));
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_chat_files_cases() {
    let doc = doc();
    let mut r = rig();
    let cases = doc["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let f = c["fn"].as_str().unwrap();
        let got = match call(&mut r.m, f, c["args"].as_object().unwrap(), 0, false, c.get("facts").unwrap_or(&json!({}))) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("case {i} ({f}): {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("case {i} ({f}): {e}"),
        };
        assert_eq!(got, c["ret"], "house-chat-files case {i} ({f} {})", Value::Object(c["args"].as_object().unwrap().clone()));
    }
    assert!(cases.len() >= 600, "{} cases", cases.len());
}

#[test]
fn house_chat_files_scenarios() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-chat-files", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "has" => ("hasFileConsent", false, &["channelId", "msgId"]),
                "remember" => ("rememberFileConsent", true, &["channelId", "msgId"]),
                "forget" => ("forgetFileConsent", true, &["channelId", "msgId"]),
                "auto" => ("shouldAutoRequestFrom", false, &["channelId", "msg"]),
                "wanted" => ("collectWantedFileTransfers", false, &[]),
                other => panic!("house-chat-files: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            let facts = json!({ "mayFetch": st["limit"].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()).unwrap_or(json!(0)) });
            let got = match thrown(call(&mut r.m, fun, &args, now, write, &facts)) {
                Ok(Value::String(t)) => serde_json::from_str(&t).unwrap(),
                Ok(Value::Null) => Value::Null,
                Ok(v) => panic!("{op}: {v}"),
                Err(t) => t,
            };
            assert_eq!(got, st["ret"], "house-chat-files {name} step {i} ({op}): answer");
            r.check_after("house-chat-files", &name, i, st);
        }
    }
    assert!(steps >= 30, "house-chat-files: {steps} steps");
}
