//! Attacks on card 5's stored time blocks (4460e). Blocks travel between the
//! own devices (pot `cal_block`), so the stored list may hold anything. What
//! must hold:
//!
//! 1. A stored list that cannot be read is none — never a panic, never half a
//!    list: a block that is `null`, a do-not-disturb list that is no list.
//! 2. Only a real change is sent: the change stamp alone never counts (no
//!    sending back and forth between devices), a member in another order or
//!    another value always does.
//! 3. Every id that leaves the list is reported removed; a new id is `add`.
//! 4. A large list (5,000 blocks) is read and planned in time.
//! 5. Random values never panic.

use std::time::Instant;

use aregoland_core::jsv::jv::Jv;
use serde_json::json;

#[path = "vectors_time_blocks.rs"]
#[allow(dead_code)]
mod vectors;
use vectors::{blocks, load, model, obj};

fn v(x: serde_json::Value) -> Jv {
    Jv::from_value(&x)
}

fn plan(m: &aregoland_core::viewmodel::AppModel, prev: serde_json::Value, next: serde_json::Value) -> Jv {
    blocks(m, "persistPlan", &obj(vec![("prev", v(prev)), ("next", v(next))])).unwrap()
}

#[test]
fn unreadable_is_none() {
    let m = model();
    // A block in its current form (days, name, priority) keeps its do-not-disturb
    // and so has it read; an old-form block gets a fresh one without it.
    for raw in ["[null]", "[{\"id\":1,\"name\":\"A\",\"priority\":0,\"daysOfWeek\":[1],\"doNotDisturb\":{\"enabled\":true,\"allowedMessagers\":5}}]", "[{\"name\":\"A\",\"priority\":0,\"daysOfWeek\":[1],\"doNotDisturb\":{\"allowedCallers\":{}}}]", "{", "\"\\ud800\"", "[[[[[]]]]]"] {
        let got = load(&m, Some(raw));
        assert!(matches!(&got, Jv::Arr(a) if a.is_empty() || raw.starts_with("[[")), "{raw}: {got:?}");
    }
    assert_eq!(load(&m, Some("[null]")), Jv::Arr(vec![]), "one broken block: no half list");
}

#[test]
fn only_real_changes_are_sent() {
    let m = model();
    let b = json!({ "id": "a", "name": "A", "priority": 0, "updatedAt": "old", "daysOfWeek": [1] });
    for stamp in [json!("new"), json!(null), json!(5)] {
        let mut x = b.clone();
        x["updatedAt"] = stamp.clone();
        let p = plan(&m, json!([b]), json!([x]));
        assert!(p.get("items").and_then(|i| match i { Jv::Arr(a) => a[0].get("keep").cloned(), _ => None }).is_some(), "stamp {stamp} alone is no change");
    }
    // `json!` sorts keys: the reordered block is written as text.
    let prev = Jv::parse(r#"[{"id":"a","name":"A","priority":0,"updatedAt":"old","daysOfWeek":[1]}]"#).unwrap();
    let reordered = Jv::parse(r#"[{"id":"a","priority":0,"name":"A","updatedAt":"old","daysOfWeek":[1]}]"#).unwrap();
    let p = blocks(&m, "persistPlan", &obj(vec![("prev", prev), ("next", reordered)])).unwrap();
    assert!(matches!(p.get("items"), Some(Jv::Arr(a)) if a[0].get("op") == Some(&Jv::s("update"))), "another member order is a change");
    let p = plan(&m, json!([b]), json!([{ "id": "a", "name": "A", "priority": 0, "updatedAt": "old", "daysOfWeek": [2] }]));
    assert!(matches!(p.get("items"), Some(Jv::Arr(a)) if a[0].get("op") == Some(&Jv::s("update"))));
}

#[test]
fn removed_and_added() {
    let m = model();
    let p = plan(&m, json!([{ "id": "a" }, { "id": "b" }, { "id": "a" }]), json!([{ "id": "c" }]));
    assert_eq!(p.get("removed"), Some(&v(json!(["a", "b", "a"]))));
    assert!(matches!(p.get("items"), Some(Jv::Arr(a)) if a[0].get("op") == Some(&Jv::s("add"))));
    // A list that is no list: a TypeError, never a panic.
    assert!(blocks(&m, "persistPlan", &obj(vec![("prev", v(json!([]))), ("next", v(json!("x")))])).is_err_and(|e| e.contains("TypeError")));
}

#[test]
fn large_lists_in_time() {
    let m = model();
    let list: Vec<serde_json::Value> = (0..5000).map(|i| json!({ "id": format!("b{i}"), "name": "N", "daysOfWeek": [i % 7], "priority": (i * 7919) % 5000, "doNotDisturb": { "enabled": true, "allowedMessagers": ["p1", "p2"], "allowedCallers": ["p2"] } })).collect();
    let raw = serde_json::to_string(&list).unwrap();
    let t = Instant::now();
    let Jv::Arr(read) = load(&m, Some(&raw)) else { panic!("a list") };
    assert_eq!(read.len(), 5000);
    let next: Vec<serde_json::Value> = list.iter().rev().take(2000).cloned().collect();
    let _ = plan(&m, serde_json::Value::Array(list), serde_json::Value::Array(next));
    assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
}

#[test]
fn random_values_never_panic() {
    let m = model();
    let vals = [json!(null), json!(5), json!("x"), json!([]), json!({}), json!([null]), json!([{ "id": null }]), json!([{ "reminders": { "length": "2" } }]), json!({ "\u{0}u": 1 })];
    for a in &vals {
        for b in &vals {
            let _ = blocks(&m, "persistPlan", &obj(vec![("prev", v(a.clone())), ("next", v(b.clone()))]));
        }
        let _ = blocks(&m, "storedList", &obj(vec![("raw", v(a.clone()))]));
        let _ = load(&m, Some(&a.to_string()));
    }
}
