//! A shared task's members and approvals against the web app's vectors
//! (`day-task-members.json`, 3897q; writer
//! `scripts/native-shared/vectors/day-task-members.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! adapter calls it — the own device ids in its arguments, the platform's
//! answers (`clock`: `Date.parse` of stamps, the line's proven devices) from
//! what the writer recorded — and gives the same return value and the same
//! stored bytes; the effects it answers are the ones the web showed: each
//! `saved` its change event, each hand-over to the own devices in order.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

pub fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-task-members.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The step's arguments with the platform's answers put in as `clock`.
fn args_with_clock(a: &str, inn: &Value) -> String {
    let Some(Jv::Obj(mut o)) = Jv::parse(a) else { panic!("args {a}") };
    let clock = json!({ "walls": {}, "days": {}, "parses": inn["parses"], "provens": inn["provens"] });
    o.set("clock", Jv::parse(&clock.to_string()).unwrap());
    Jv::Obj(o).text()
}

/// One call; the answer's value (`{ret, fx}` or `{need}`), or the TypeError.
pub fn call(r: &mut Rig, k: &str, q: &str, args: &str) -> Result<Jv, &'static str> {
    let c = json!({ "tasks": { "q": q, "args": args } });
    let out = if k == "q" { r.m.query(Card::Day, c) } else { r.m.act(Card::Day, c) };
    match out {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => Err("TypeError"),
        Err(CoreError::Format(m)) if m.contains("RangeError: ") => Err("RangeError"),
        Err(e) => panic!("{e}"),
    }
}

/// What the web saw of the effects: change events, hand-overs, notice tags.
fn seen(fx: &Jv) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (mut ev, mut sync, mut shown) = (Vec::new(), Vec::new(), Vec::new());
    let Jv::Arr(list) = fx else { return (ev, sync, shown) };
    let text = |v: Option<&Jv>| v.and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
    for e in list {
        let kind = text(e.get("e"));
        match kind.as_str() {
            "saved" => ev.push(if text(e.get("store")) == "tasks" { "aregoland-tasks-changed".into() } else { "aregoland-task-lists-changed".into() }),
            "upsert" => sync.push(format!("upsert task {}", text(e.get("task").and_then(|t| t.get("id"))))),
            "remove" => sync.push(format!("remove task {}", text(e.get("id")))),
            "listUpsert" => sync.push(format!("upsert task_list {}", text(e.get("list").and_then(|t| t.get("id"))))),
            "listRemove" => sync.push(format!("remove task_list {}", text(e.get("id")))),
            "push" => shown.push(format!("{}{}", if text(e.get("kind")) == "threshold" { "aregoland-trigger-" } else { "aregoland-cascade-" }, text(e.get("id")))),
            _ => {}
        }
    }
    (ev, sync, shown)
}

/// Replays every scenario; `check` sees each step, the core's return text,
/// its effects and the rig.
pub fn replay(mut check: impl FnMut(&str, usize, &Value, &str, &Jv, &Rig)) -> usize {
    let d = doc();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(now, Ordering::SeqCst);
        // The own linked devices are the adapter's answer (`own`), not a store of this card.
        for (k, v) in sc["seed"].as_object().unwrap().iter().filter(|(k, _)| k.as_str() != "aregoland_device_sync_known_devices") {
            r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (k, q, a) = (s(&st["k"]), s(&st["q"]), s(&st["a"]));
            let got = call(&mut r, &k, &q, &args_with_clock(&a, &st["in"]));
            let (ret, fx) = match got {
                Err(e) => (json!({ "throws": e }).to_string(), Jv::Arr(Vec::new())),
                Ok(v) => {
                    assert!(v.get("need").is_none(), "{name} step {i} ({q}): the core asks for {}", v.text());
                    let fx = v.get("fx").cloned().unwrap_or(Jv::Arr(Vec::new()));
                    let ret = match v.get("error") {
                        Some(Jv::Str(m)) => format!("{{\"throws\":\"Error\",\"message\":{}}}", Value::String(String::from_utf16_lossy(m))),
                        _ => {
                            let mut o = aregoland_core::js::JsObject::new();
                            o.set("v", v.get("ret").cloned().unwrap());
                            Jv::Obj(o).text()
                        }
                    };
                    (ret, fx)
                }
            };
            check(&name, i, st, &ret, &fx, &r);
            n += 1;
        }
    }
    n
}

#[test]
fn day_task_members_replay() {
    let keys: Vec<String> = doc()["keys"].as_array().unwrap().iter().map(s).collect();
    let n = replay(|name, i, st, ret, fx, r| {
        let q = s(&st["q"]);
        assert_eq!(ret, s(&st["ret"]), "{name} step {i} ({q}): answer to {}", st["a"]);
        let (ev, sync, _shown) = seen(fx);
        let strs = |v: &Value| v.as_array().unwrap().iter().map(s).collect::<Vec<_>>();
        assert_eq!(ev, strs(&st["ev"]), "{name} step {i} ({q}): change events");
        assert_eq!(sync, strs(&st["sync"]), "{name} step {i} ({q}): hand-overs to the own devices");
        for k in &keys {
            let committed = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(committed.map(Value::String).unwrap_or(Value::Null), st["after"]["store"][k], "{name} step {i} ({q}): stored {k}");
        }
    });
    assert!(n > 60, "{n} steps");
}
