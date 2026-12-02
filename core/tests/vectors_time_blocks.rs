//! Card 5's stored time blocks against the web app's vectors
//! (`time-blocks.json`, 4460e; writer `scripts/native-shared/vectors/time-blocks.ts`,
//! written before `time-blocks-store.ts` ran on the core). Every step replays
//! as the adapter drives part `blocks`: the stored list read (`storedList`)
//! and a whole list stored (`persistPlan`, then the stamp, the sending, the
//! reminders and the permission ask in the web's order — the reminders' plan
//! a tick after the loop). The store before a step is the one recorded after
//! the step before (its shelf first, as `readLocal` reads).

use std::sync::Arc;

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

pub const KEY: &str = "aregoland_calendar_time_blocks";
const UNDEF: &str = "\u{0}u";

pub fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

/// One question of part `blocks` with its argument object: the value, or the error.
pub fn blocks(m: &AppModel, q: &str, args: &Jv) -> Result<Jv, String> {
    match m.query(Card::Day, json!({ "blocks": { "q": q, "args": args.text() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(e) => Err(e.to_string()),
    }
}

pub fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn undef() -> Jv {
    obj(vec![(UNDEF, Jv::Num(1.0))])
}

fn is_undef(v: &Jv) -> bool {
    matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains(UNDEF))
}

/// `JSON.stringify` (optionally with the writer's `(undefined)` replacer).
pub fn js(v: &Jv) -> String {
    fn clean(v: &Jv) -> Option<Jv> {
        if is_undef(v) {
            return None;
        }
        Some(match v {
            Jv::Arr(a) => Jv::Arr(a.iter().map(|x| clean(x).unwrap_or(Jv::Null)).collect()),
            Jv::Obj(o) => {
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    if let Some(y) = clean(x) {
                        out.set(k, y);
                    }
                }
                Jv::Obj(out)
            }
            Jv::Obj(_) | Jv::Num(_) | Jv::Str(_) | Jv::Bool(_) | Jv::Null => v.clone(),
        })
    }
    clean(v).map_or("null".into(), |x| x.text())
}

/// `loadTimeBlocks()` over the stored text.
pub fn load(m: &AppModel, stored: Option<&str>) -> Jv {
    blocks(m, "storedList", &obj(vec![("raw", stored.map_or_else(undef, Jv::s))])).unwrap()
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/time-blocks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `new Date(ms).toISOString()`.
fn iso(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(mo <= 2);
    format!("{y:04}-{mo:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
}

pub fn replay() -> usize {
    let d = doc();
    let m = model();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut stored: Option<String> = None;
        let mut full = false;
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{} · {op}: {}", sc["name"], st);
            let want = &st["ret"];
            match op {
                "put" => {}
                "full" => full = st["on"] == json!(true),
                "load" => assert_eq!(Value::String(js(&load(&m, stored.as_deref()))), *want, "{at}"),
                "persist" => {
                    let prev = load(&m, stored.as_deref());
                    let next = Jv::parse(st["next"].as_str().unwrap()).unwrap();
                    let plan = blocks(&m, "persistPlan", &obj(vec![("prev", prev.clone()), ("next", next)])).unwrap();
                    let now = iso(st["now"].as_i64().unwrap());
                    let mut calls = Vec::new();
                    let Jv::Arr(prev_list) = prev else { panic!("{at}: prev") };
                    let Some(Jv::Arr(items)) = plan.get("items") else { panic!("{at}: items") };
                    let mut list = Vec::new();
                    for it in items {
                        if let Some(Jv::Num(p)) = it.get("keep") {
                            list.push(prev_list[*p as usize].clone());
                            continue;
                        }
                        let b = it.get("block").unwrap();
                        let id = b.get("id").cloned().unwrap_or_else(undef);
                        calls.push(json!(["stamp", if is_undef(&id) { Value::Null } else { id.to_value() }]));
                        let Jv::Obj(o) = b else { panic!("{at}: a block") };
                        let mut s = o.clone();
                        s.set("updatedAt", Jv::s(&now));
                        let s = Jv::Obj(s);
                        calls.push(json!(["upsert", js(&s), it.get("op").unwrap().to_value()]));
                        list.push(s);
                    }
                    let Some(Jv::Arr(removed)) = plan.get("removed") else { panic!("{at}: removed") };
                    for id in removed {
                        calls.push(json!(["cancel", id.to_value()]));
                        calls.push(json!(["remove", id.to_value()]));
                    }
                    for b in &list {
                        calls.push(json!(["cancel", b.get("id").map_or(Value::Null, Jv::to_value)]));
                    }
                    if plan.get("ask") == Some(&Jv::Bool(true)) {
                        calls.push(json!(["askPermission"]));
                    }
                    for b in &list {
                        calls.push(json!(["schedule", b.get("id").map_or(Value::Null, Jv::to_value)]));
                    }
                    let written = js(&Jv::Arr(list));
                    assert_eq!(Value::String(written.clone()), *want, "{at}");
                    assert_eq!(Value::Array(calls), st["calls"], "{at}: calls");
                    if !full {
                        assert_eq!(st["after"]["store"][KEY].as_str(), Some(written.as_str()), "{at}: stored");
                    }
                }
                other => panic!("no op {other}"),
            }
            // `readLocal`: the shelf of a refused write first, then the store.
            stored = st["after"]["shelf"][KEY].as_str().or_else(|| st["after"]["store"][KEY].as_str()).map(str::to_string);
            n += 1;
        }
    }
    n
}

#[test]
fn time_blocks_vectors() {
    assert!(replay() >= 100);
}
