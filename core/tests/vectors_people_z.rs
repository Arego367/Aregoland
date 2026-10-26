//! Card 4's guardian relations, against the web app's vectors
//! (people-family-guardians/-children.json, 3882z; writer
//! `scripts/native-shared/vectors/people-z.ts`, written before the web ran
//! them on the core): every step replays through the JSON face as the web's
//! adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part: it hands in what the web gathered (card
//! 11's alias lists, the shared profiles, the two levels of the tier), counts
//! a refused profile write as held when the shelf holds it (`placeLocal`), and
//! fires the change events where the adapters do — checked against the events
//! the web fired. The alias memory card 11 writes after a save of the server
//! list is the adapter's; its store check is left to the adapter's smokes.

mod people_rig;

use std::sync::atomic::Ordering;

use people_rig::*;
use serde_json::{json, Value};

fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap_or(Value::String(t.clone())),
        other => other.clone(),
    }
}

/// A plain answer as the web recorded it (its JSON text).
fn rec(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

/// An answer that is JSON text already (a list, a map, a record).
fn txt(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        other => rec(other),
    }
}

/// `placeLocal(...) !== "nowhere"`: stored, or the shelf holds exactly the text.
fn held(r: &Rig, a: &Value) -> bool {
    a["stored"] == json!(true) || a.get("text").and_then(Value::as_str).is_some_and(|t| r.seen("aregoland_child_profiles").as_deref() == Some(t))
}

fn steps(doc: &Value, file: &str, skip_keys: &[&str], mut each: impl FnMut(&mut Rig, &str, usize, &Value) -> Value) {
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut st = st.clone();
            for k in skip_keys {
                st["after"]["store"].as_object_mut().unwrap().remove(*k);
                st["after"]["shelf"].as_object_mut().unwrap().remove(*k);
            }
            if r.common(&st) {
                r.check_after(file, &name, i, &st);
                continue;
            }
            let got = each(&mut r, &name, i, &st);
            assert_eq!(parsed(&got), parsed(&st["ret"]), "{file} {name} step {i} ({}): answer", st["op"]);
            r.check_after(file, &name, i, &st);
        }
    }
}

#[test]
fn family_guardians_replay() {
    let doc = vectors("family-guardians");
    steps(&doc, "family-guardians", &[], |r, name, i, st| {
        let events = st["events"].as_array().unwrap().len();
        let now = st["now"].clone();
        match st["op"].as_str().unwrap() {
            "aLoad" => txt(thrown(r.ask("family", json!({ "q": "anchors" })))),
            "aIds" => {
                let list: Vec<Value> = serde_json::from_str(r.ask("family", json!({ "q": "anchors" })).unwrap().as_str().unwrap()).unwrap();
                Value::String(json!(list.iter().map(|a| a["id"].clone()).collect::<Vec<_>>()).to_string())
            }
            "aHas" => rec(thrown(r.ask("family", json!({ "q": "anchored", "id": st["id"] })))),
            "aAdd" => {
                let a = r.act("family", json!({ "op": "addAnchor", "id": st["id"], "now": now })).unwrap();
                assert_eq!(a.get("entry").is_some(), events == 1, "{name} step {i}: an added anchor tells");
                Value::String(a["ok"].to_string())
            }
            "aRevoke" => {
                let a = r.act("family", json!({ "op": "revokeAnchor", "id": st["id"], "guardian": st["guardian"] })).unwrap();
                assert_eq!(a == json!(true), events == 1, "{name} step {i}: a removed anchor tells");
                Value::String(a.to_string())
            }
            "admit" => rec(thrown(r.act("family", json!({ "op": "admit", "subject": st["subject"], "ts": st["ts"] })))),
            other => panic!("no op {other}"),
        }
    });
    let r = rig();
    for c in doc["subjects"].as_array().unwrap() {
        assert_eq!(r.ask("family", json!({ "q": "subject", "kind": c["kind"], "id": c["id"] })).unwrap(), c["subject"], "{c}");
    }
    for c in doc["tiers"].as_array().unwrap() {
        let lv = |v: &Value| match v.as_str() {
            None => Value::Null,
            Some("NaN") => json!("NaN"),
            Some(t) => json!(t.parse::<f64>().unwrap()),
        };
        assert_eq!(r.ask("family", json!({ "q": "tier", "local": lv(&c["local"]), "server": lv(&c["server"]) })).unwrap(), c["tier"], "{c}");
    }
}

#[test]
fn family_children_replay() {
    let doc = vectors("family-children");
    // The alias memory is card 11's store, written by the adapter after a save.
    steps(&doc, "family-children", &["aregoland_child_alias_memory"], |r, name, i, st| {
        let events = st["events"].as_array().unwrap().len();
        let inn = &st["in"];
        let me = r.me.clone();
        let id = st["id"].clone();
        let alias_text = |v: &Value| v.to_string();
        match st["op"].as_str().unwrap() {
            "list" => txt(thrown(r.ask("family", json!({ "q": "children" })))),
            "profiles" => txt(thrown(r.ask("family", json!({ "q": "profiles" })))),
            "pGet" => txt(thrown(r.ask("family", json!({ "q": "profile", "id": id, "aliases": alias_text(&inn["aliases"]) })))),
            "pWrite" => {
                // `Object.keys(patch)`, in the order the caller set them.
                let patch = aregoland_core::jsv::jv::Jv::parse(st["patch"].as_str().unwrap()).unwrap();
                let keys: Vec<String> = patch.spread().keys().map(str::to_string).collect();
                let a = r.act("family", json!({ "op": "writeProfile", "id": id, "patch": st["patch"], "keys": keys, "now": st["now"] })).unwrap();
                if a["merged"].is_null() || !held(r, &a) { Value::String("null".into()) } else { a["merged"].clone() }
            }
            "pMerge" => {
                let a = r.act("family", json!({ "op": "mergeProfile", "id": id, "entry": st["entry"] })).unwrap();
                Value::String((a["changed"] == json!(true) && held(r, &a)).to_string())
            }
            "pRemove" => {
                let a = r.act("family", json!({ "op": "removeProfile", "id": id })).unwrap();
                Value::String((a["changed"] == json!(true) && held(r, &a)).to_string())
            }
            "reapplyProfiles" => {
                let a = r.act("family", json!({ "op": "reapplyProfiles", "aliases": alias_text(&inn["aliases"]) })).unwrap();
                assert_eq!(a == json!(true), events == 1, "{name} step {i}: the change tells");
                Value::Null
            }
            "reapplyOwn" => {
                let a = r.act("family", json!({ "op": "reapplyOwn", "aliases": alias_text(&inn["aliases"]), "shared": inn["shared"], "me": me })).unwrap();
                assert_eq!(a == json!(true), events == 1, "{name} step {i}: the change tells");
                Value::Null
            }
            "save" => {
                let a = r.act("family", json!({ "op": "saveServer", "raw": st["raw"], "aliases": alias_text(&inn["aliases"]), "shared": inn["shared"], "me": me })).unwrap();
                assert_eq!(!a["cleaned"].is_null(), events == 1, "{name} step {i}: a saved list tells");
                Value::Null
            }
            "removeFromCache" => {
                if id.as_str() != Some("") {
                    r.act("family", json!({ "op": "removeChild", "id": id })).unwrap();
                }
                Value::Null
            }
            "persons" => txt(thrown(r.ask("family", json!({ "q": "persons" })))),
            "isMy" => rec(thrown(r.ask("family", json!({ "q": "isMine", "id": id })))),
            "selfDetermined" => rec(thrown(r.ask("family", json!({ "q": "selfDetermined", "id": id })))),
            "ownGiven" => rec(thrown(r.ask("family", json!({ "q": "givenName", "id": id, "aliases": alias_text(&inn["aliases"]) })))),
            "displayName" => {
                let a = r.ask("family", json!({ "q": "displayName", "id": id })).unwrap();
                // The placeholder comes from the language files (the writer's run: „Unknown label").
                Value::String(json!(a.as_str().unwrap_or("Unknown label")).to_string())
            }
            "ownName" => {
                let mut q = json!({ "q": "ownName", "id": id, "aliases": alias_text(&inn["aliases"]), "shared": inn["shared"], "me": me });
                if let Some(h) = st.get("hint").and_then(Value::as_str) {
                    if let Some(al) = serde_json::from_str::<Value>(h).unwrap().get("alId").and_then(Value::as_str) {
                        q["alId"] = json!(al);
                    }
                }
                rec(thrown(r.ask("family", q)))
            }
            other => panic!("no op {other}"),
        }
    });
}
