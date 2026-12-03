//! The shopping list's rules the web kept until 4460ay against the web app's
//! vectors (`day-shopping-flow.json`; writer
//! `scripts/native-shared/vectors/day-shopping-flow.ts`, written by the web
//! app's own functions before they asked the core): every step replays
//! through the JSON face as the adapter asks it — each store's place in the
//! platform's collation from what the writer handed in — and gives the same
//! answer text.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::{parse_iso, JsObject};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-shopping-flow.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question, the places handed in, the parses answered until the core stops asking.
fn ask(r: &mut Rig, q: &str, a: &str, orders: &Value) -> String {
    let Some(Jv::Obj(base)) = Jv::parse(a) else { panic!("args {a}") };
    let mut parses = serde_json::Map::new();
    loop {
        let mut o = base.clone();
        o.set("clock", Jv::parse(&json!({ "walls": {}, "days": {}, "parses": parses, "provens": {}, "orders": orders }).to_string()).unwrap());
        let c = json!({ "tasks": { "q": q, "args": Jv::Obj(o).text() } });
        let v = match r.m.query(Card::Day, c) {
            Ok(Value::String(t)) => Jv::parse(&t).unwrap().get("v").cloned().unwrap(),
            Ok(v) => panic!("an answer that is no text: {v}"),
            Err(CoreError::Format(m)) if m.contains("TypeError: ") => return json!({ "throws": "TypeError" }).to_string(),
            Err(e) => panic!("{e}"),
        };
        match v.get("need") {
            Some(Jv::Arr(need)) => {
                for n in need {
                    let k = n.get("k").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
                    let t = n.get("t").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
                    assert_eq!(k, "parse", "{q}: asked for {k} {t} that the writer did not hand in");
                    parses.insert(t.clone(), parse_iso(&t).map(|ms| json!(ms)).unwrap_or(Value::Null));
                }
            }
            _ => {
                let mut out = JsObject::new();
                out.set("v", v.get("ret").cloned().unwrap());
                return Jv::Obj(out).text();
            }
        }
    }
}

#[test]
fn day_shopping_flow_replay() {
    let d = doc();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(now, Ordering::SeqCst);
        for (k, v) in sc["seed"].as_object().unwrap() {
            r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (q, a) = (s(&st["q"]), s(&st["a"]));
            let orders = if st["in"]["orders"].is_object() { st["in"]["orders"].clone() } else { json!({}) };
            assert_eq!(ask(&mut r, &q, &a, &orders), s(&st["ret"]), "{name} step {i} ({q}): answer to {a}");
            n += 1;
        }
    }
    assert!(n >= 55, "{n} steps");
}
