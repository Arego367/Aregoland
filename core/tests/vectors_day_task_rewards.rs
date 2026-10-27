//! The task rewards against the web app's vectors (`day-task-rewards.json`,
//! 3897ad; writer `scripts/native-shared/vectors/day-task-rewards.ts`, written
//! before the web ran them on the core): every step replays through the JSON
//! face as the adapter calls it — the own device ids in its arguments, the
//! platform's answers (`clock`: the local day of a stamp) from what the writer
//! recorded — and gives the same return value, the same change events and the
//! same stored bytes.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-task-rewards.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn args_with_clock(a: &str, inn: &Value) -> String {
    let Some(Jv::Obj(mut o)) = Jv::parse(a) else { panic!("args {a}") };
    let clock = json!({ "walls": {}, "days": inn["days"], "parses": {}, "provens": {} });
    o.set("clock", Jv::parse(&clock.to_string()).unwrap());
    Jv::Obj(o).text()
}

fn call(r: &mut Rig, k: &str, q: &str, args: &str) -> Result<Jv, &'static str> {
    let c = json!({ "tasks": { "q": q, "args": args } });
    let out = if k == "q" { r.m.query(Card::Day, c) } else { r.m.act(Card::Day, c) };
    match out {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => Err("TypeError"),
        Err(e) => panic!("{e}"),
    }
}

#[test]
fn day_task_rewards_replay() {
    let d = doc();
    let keys: Vec<String> = d["keys"].as_array().unwrap().iter().map(s).collect();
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
            let (k, q, a) = (s(&st["k"]), s(&st["q"]), s(&st["a"]));
            let (ret, ev) = match call(&mut r, &k, &q, &args_with_clock(&a, &st["in"])) {
                Err(e) => (json!({ "throws": e }).to_string(), Vec::new()),
                Ok(v) => {
                    assert!(v.get("need").is_none(), "{name} step {i} ({q}): the core asks for {}", v.text());
                    let mut o = aregoland_core::js::JsObject::new();
                    o.set("v", v.get("ret").cloned().unwrap());
                    let ev: Vec<String> = match v.get("fx") {
                        Some(Jv::Arr(list)) => list.iter().filter(|e| e.get("e").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() == Some("rewardChanged")).map(|_| "aregoland-reward-config-changed".to_string()).collect(),
                        _ => Vec::new(),
                    };
                    (Jv::Obj(o).text(), ev)
                }
            };
            assert_eq!(ret, s(&st["ret"]), "{name} step {i} ({q}): answer to {}", st["a"]);
            let want: Vec<String> = st["ev"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(ev, want, "{name} step {i} ({q}): change events");
            for k in &keys {
                let committed = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
                assert_eq!(committed.map(Value::String).unwrap_or(Value::Null), st["after"]["store"][k], "{name} step {i} ({q}): stored {k}");
            }
            n += 1;
        }
    }
    assert!(n > 100, "{n} steps");
}
