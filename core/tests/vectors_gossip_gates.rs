//! Card App's part `gossip`, the gossip gates of a house channel (4929d),
//! against the web app's own run (`vectors/gossip-gates.json`, writer
//! `scripts/native-shared/vectors/gossip-gates.ts`): every call replayed
//! through the JSON face as `gossip.ts` now makes it — one gate instance per
//! object the page made, the receive limiter's processed messages given back
//! as the page's chain gives them — must give the web's answer and leave the
//! gate's state as the web's getters read it.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/gossip-gates.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// Two JSON values equal as JavaScript numbers compare (1 and 1.0 alike).
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(v, w)| same(v, w)),
        _ => a == b,
    }
}

/// A JSON text read with every number exact (serde's default float reading
/// may miss the last digit of `31.060000000000002`).
fn exact(text: &str) -> Value {
    Jv::parse(text).unwrap().to_value()
}

#[test]
fn every_call_as_the_web_answered_it() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut ids: HashMap<String, f64> = HashMap::new();
    let mut waiting: HashMap<String, Vec<Jv>> = HashMap::new();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 2000, "the run holds every case");
    for (i, step) in steps.iter().enumerate() {
        let a = Jv::parse(step["args"].as_str().unwrap()).unwrap();
        let plain: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = plain["op"].as_str().unwrap().to_string();
        let at = format!("step {i} ({op})");
        let name = plain["g"].as_str().map(String::from);
        // The adapter's arguments: the step's members, the gate by its number.
        let mut o = JsObject::new();
        if let Some(n) = &name {
            if let Some(id) = ids.get(n) {
                o.set("g", Jv::Num(*id));
            }
        }
        for k in ["id", "ids", "peers", "now", "msg", "hop", "kind"] {
            if let Some(x) = a.get(k) {
                o.set(k, x.clone());
            }
        }
        let act = |m: &mut AppModel, op: &str, o: &JsObject<Jv>| m.act(Card::App, json!({ "gossip": { "op": op, "a": Jv::Obj(o.clone()).text() } })).unwrap();
        let ask = |m: &mut AppModel, q: &str, o: &JsObject<Jv>| m.query(Card::App, json!({ "gossip": { "q": q, "a": Jv::Obj(o.clone()).text() } })).unwrap();
        let out: Option<Value> = match op.as_str() {
            "new" => {
                let id = act(&mut m, "gateNew", &o);
                ids.insert(name.clone().unwrap(), id.as_f64().unwrap());
                None
            }
            "seenHas" => Some(ask(&mut m, "seenHas", &o)),
            "fwdKey" => Some(ask(&mut m, "forwardKey", &o)),
            "origin" => {
                let mut c = JsObject::new();
                if let Some(Jv::Str(s)) = a.get("raw") {
                    if s.len() <= 64 { c.set("s", Jv::Str(s.clone())); } else { c.set("len", Jv::Num(s.len() as f64)); }
                }
                o.set("raw", Jv::Obj(c));
                let t = ask(&mut m, "origin", &o);
                assert_eq!(t.as_str().unwrap(), step["out"].as_str().unwrap(), "{at}: answer");
                continue;
            }
            "rx" => {
                let sizes = a.get("sizes").cloned().unwrap();
                o.set("sizes", sizes.clone());
                let r = act(&mut m, "rxAdmit", &o);
                if r == json!(true) {
                    if let Jv::Arr(s) = sizes { waiting.entry(name.clone().unwrap()).or_default().extend(s); }
                }
                Some(r)
            }
            "drain" => {
                for s in waiting.remove(name.as_ref().unwrap()).unwrap_or_default() {
                    let mut d = o.clone();
                    d.set("size", s);
                    act(&mut m, "rxDone", &d);
                }
                None
            }
            other => {
                let r = act(&mut m, other, &o);
                // A method without an answer gives undefined on the web.
                if r.is_null() && step["out"] == "{}" { None } else { Some(r) }
            }
        };
        let web = exact(step["out"].as_str().unwrap());
        match out {
            Some(o) => assert!(same(&exact(&o.to_string()), &web["v"]), "{at}: answer {o} is not {}", web["v"]),
            None => assert!(web.get("v").is_none(), "{at}: the web answered {web}"),
        }
        let want = exact(step["state"].as_str().unwrap());
        if let (Some(n), false) = (&name, want.is_null()) {
            let mut q = JsObject::new();
            q.set("g", Jv::Num(ids[n]));
            let got = m.query(Card::App, json!({ "gossip": { "q": "gateState", "a": Jv::Obj(q).text() } })).unwrap();
            let got = exact(&got.to_string());
            assert!(same(&got, &want), "{at}: state {got} is not {want}");
        }
    }
}
