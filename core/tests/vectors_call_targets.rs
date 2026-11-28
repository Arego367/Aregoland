//! Which devices of a contact ring, against the web app's vectors
//! (call-targets.json, 4932d; writer `scripts/native-shared/vectors/call-targets.ts`,
//! written from `call-targets.ts` before it ran on the core). Every step —
//! the narrow set (`resolveCallTargets`) or the wide one
//! (`resolveAllKnownRooms`) over the other cards' lists in its `world` —
//! replays through card App's part `calltargets` with the lists as the
//! adapter cuts them; the targets byte for byte as the web wrote them, and
//! the lookups the adapter makes are exactly the ones the web made.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-targets.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn obj(members: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `world.<k>?.[id] ?? []` — the stand-in lists are keyed by the id's text.
fn keyed<'a>(w: &'a Jv, k: &str, id: &Jv) -> Vec<Jv> {
    let key = match id {
        Jv::Str(u) => String::from_utf16_lossy(u),
        other => other.text(),
    };
    match w.get(k).and_then(|m| m.get(&key)) {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

fn arr(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 40);
    let m = core();
    let (mut narrow, mut wide) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let me = Jv::parse(s["args"]["me"].as_str().unwrap()).unwrap();
        let contact = Jv::parse(s["args"]["contact"].as_str().unwrap()).unwrap();
        let w = Jv::parse(s["world"].as_str().unwrap()).unwrap();
        let c = contact.to_value();
        let mut calls: Vec<Value> = Vec::new();
        let (listed, person) = match f {
            "narrow" => {
                narrow += 1;
                calls.push(json!(["listed", c]));
                let listed: Vec<Jv> = arr(w.get("listed")).iter().map(|d| obj(vec![("deviceId", d.get("deviceId").cloned()), ("isMain", d.get("isMain").cloned())])).collect();
                calls.push(json!(["index"]));
                calls.push(json!(["devicesOf", c]));
                let person: Vec<Jv> = keyed(&w, "index", &contact)
                    .into_iter()
                    .map(|id| {
                        calls.push(json!(["isMain", id.to_value()]));
                        let key = match &id {
                            Jv::Str(u) => String::from_utf16_lossy(u),
                            o => o.text(),
                        };
                        let main = w.get("mains").and_then(|mm| mm.get(&key)).cloned().unwrap_or(Jv::Bool(false));
                        obj(vec![("deviceId", Some(id)), ("isMain", Some(main))])
                    })
                    .collect();
                (listed, person)
            }
            "wide" => {
                wide += 1;
                calls.push(json!(["roster", c]));
                let listed: Vec<Jv> = arr(w.get("roster")).iter().map(|d| obj(vec![("deviceId", d.get("deviceId").cloned()), ("isMain", d.get("isMain").cloned())])).collect();
                calls.push(json!(["personIndex", false]));
                calls.push(json!(["fullOf", c]));
                let person: Vec<Jv> = keyed(&w, "full", &contact).iter().map(|d| obj(vec![("deviceId", d.get("deviceId").cloned()), ("isMain", d.get("isMain").cloned())])).collect();
                (listed, person)
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        calls.push(json!(["guardians", c]));
        let a = obj(vec![
            ("me", Some(me)),
            ("contact", Some(contact.clone())),
            ("wide", Some(Jv::Bool(f == "wide"))),
            ("listed", Some(Jv::Arr(listed))),
            ("person", Some(Jv::Arr(person))),
            ("guardians", Some(Jv::Arr(keyed(&w, "guardians", &contact)))),
        ]);
        let got = m.query(Card::App, json!({ "calltargets": { "q": "collect", "a": a.text() } })).unwrap();
        assert_eq!(got.as_str(), s["ret"].as_str(), "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: the lookups");
    }
    assert!(narrow >= 20 && wide >= 20, "{narrow} {wide}");
}
