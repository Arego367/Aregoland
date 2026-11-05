//! Attacks on the timetable's view per plan (4013g, card 11's
//! `core/src/cards/circle/group_timetable.rs`): the record never travels, but
//! it is a device store any older code or a broken write may have left in
//! any shape. Nothing but `pictures` and `week` may count as a view, no
//! prototype name may turn into one, and nothing may hang.

mod people_rig;

use std::time::{Duration, Instant};

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

const VIEW: &str = "aregoland_timetable_view";

fn view(r: &mut Rig, plan: &str) -> Value {
    r.m.query(Card::Circle, json!({ "groupTimetable": { "q": "view", "planId": plan } })).unwrap()
}

fn set(r: &mut Rig, plan: &str, v: &str) -> Value {
    r.m.act(Card::Circle, json!({ "groupTimetable": { "op": "setView", "planId": plan, "view": v, "answers": {} } })).unwrap()
}

/// A stored value that is no view reads as the timeline; a set drops it.
#[test]
fn a_forged_value_is_no_view() {
    let mut r = rig();
    r.raw(VIEW, &json!(json!({ "a": "<script>", "b": { "week": true }, "c": ["week"], "d": "WEEK", "e": "week" }).to_string()));
    for p in ["a", "b", "c", "d"] {
        assert_eq!(view(&mut r, p), json!("timeline"), "{p}");
    }
    assert_eq!(view(&mut r, "e"), json!("week"));
    assert_eq!(set(&mut r, "f", "pictures"), json!(true));
    let stored: Value = serde_json::from_str(&r.committed(VIEW).unwrap()).unwrap();
    assert_eq!(stored, json!({ "e": "week", "f": "pictures" }));
}

/// A plan id that names a member of `Object.prototype` is a plan like any
/// other — except `__proto__`, which a plain object never takes.
#[test]
fn prototype_names_stay_plan_ids() {
    let mut r = rig();
    for p in ["constructor", "toString", "hasOwnProperty", "valueOf"] {
        assert_eq!(view(&mut r, p), json!("timeline"), "{p} before");
        set(&mut r, p, "week");
        assert_eq!(view(&mut r, p), json!("week"), "{p} after");
    }
    set(&mut r, "__proto__", "week");
    assert_eq!(view(&mut r, "__proto__"), json!("timeline"));
    r.raw(VIEW, &json!(r#"{"__proto__":"week"}"#));
    assert_eq!(view(&mut r, "__proto__"), json!("timeline"));
}

/// A 64 KiB plan id, 2 000 stored views and a forget of 1 000 ids stay
/// bounded. The record holds one entry per plan (the plans cap at 60) and
/// never leaves the device, so 2 000 is over thirty times what can occur.
#[test]
fn over_long_input_is_bounded() {
    let mut r = rig();
    let long = "p".repeat(64 * 1024);
    set(&mut r, &long, "week");
    assert_eq!(view(&mut r, &long), json!("week"));
    let mut many = serde_json::Map::new();
    for i in 0..2_000 {
        many.insert(format!("p-{i}"), json!(if i % 2 == 0 { "week" } else { "pictures" }));
    }
    r.raw(VIEW, &json!(Value::Object(many).to_string()));
    let t = Instant::now();
    assert_eq!(view(&mut r, "p-1998"), json!("week"));
    let ids: Vec<String> = (0..1_000).map(|i| format!("p-{i}")).collect();
    r.m.act(Card::Circle, json!({ "groupTimetable": { "op": "forgetViews", "ids": ids, "answers": {} } })).unwrap();
    assert_eq!(view(&mut r, "p-0"), json!("timeline"));
    assert_eq!(view(&mut r, "p-1000"), json!("week"));
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}
