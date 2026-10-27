//! The received tasks and lists against the web app's vectors
//! (`day-task-received.json`, 3897r; writer
//! `scripts/native-shared/vectors/day-task-received.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! adapter calls it — the own device ids and the deletion notes in its
//! arguments, the platform's answers (`clock`: `Date.parse` of stamps, the
//! line's proven devices) from what the writer recorded — and gives the same
//! return value and the same stored bytes; the effects it answers are the ones
//! the web showed: each `saved` its change event, each hand-over to the own
//! devices in order, and the deletion notes the adapter writes from them
//! (`tombMark`, `tombClear`, and the note every removal leaves) are the ones
//! the web's store held after.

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
    let p = format!("{}/../native/shared/generated/vectors/day-task-received.json", env!("CARGO_MANIFEST_DIR"));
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
        // The own linked devices and the distributor's deletion notes are the
        // adapter's answers (`own`, `tomb`), not stores of this card.
        for (k, v) in sc["seed"].as_object().unwrap().iter().filter(|(k, _)| k.as_str() != "aregoland_device_sync_known_devices" && k.as_str() != "aregoland_sync_tombstones") {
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

type Tombs = std::collections::BTreeMap<String, std::collections::BTreeMap<String, f64>>;

fn tombs_of(v: &Value) -> Tombs {
    let mut t = Tombs::new();
    for (pot, set) in v.as_object().into_iter().flatten() {
        for (id, at) in set.as_object().into_iter().flatten() {
            t.entry(pot.clone()).or_default().insert(id.clone(), at.as_f64().unwrap());
        }
    }
    t
}

/// What the adapter writes to the deletion notes from the effects: a mark
/// only raises, a clear removes, every removal leaves a note at now.
fn apply_tombs(t: &mut Tombs, fx: &Jv, now: f64) {
    let Jv::Arr(list) = fx else { return };
    let text = |v: Option<&Jv>| v.and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
    let mark = |t: &mut Tombs, pot: &str, id: String, at: f64| {
        if id.is_empty() {
            return;
        }
        let set = t.entry(pot.to_string()).or_default();
        if !set.get(&id).is_some_and(|x| *x >= at) {
            set.insert(id, at);
        }
    };
    for e in list {
        match text(e.get("e")).as_str() {
            "tombMark" => {
                let at = match e.get("at") { Some(Jv::Num(n)) => *n, _ => panic!("tombMark without a time") };
                mark(t, &text(e.get("pot")), text(e.get("id")), at);
            }
            "tombClear" => {
                let pot = text(e.get("pot"));
                if let Some(set) = t.get_mut(&pot) {
                    set.remove(&text(e.get("id")));
                    if set.is_empty() {
                        t.remove(&pot);
                    }
                }
            }
            "remove" => mark(t, "task", text(e.get("id")), now),
            "listRemove" => mark(t, "task_list", text(e.get("id")), now),
            _ => {}
        }
    }
}

#[test]
fn day_task_received_replay() {
    let keys: Vec<String> = doc()["keys"].as_array().unwrap().iter().map(s).collect();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap() as f64;
    let mut tombs = Tombs::new();
    let mut at_scenario = String::new();
    let seeds: Vec<(String, Value)> = doc()["scenarios"].as_array().unwrap().iter().map(|sc| (s(&sc["name"]), sc["seed"].clone())).collect();
    let n = replay(|name, i, st, ret, fx, r| {
        if name != at_scenario || i == 0 {
            at_scenario = name.to_string();
            let seed = &seeds.iter().find(|(n, _)| n == name).unwrap().1;
            tombs = seed.get("aregoland_sync_tombstones").map(|t| tombs_of(&serde_json::from_str(t.as_str().unwrap()).unwrap())).unwrap_or_default();
        }
        apply_tombs(&mut tombs, fx, now);
        assert_eq!(tombs, tombs_of(&st["after"]["tombs"]), "{name} step {i}: deletion notes");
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
    assert!(n > 70, "{n} steps");
}
