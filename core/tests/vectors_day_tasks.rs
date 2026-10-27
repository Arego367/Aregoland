//! Card 5's tasks and lists against the web app's vectors (`day-tasks.json`,
//! 3897b; writer `scripts/native-shared/vectors/day-tasks.ts`, written before
//! the web ran them on the core): every step replays through the JSON face as
//! the adapter calls it — an add first without its id, the platform's answers
//! (`clock`) from what the writer recorded — and gives the same return value
//! and the same stored bytes; the effects it answers are the ones the web
//! showed: each `saved` its change event, each hand-over to the own devices in
//! order (`sync`), each notice (`shown`).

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
    let p = format!("{}/../native/shared/generated/vectors/day-tasks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The step's arguments with the platform's answers put in as `clock`.
fn args_with_clock(a: &str, inn: &Value, drop_id: bool) -> String {
    let Some(Jv::Obj(mut o)) = Jv::parse(a) else { panic!("args {a}") };
    if drop_id {
        o.remove("newId");
    }
    let clock = json!({ "walls": inn["localMs"], "days": inn["localDays"], "parses": inn["parses"] });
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
        for (k, v) in sc["seed"].as_object().unwrap() {
            r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
        }
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (k, q, a) = (s(&st["k"]), s(&st["q"]), s(&st["a"]));
            r.store.full.store(st["full"] == json!(true), Ordering::SeqCst);
            let with_id = (q == "add" || q == "addList") && a.contains("\"newId\"");
            if q == "add" || q == "addList" {
                // First without the id: the rule may refuse before one is drawn.
                let first = call(&mut r, &k, &q, &args_with_clock(&a, &st["in"], true)).unwrap();
                if with_id {
                    let ret = first.get("ret").unwrap();
                    assert_eq!(ret.get("needId"), Some(&Jv::Bool(true)), "{name} step {i}: the add asks for its id first");
                }
            }
            let got = call(&mut r, &k, &q, &args_with_clock(&a, &st["in"], false));
            r.store.full.store(false, Ordering::SeqCst);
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
fn day_tasks_replay() {
    let keys: Vec<String> = doc()["keys"].as_array().unwrap().iter().map(s).collect();
    let n = replay(|name, i, st, ret, fx, r| {
        let q = s(&st["q"]);
        assert_eq!(ret, s(&st["ret"]), "{name} step {i} ({q}): answer to {}", st["a"]);
        let (ev, sync, shown) = seen(fx);
        let strs = |v: &Value| v.as_array().unwrap().iter().map(s).collect::<Vec<_>>();
        assert_eq!(ev, strs(&st["ev"]), "{name} step {i} ({q}): change events");
        assert_eq!(sync, strs(&st["sync"]), "{name} step {i} ({q}): hand-overs to the own devices");
        let tags: Vec<String> = strs(&st["shown"]).iter().map(|x| x.rsplit(' ').next().unwrap().to_string()).collect();
        assert_eq!(shown, tags, "{name} step {i} ({q}): notices");
        for k in &keys {
            let committed = r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(committed.map(Value::String).unwrap_or(Value::Null), st["after"]["store"][k], "{name} step {i} ({q}): stored {k}");
            let shelf = r.store.shelf.lock().unwrap().iter().find(|(x, _)| x == k).map(|(_, v)| Value::String(v.clone()));
            assert_eq!(shelf.unwrap_or(Value::Null), st["after"]["shelf"].get(k).cloned().unwrap_or(Value::Null), "{name} step {i} ({q}): shelf {k}");
        }
    });
    assert!(n > 300, "{n} steps");
}
