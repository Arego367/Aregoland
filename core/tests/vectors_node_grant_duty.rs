//! The founder's grant duty against the web app's vectors (node-grant-duty.json,
//! 4930p; writer `scripts/native-shared/vectors/node-grant-duty.ts`, written
//! from `node-grant-duty.ts` before it ran on the core on real founder pieces
//! with the server played). Each step carries its situation; the replay asks
//! card 6's part `roles` the questions the adapter asks (`grantDutyDue`,
//! `grantDutyActs` with `dead`/`acts` answered from the situation,
//! `grantDutyListed`, `grantDutyStill`, `grantDutyTo`) and must come to what
//! the web did: whether the list was read, an unread list, a house left alone,
//! and the members the new grants went to.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/node-grant-duty.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question to its end, the web's rules answered from `answer`.
fn ask(m: &AppModel, q: &str, args: &[(&str, Value)], answer: &dyn Fn(&str) -> Value) -> Value {
    let mut answers = Map::new();
    loop {
        let mut o = Map::new();
        o.insert("q".into(), json!(q));
        o.insert("clock".into(), json!("0"));
        for (k, v) in args {
            o.insert((*k).into(), json!(v.to_string()));
        }
        o.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": o })).unwrap();
        let Some(need) = out.get("need") else { return serde_json::from_str(out.as_str().unwrap()).unwrap() };
        for n in need.as_array().unwrap() {
            answers.insert(n["key"].as_str().unwrap().into(), answer(n["fn"].as_str().unwrap()));
        }
    }
}

#[test]
fn every_decision_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 12);
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let none = |_: &str| Value::Null;
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let sit = &s["situation"];
        let ret: Value = serde_json::from_str(s["ret"].as_str().unwrap()).unwrap();
        let due = ask(&m, "grantDutyDue", &[("busy", sit["busy"].clone()), ("force", sit["force"].clone()), ("now", sit["now"].clone()), ("last", sit["last"].clone())], &none);
        if sit["busy"] == json!(true) {
            assert_eq!(due, json!(false), "{name}: a run for the house is under way");
            assert_eq!(ret, json!({ "signed": 0, "posted": 0 }), "{name}");
            continue;
        }
        let acts = sit["acts"].clone();
        let acting = if due == json!(true) {
            ask(&m, "grantDutyActs", &[("space", sit["space"].clone()), ("spaceId", json!("h"))], &|f| if f == "dead" { json!(false) } else { acts.clone() })
        } else {
            json!(false)
        };
        let reads = s["listReads"].as_u64().unwrap();
        if acting != json!(true) {
            assert_eq!(reads, 0, "{name}: no list read");
            assert_eq!(ret, json!({ "signed": 0, "posted": 0 }), "{name}");
            continue;
        }
        assert_eq!(reads, 1, "{name}: the list is read");
        let listed = ask(&m, "grantDutyListed", &[("nodes", if sit["listed"] == json!(false) { Value::Null } else { json!([]) })], &none);
        if listed == json!("unread") {
            assert_eq!(ret["unread"], json!(true), "{name}");
            continue;
        }
        if sit.get("still") == Some(&json!(false)) {
            let still = ask(&m, "grantDutyStill", &[("before", json!({ "founderId": "me" })), ("now", json!({ "founderId": "AC-NEW-FOUNDER-00000000" }))], &none);
            assert_eq!(still, json!(false), "{name}");
            assert_eq!(ret, json!({ "signed": 0, "posted": 0 }), "{name}");
            continue;
        }
        if ret["signed"].as_u64().unwrap() > 0 {
            let members: Vec<Value> = sit["members"].as_array().unwrap().iter().map(|d| json!({ "deviceId": d })).collect();
            let mut to: Vec<String> = ask(&m, "grantDutyTo", &[("members", Value::Array(members)), ("me", json!("me"))], &none).as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
            to.sort();
            assert_eq!(json!(to), s["sentTo"], "{name}: the members it went to");
        } else {
            assert_eq!(s["sentTo"], json!([]), "{name}");
        }
    }
}
