//! Card 4's Menschen lists, against the web app's vectors
//! (people-menschen-tabs/-settings/-gates/-list.json, 3882x; writer
//! `scripts/native-shared/vectors/people-x.ts`, written before the web ran
//! them on the core): every step replays through the JSON face as the web's
//! adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part: it hands in what the web gathered (the
//! further identity's answer, card 0's „decides for itself", the list's
//! inputs) and answers the core's `{need}` as the writer answered the web —
//! card 2's self-unlock and the person inputs for a gate, the names, request
//! names, previews and hidden rows for the list — after checking the core
//! asked for exactly what the web asked for.

mod people_rig;

use std::collections::BTreeSet;
use std::sync::atomic::Ordering;

use people_rig::*;
use serde_json::{json, Value};

fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap(),
        other => other.clone(),
    }
}

/// An answer as the web recorded it: JSON text, or the thrown error.
fn rec(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(Value::String(t)) if t.starts_with('{') || t.starts_with('[') => Value::String(t),
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

fn set(v: &Value) -> BTreeSet<String> {
    v.as_array().unwrap().iter().map(s).collect()
}

/// `slice(0, 4)` of an ASCII id.
fn four(id: &str) -> &str {
    &id[..id.len().min(4)]
}

fn steps(doc: &Value, file: &str, mut each: impl FnMut(&mut Rig, &str, usize, &Value) -> Value) {
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after(file, &name, i, st);
                continue;
            }
            let got = each(&mut r, &name, i, st);
            assert_eq!(parsed(&got), parsed(&st["ret"]), "{file} {name} step {i} ({}): answer", st["op"]);
            r.check_after(file, &name, i, st);
        }
    }
}

#[test]
fn menschen_tabs_replay() {
    let doc = vectors("menschen-tabs");
    steps(&doc, "menschen-tabs", |r, _, _, st| match st["op"].as_str().unwrap() {
        "load" => rec(thrown(r.ask("menschen", json!({ "q": "tabs" })))),
        "save" => rec(thrown(r.act("menschen", json!({ "op": "saveTabs", "tabs": st["tabs"] })))),
        "active" => rec(thrown(r.ask("menschen", json!({ "q": "active" })))),
        "saveActive" => rec(thrown(r.act("menschen", json!({ "op": "saveActive", "id": st["id"] })))),
        other => panic!("no op {other}"),
    });
    let r = rig();
    for m in doc["matches"].as_array().unwrap() {
        let mut q = json!({ "q": "match", "entry": m["entry"], "filter": m["filter"] });
        if !m["live"].is_null() {
            q["live"] = json!(m["live"].to_string());
        }
        assert_eq!(r.ask("menschen", q).unwrap(), m["ret"], "match {m}");
    }
}

#[test]
fn menschen_settings_replay() {
    let doc = vectors("menschen-settings");
    steps(&doc, "menschen-settings", |r, name, i, st| {
        let events = st["events"].as_array().unwrap().len();
        match st["op"].as_str().unwrap() {
            "gGet" => rec(thrown(r.ask("menschen", json!({ "q": "group", "id": st["id"] })))),
            "gSet" => rec(thrown(r.act("menschen", json!({ "op": "setGroup", "id": st["id"], "patch": st["patch"] })))),
            "gRemove" => rec(thrown(r.act("menschen", json!({ "op": "removeGroup", "id": st["id"] })))),
            "gMove" => rec(thrown(r.act("menschen", json!({ "op": "moveGroup", "from": st["from"], "to": st["to"] })))),
            "rGet" => rec(thrown(r.ask("menschen", json!({ "q": "room", "id": st["id"] })))),
            "rSet" => rec(thrown(r.act("menschen", json!({ "op": "setRoom", "id": st["id"], "patch": st["patch"] })))),
            "uLoad" => rec(thrown(r.ask("menschen", json!({ "q": "unknown", "self": st["in"]["self"] })))),
            "uRead" => rec(thrown(r.ask("menschen", json!({ "q": "unknownSetting" })))),
            "uSet" => {
                r.act("menschen", json!({ "op": "setUnknown", "value": st["value"] })).unwrap();
                assert_eq!(events, 1, "{name} step {i}: setting always tells");
                Value::Null
            }
            "uApply" => {
                let a = r.act("menschen", json!({ "op": "applyUnknown", "value": st["value"].to_string() })).unwrap();
                assert_eq!(a["set"] == json!(true), events == 1, "{name} step {i}: the change event follows a write");
                Value::Null
            }
            // 4936o: the calls rule.
            "cLoad" => rec(thrown(r.ask("menschen", json!({ "q": "unknownCalls", "self": st["in"]["self"] })))),
            "cRead" => rec(thrown(r.ask("menschen", json!({ "q": "unknownCallsSetting" })))),
            "cSet" => {
                r.act("menschen", json!({ "op": "setUnknownCalls", "value": st["value"] })).unwrap();
                assert_eq!(events, 1, "{name} step {i}: setting always tells");
                Value::Null
            }
            "cApply" => {
                let a = r.act("menschen", json!({ "op": "applyUnknownCalls", "value": st["value"].to_string() })).unwrap();
                assert_eq!(a["set"] == json!(true), events == 1, "{name} step {i}: the change event follows a write");
                Value::Null
            }
            other => panic!("no op {other}"),
        }
    });
}

#[test]
fn menschen_gates_replay() {
    let doc = vectors("menschen-gates");
    steps(&doc, "menschen-gates", |r, name, i, st| {
        let inn = &st["in"];
        let mut q = json!({
            "q": "gate",
            "kind": if st["op"] == "unknown" { json!("unknown") } else { st["kind"].clone() },
            "id": st["id"], "me": r.me, "self": inn["self"],
            "further": inn["further"].get("known").cloned().unwrap_or(Value::Null),
        });
        let mut asked = (false, false);
        let got = loop {
            let a = r.ask("menschen", q.clone()).unwrap();
            match a.get("need").and_then(Value::as_str) {
                None => break a,
                Some("persons") => {
                    asked.0 = true;
                    for k in ["rosters", "verbund", "pairs"] {
                        q[k] = json!(inn["persons"][k].to_string());
                    }
                }
                Some("canSelf") => {
                    asked.1 = true;
                    q["canSelf"] = inn["canSelf"].clone();
                }
                Some(other) => panic!("{name} step {i}: needs {other}"),
            }
        };
        assert_eq!(asked.0, st["asked"]["persons"] == json!(true), "{name} step {i}: the persons asked");
        assert_eq!(asked.1, st["asked"]["canSelf"] == json!(true), "{name} step {i}: the self-unlock asked");
        Value::String(got.to_string())
    });
}

#[test]
fn menschen_list_replay() {
    let doc = vectors("menschen-list");
    steps(&doc, "menschen-list", |r, name, i, st| {
        let hidden_ids = set(&st["hiddenIds"]);
        let mut answers = json!({ "names": [], "requests": [], "previews": [] });
        let mut hidden: Option<Vec<String>> = None;
        let mut need_sets: [BTreeSet<String>; 4] = Default::default();
        let got = loop {
            let mut q = json!({
                "q": "build", "g": st["in"], "me": r.me,
                "names": answers["names"].to_string(), "requests": answers["requests"].to_string(), "previews": answers["previews"].to_string(),
            });
            if let Some(h) = &hidden {
                q["hidden"] = json!(json!(h).to_string());
            }
            let a = thrown(r.ask("list", q));
            let need = match &a {
                Ok(Value::Object(o)) if o.contains_key("need") => o["need"].clone(),
                _ => break rec(a),
            };
            for id in need["names"].as_array().unwrap() {
                let id = s(id);
                need_sets[0].insert(id.clone());
                answers["names"].as_array_mut().unwrap().push(json!([id, format!("Name {}", four(&id))]));
            }
            for req in need["requests"].as_array().unwrap() {
                let t = s(req);
                need_sets[1].insert(t.clone());
                let dev = s(&serde_json::from_str::<Value>(&t).unwrap()["deviceId"]);
                answers["requests"].as_array_mut().unwrap().push(json!([t, format!("Anfrage-Name {}", four(&dev))]));
            }
            for p in need["previews"].as_array().unwrap() {
                let p = s(p);
                need_sets[2].insert(p.clone());
                answers["previews"].as_array_mut().unwrap().push(json!([p.clone(), format!("Von {p} empfohlen")]));
            }
            let h = set(&need["hidden"]);
            if !h.is_empty() {
                need_sets[3].extend(h.iter().cloned());
                hidden = Some(h.into_iter().filter(|x| hidden_ids.contains(x)).collect());
            }
        };
        for (n, k) in ["names", "requests", "previews", "hidden"].iter().enumerate() {
            assert_eq!(need_sets[n], set(&st["asked"][k]), "menschen-list {name} step {i}: the {k} asked");
        }
        got
    });
}
