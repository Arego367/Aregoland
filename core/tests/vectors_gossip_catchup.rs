//! Card App's part `gossip`, how a house channel catches up (4929c), against
//! the web app's own run (`vectors/gossip-catchup.json`, writer
//! `scripts/native-shared/vectors/gossip-catchup.ts`): every call replayed
//! through the JSON face as `gossip.ts` now makes it — the items reduced to
//! `id`/`timestamp`, a foreign text carried within the core's cap — must
//! give the web's answer (a subset as the caller's own items) or its throw.

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/gossip-catchup.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn obj(pairs: Vec<(&str, Option<Jv>)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in pairs {
        if let Some(v) = v {
            o.set(k, v);
        }
    }
    Jv::Obj(o)
}

/// `{ id: m.id, timestamp: m.timestamp }` (or only the named members).
fn reduce(items: Option<&Jv>, keys: &[&str]) -> Jv {
    match items {
        Some(Jv::Arr(a)) => Jv::Arr(a.iter().map(|m| obj(keys.iter().map(|k| (*k, m.get(k).cloned())).collect())).collect()),
        other => other.cloned().unwrap_or(Jv::Null),
    }
}

/// The adapter's carrier for a foreign text.
fn carry(raw: Option<&Jv>, cap: usize) -> Jv {
    match raw {
        Some(Jv::Str(s)) if s.len() <= cap => obj(vec![("s", Some(Jv::Str(s.clone())))]),
        Some(Jv::Str(s)) => obj(vec![("len", Some(Jv::Num(s.len() as f64)))]),
        _ => obj(vec![]),
    }
}

fn field(a: &Jv, k: &str) -> Option<Jv> {
    a.get(k).cloned()
}

fn items_at(items: &Jv, at: &Jv) -> Jv {
    let Jv::Arr(all) = items else { panic!("items") };
    let Jv::Arr(p) = at else { panic!("positions") };
    Jv::Arr(p.iter().map(|i| match i { Jv::Num(n) => all[*n as usize].clone(), _ => panic!("position") }).collect())
}

#[test]
fn every_call_as_the_web_answered_it() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let caps = m.query(Card::App, json!({ "gossip": { "q": "caps", "a": "{}" } })).unwrap();
    let (have_cap, want_cap) = (caps["have"].as_u64().unwrap() as usize, caps["want"].as_u64().unwrap() as usize);
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 300, "the run holds every case");
    for (i, step) in steps.iter().enumerate() {
        let a = Jv::parse(step["args"].as_str().unwrap()).unwrap();
        let op = String::from_utf16_lossy(a.get("op").unwrap().as_str().unwrap());
        let at = format!("step {i} ({op})");
        let (q, args) = match op.as_str() {
            "fp" => ("fp", obj(vec![("id", field(&a, "id"))])),
            "sketch" => ("sketch", obj(vec![("held", Some(reduce(a.get("held"), &["id", "timestamp"])))])),
            "parseHave" => ("parseHave", obj(vec![("raw", Some(carry(a.get("raw"), have_cap)))])),
            "parseWant" => ("parseWant", obj(vec![("raw", Some(carry(a.get("raw"), want_cap)))])),
            "want" => ("want", obj(vec![("held", Some(reduce(a.get("held"), &["timestamp"]))), ("floor", field(&a, "floor")), ("keep", field(&a, "keep"))])),
            "digest" => {
                let msgs = match a.get("messages") { Some(Jv::Arr(x)) => x.clone(), _ => panic!() };
                let last = msgs.last().map(|l| reduce(Some(&Jv::Arr(vec![l.clone()])), &["id", "timestamp"])).map(|r| match r { Jv::Arr(mut x) => x.remove(0), _ => unreachable!() });
                let gap = a.get("gap").filter(|g| g.truthy()).map(|g| obj(vec![("held", Some(reduce(g.get("held"), &["id", "timestamp"]))), ("wantFrom", field(g, "wantFrom"))]));
                ("digest", obj(vec![("channel", field(&a, "channel")), ("count", Some(Jv::Num(msgs.len() as f64))), ("last", last), ("requester", field(&a, "requester")), ("gap", gap)]))
            }
            "backfill" => ("backfill", obj(vec![("mine", Some(reduce(a.get("mine"), &["id", "timestamp"]))), ("after", field(&a, "after"))])),
            "gap" | "answer" => (if op == "gap" { "gap" } else { "answer" }, obj(vec![("mine", Some(reduce(a.get("mine"), &["id", "timestamp"]))), ("have", field(&a, "have")), ("wantFrom", field(&a, "wantFrom")), ("max", field(&a, "max"))])),
            "held" => ("held", obj(vec![("held", Some(reduce(a.get("held"), &["id"])))])),
            "arrived" => ("arrived", obj(vec![("before", field(&a, "before")), ("now", Some(reduce(a.get("now"), &["id"])))])),
            "merge" => ("merge", obj(vec![("current", field(&a, "current")), ("reported", field(&a, "reported"))])),
            "still" => ("still", obj(vec![("beyond", field(&a, "beyond")), ("skipped", field(&a, "skipped"))])),
            "delay" => ("delay", obj(vec![("r", field(&a, "r"))])),
            other => panic!("unknown op {other}"),
        };
        let got = m.query(Card::App, json!({ "gossip": { "q": q, "a": args.text() } }));
        if let Some(t) = step["threw"].as_str() {
            let e = got.expect_err(&format!("{at}: the web threw {t}")).to_string();
            assert!(e.contains(t), "{at}: {e} is not {t}");
            continue;
        }
        let text = got.unwrap_or_else(|e| panic!("{at}: {e}"));
        let mut out = Jv::parse(text.as_str().unwrap()).unwrap();
        // Positions back to the caller's items, as the adapter does.
        if op == "backfill" || op == "gap" || op == "answer" {
            let mine = a.get("mine").unwrap().clone();
            if let Jv::Obj(o) = &mut out {
                let v = o.get("v").unwrap().clone();
                let mapped = if op == "answer" {
                    let send = items_at(&mine, v.get("send").unwrap());
                    obj(vec![("send", Some(send)), ("beyond", v.get("beyond").cloned())])
                } else {
                    items_at(&mine, &v)
                };
                o.set("v", mapped);
            }
        }
        assert_eq!(out.text(), step["out"].as_str().unwrap(), "{at}: answer");
    }
}
