//! Card 5's reminder plan against the web app's vectors (`day-reminders.json`,
//! cover 4021; writer `scripts/native-shared/vectors/day-reminders.ts`,
//! written before the web ran them on the core). Every step replays as the
//! adapter calls the core: a question answers the same text; a planner's
//! change is applied to the plan before as the web applies it (the plain
//! removal of ids, or the core's `change` choice when prefixes or a kept due
//! time are in it, then the new entries) and gives the plan after — the
//! entries' ids, times, structures and deferrals, and every untouched entry
//! whole (the new entries' words are the web's); a sync pass prunes,
//! takes the window and gives the times the server got.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

pub fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-reminders.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question of part `reminders`: its value, or the TypeError.
pub fn ask(r: &mut Rig, q: &str, args: &str) -> Result<Jv, &'static str> {
    match r.m.query(Card::Day, json!({ "reminders": { "q": q, "args": args } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => Err("TypeError"),
        Err(e) => panic!("{e}"),
    }
}

fn text_of(v: &Jv) -> String {
    let mut o = aregoland_core::js::JsObject::new();
    o.set("v", v.clone());
    Jv::Obj(o).text()
}

fn arr(v: &Jv) -> Vec<Jv> {
    match v {
        Jv::Arr(a) => a.clone(),
        _ => panic!("no list: {}", v.text()),
    }
}

fn key(r: &Jv) -> String {
    String::from_utf16_lossy(r.get("eventId").and_then(Jv::as_str).unwrap_or(&[]))
}

fn obj_with(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = aregoland_core::js::JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `applyReminderChanges` as the web runs it: the plain removal of ids, or
/// the core's choice; then the entries put (by `eventId`).
pub fn apply(r: &mut Rig, plan: &mut Vec<Jv>, change: &Jv) {
    let get = |k: &str| change.get(k).cloned().unwrap_or(Jv::Arr(Vec::new()));
    let (ids, prefixes, put) = (get("removeIds"), get("removePrefixes"), get("put"));
    let keep = change.get("keepDueAt").cloned();
    if arr(&ids).is_empty() && arr(&prefixes).is_empty() && arr(&put).is_empty() {
        return;
    }
    let gone: Vec<String> = if arr(&prefixes).is_empty() && keep.is_none() {
        arr(&ids).iter().filter_map(|i| i.as_str().map(String::from_utf16_lossy)).collect()
    } else {
        let mut q = vec![("all", Jv::Arr(plan.clone())), ("removeIds", ids), ("removePrefixes", prefixes)];
        if let Some(k) = keep {
            q.push(("keepDueAt", k));
        }
        let picked = ask(r, "change", &obj_with(q).text()).unwrap();
        arr(&picked).iter().map(|k| String::from_utf16_lossy(k.as_str().unwrap())).collect()
    };
    plan.retain(|e| !gone.contains(&key(e)));
    for e in arr(&put) {
        plan.retain(|x| key(x) != key(&e));
        plan.push(e);
    }
}

fn sorted(mut plan: Vec<Jv>) -> Vec<Jv> {
    plan.sort_by_key(key);
    plan
}

/// The plan after against the web's: ids, times, structures, deferrals; an
/// entry the step put has the web's words, any other is compared whole.
fn same_plan(got: &[Jv], want: &[Jv], put: &[String], at: &str) {
    let ks = |p: &[Jv]| p.iter().map(key).collect::<Vec<_>>();
    assert_eq!(ks(got), ks(want), "{at}: the plan's entries");
    for (g, w) in got.iter().zip(want) {
        if put.contains(&key(w)) {
            for m in ["eventId", "fireAt", "msg", "deferredFrom"] {
                assert_eq!(g.get(m).map(Jv::text), w.get(m).map(Jv::text), "{at}: {} member {m}", key(w));
            }
        } else {
            assert_eq!(g.text(), w.text(), "{at}: {} untouched", key(w));
        }
    }
}

fn plan_of(v: &Value) -> Vec<Jv> {
    arr(&Jv::parse(v.as_str().unwrap()).unwrap())
}

/// Replays every step; answers the number of steps.
pub fn replay() -> usize {
    let d = doc();
    let now = d["now"].as_i64().unwrap();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(now, Ordering::SeqCst);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (k, q, a) = (s(&st["k"]), s(&st["q"]), s(&st["a"]));
            let at = format!("{name} step {i} ({q})");
            let args = Jv::parse(&a).unwrap();
            match k.as_str() {
                "q" if q == "claimOwner" => {}
                "q" => {
                    let got = ask(&mut r, &q, &a).map(|v| text_of(&v)).unwrap_or_else(|e| json!({ "throws": e }).to_string());
                    let mut want = s(&st["ret"]);
                    if q == "nativePayload" {
                        // The tap's target is the web's (notification-target.ts).
                        let w = Jv::parse(&want).unwrap();
                        let list: Vec<Jv> = arr(w.get("v").unwrap())
                            .into_iter()
                            .map(|e| {
                                let Jv::Obj(mut o) = e else { panic!() };
                                o.remove("target");
                                Jv::Obj(o)
                            })
                            .collect();
                        want = text_of(&Jv::Arr(list));
                    }
                    assert_eq!(got, want, "{at}: answer to {a}");
                }
                "plan" => {
                    let before = plan_of(&st["before"]);
                    let want = plan_of(&st["after"]);
                    let mut plan = before.clone();
                    let mut put: Vec<String> = Vec::new();
                    match q.as_str() {
                        "change" => apply(&mut r, &mut plan, &args),
                        "defer" => {
                            let moved = ask(&mut r, "defer", &a).unwrap();
                            if !arr(&moved).is_empty() {
                                apply(&mut r, &mut plan, &obj_with(vec![("put", moved)]));
                            }
                        }
                        "prune" => {
                            let mut q = aregoland_core::js::JsObject::new();
                            q.set("all", Jv::Arr(before.clone()));
                            q.set("cutoff", args.get("cutoff").cloned().unwrap());
                            let gone = ask(&mut r, "prune", &Jv::Obj(q).text()).unwrap();
                            if !arr(&gone).is_empty() {
                                apply(&mut r, &mut plan, &obj_with(vec![("removeIds", gone)]));
                            }
                        }
                        "claim" => {
                            let how = ask(&mut r, "claim", &a).unwrap();
                            let cleared = how.is_str("clear");
                            if cleared {
                                plan.clear();
                            }
                            assert_eq!(text_of(&Jv::Bool(cleared)), s(&st["ret"]), "{at}: cleared");
                        }
                        _ => match ask(&mut r, &q, &a) {
                            Err(e) => {
                                assert_eq!(json!({ "throws": e }).to_string(), s(&st["ret"]), "{at}: thrown");
                            }
                            Ok(change) => {
                                assert!(st.get("ret").is_none(), "{at}: the web threw, the core answered {}", change.text());
                                put = arr(change.get("put").unwrap()).iter().map(key).collect();
                                apply(&mut r, &mut plan, &change);
                            }
                        },
                    }
                    same_plan(&sorted(plan), &want, &put, &at);
                }
                "sync" => {
                    let before = plan_of(&st["before"]);
                    let want = plan_of(&st["after"]);
                    let mut plan = before.clone();
                    let mut server = Some("[]".to_string());
                    if args.get("push") == Some(&Jv::Bool(true)) {
                        let cutoff = now as f64 - 86_400_000.0;
                        let gone = ask(&mut r, "prune", &obj_with(vec![("all", Jv::Arr(plan.clone())), ("cutoff", Jv::Num(cutoff))]).text()).unwrap();
                        if !arr(&gone).is_empty() {
                            apply(&mut r, &mut plan, &obj_with(vec![("removeIds", gone)]));
                        }
                        // The plan in the database's order, as the web reads it.
                        let up = ask(&mut r, "upcoming", &obj_with(vec![("all", Jv::Arr(plan.clone())), ("now", Jv::Num(now as f64))]).text()).unwrap();
                        let needed = ask(&mut r, "serverNeeded", &obj_with(vec![("nativeLocal", Jv::Bool(false)), ("androidShell", Jv::Bool(false)), ("webPush", args.get("webPush").cloned().unwrap())]).text()).unwrap();
                        if needed == Jv::Bool(true) {
                            server = Some(ask(&mut r, "serverSet", &obj_with(vec![("upcoming", up)]).text()).unwrap().text());
                        }
                    }
                    same_plan(&sorted(plan), &sorted(want), &[], &at);
                    assert_eq!(server.map(Value::String).unwrap_or(Value::Null), st["server"], "{at}: the times the server got");
                }
                other => panic!("{at}: step kind {other}"),
            }
            n += 1;
        }
    }
    n
}

#[test]
fn day_reminders_replay() {
    let n = replay();
    assert!(n > 110, "{n} steps");
}

#[test]
fn the_vectors_cross_the_clock_change() {
    // 25.10.2026 03:00 CEST → 02:00 CET: an appointment at 02:30 that day is
    // read with the summer offset (00:30Z), its 10-minute reminder at 00:20Z.
    let at = parse_iso("2026-10-25T00:20:00.000Z").unwrap().to_string();
    let d = doc();
    let found = d["scenarios"].as_array().unwrap().iter().flat_map(|sc| sc["steps"].as_array().unwrap().iter()).any(|st| st["after"].as_str().is_some_and(|t| t.contains("\"e11\"") && t.contains(&at)));
    assert!(found, "the repeated 02:30 is in the vectors");
}
