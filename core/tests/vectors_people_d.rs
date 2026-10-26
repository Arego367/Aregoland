//! Card 4's person index and person purge, against the web app's vectors
//! (people-person-index/-purge.json, 3882d; writer
//! `scripts/native-shared/vectors/people-d.ts`, written before the web ran
//! them on the core): every step replays through the JSON face as the web's
//! adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part: it hands in what the web gathered (the
//! device lists with their attested part, the server's family groups, the
//! proven pairs, the call log) and answers the core's `{need}` with the heads
//! the web's lineage gave — after checking the core asked for exactly the keys
//! the web asked for, in the same order.

mod people_rig;

use std::sync::atomic::Ordering;

use people_rig::*;
use serde_json::{json, Value};

/// The gathered inputs as the adapter sends them: JSON text each.
fn wire(input: &Value) -> Value {
    json!({
        "rosters": input["rosters"].to_string(),
        "verbund": input["verbund"].to_string(),
        "pairs": input["pairs"].to_string(),
    })
}

fn with(mut a: Value, more: Value) -> Value {
    for (k, v) in more.as_object().unwrap() {
        a[k] = v.clone();
    }
    a
}

/// The adapter's index object, asked for each id of the step.
fn answers(index: &Value, ask: &Value) -> Value {
    let persons = index["persons"].as_array().unwrap();
    let main: Vec<&str> = index["main"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let out: Vec<Value> = ask
        .as_array()
        .unwrap()
        .iter()
        .map(|id| {
            let id = id.as_str().unwrap();
            let found = persons.iter().find(|p| p[1].as_array().unwrap().iter().any(|m| m == id));
            let (person, members): (String, Vec<String>) = match found {
                Some(p) => (s(&p[0]), p[1].as_array().unwrap().iter().map(s).collect()),
                None => (id.to_string(), vec![id.to_string()]),
            };
            let devices: Vec<Value> = members.iter().map(|m| json!({ "deviceId": m, "isMain": main.contains(&m.as_str()) })).collect();
            json!({ "id": id, "person": person, "devices": devices, "main": main.contains(&id) })
        })
        .collect();
    Value::Array(out)
}

fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap(),
        other => other.clone(),
    }
}

#[test]
fn person_index_replay() {
    let doc = vectors("person-index");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("person-index", &name, i, st);
                continue;
            }
            assert_eq!(st["op"], "fold");
            let q = with(json!({ "q": "index", "proven": st["proven"] }), wire(&st["in"]));
            let mut got = thrown(r.ask("persons", q.clone()));
            let heads = st["in"]["heads"].as_array().unwrap();
            if let Ok(a) = &got {
                if let Some(need) = a.get("need") {
                    let web: Vec<Value> = heads.iter().map(|h| h[0].clone()).collect();
                    assert_eq!(need["heads"], Value::Array(web), "person-index {name} step {i}: the keys asked");
                    got = thrown(r.ask("persons", with(q, json!({ "heads": Value::Array(heads.clone()).to_string() }))));
                } else {
                    assert!(heads.is_empty(), "person-index {name} step {i}: the web asked heads the core did not");
                }
            }
            let got = match got {
                Ok(index) => answers(&index, &st["ask"]),
                Err(t) => t,
            };
            assert_eq!(got, parsed(&st["ret"]), "person-index {name} step {i}: answer");
            r.check_after("person-index", &name, i, st);
        }
    }
}

#[test]
fn person_purge_replay() {
    let doc = vectors("person-purge");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("person-purge", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "targets" => {
                    let q = with(json!({ "q": "targets", "id": st["id"], "extra": st["extra"] }), wire(&st["in"]));
                    Value::String(r.ask("persons", q).unwrap().to_string())
                }
                "kids" => {
                    r.act("persons", json!({ "op": "kids", "ids": st["ids"] })).unwrap();
                    Value::Null
                }
                "traces" => r.ask("persons", json!({ "q": "traces", "calls": st["in"]["calls"].to_string() })).unwrap(),
                other => panic!("no op {other}"),
            };
            match st["op"].as_str().unwrap() {
                // The trace list is compared as the text it is (member order included).
                "traces" => assert_eq!(got, st["ret"], "person-purge {name} step {i}: answer"),
                _ => assert_eq!(parsed(&got), parsed(&st["ret"]), "person-purge {name} step {i}: answer"),
            }
            r.check_after("person-purge", &name, i, st);
        }
    }
}
