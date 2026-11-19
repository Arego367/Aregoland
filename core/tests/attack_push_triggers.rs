//! Attacks on card 0's push triggers (4460c). The rules guard what a locked
//! child sees and what a locked screen shows. What must hold:
//!
//! 1. A child account gets only its own three triggers, whatever the stored
//!    switches say and whatever answer the gate would give.
//! 2. A switched-off trigger asks nothing: not the child lock, not the gate.
//! 3. Below `full` the caller's title never shows — neither in the
//!    notification nor in the Alltag wake notice — and at `none` not the
//!    sender either.
//! 4. The stored switches cannot replace the table: a stored `__proto__` or a
//!    huge text is a member like any other, the defaults stay, answered fast.
//! 5. Random arguments never panic (the module is built with `panic = "abort"`).

use std::time::Instant;

use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};

#[path = "vectors_push_triggers.rs"]
#[allow(dead_code)]
mod vectors;
use vectors::{day, model, settings};

const KEYS: [&str; 7] = ["task_member_done", "task_member_snoozed", "list_item_member_done", "task_threshold_reached", "task_parent_auto_done", "task_member_reported", "task_approval_decided"];

fn round(m: &aregoland_core::viewmodel::AppModel, key: &str, settings: Value, facts: Value) -> Jv {
    let args = json!({ "key": key, "settings": settings, "opts": { "title": "Geheim", "body": "Kim" }, "facts": facts });
    day(m, "fire", &Jv::from_value(&args)).unwrap()
}

fn all_on() -> Value {
    Value::Object(KEYS.iter().map(|k| (k.to_string(), json!(true))).collect())
}

#[test]
fn a_child_gets_only_its_own() {
    let m = model();
    let mut fired = Vec::new();
    for k in KEYS {
        let r = round(&m, k, all_on(), json!({ "child": true, "decision": { "show": true, "sound": true } }));
        if r.get("go").is_some() {
            fired.push(k);
        }
    }
    assert_eq!(fired, ["task_threshold_reached", "task_parent_auto_done", "task_approval_decided"]);
    for child in [json!(1), json!("x"), json!([]), json!({})] {
        let r = round(&m, "task_member_done", all_on(), json!({ "child": child, "decision": { "show": true } }));
        assert!(r.get("stop").is_some(), "{child}");
    }
}

#[test]
fn off_asks_nothing() {
    let m = model();
    for off in [json!(false), json!(0), json!(""), json!(null)] {
        let mut s = all_on();
        s["task_member_done"] = off.clone();
        let r = round(&m, "task_member_done", s, json!({}));
        assert!(r.get("stop").is_some(), "{off}: {r:?}");
    }
    // An unknown key is no trigger, even with a stored `true`.
    let r = round(&m, "toString", json!({ "toString": false }), json!({}));
    assert!(r.get("stop").is_some());
}

#[test]
fn below_full_no_title() {
    let m = model();
    for k in KEYS {
        for level in [json!("sender"), json!("none"), json!("FULL"), json!(null), json!(["full"]), json!({ "full": 1 })] {
            let c = day(&m, "shown", &Jv::from_value(&json!({ "key": k, "level": level }))).unwrap().to_value();
            assert!(c["title"].as_str().is_some_and(|t| t.starts_with("settings.")), "{k} {level}: {c}");
        }
        let c = day(&m, "shown", &Jv::from_value(&json!({ "key": k, "level": "none" }))).unwrap().to_value();
        assert!(c["body"].as_str().is_some(), "none hides the sender too");
    }
    for level in ["sender", "none", "weird"] {
        let args = json!({ "what": "task", "opts": { "senderName": "Kim", "objectTitle": "Geheim", "level": level, "named": true } });
        let f = day(&m, "wake", &Jv::from_value(&args)).unwrap().text();
        assert!(!f.contains("Geheim"), "{level}: {f}");
    }
    let args = json!({ "what": "task", "opts": { "senderName": "Kim", "objectTitle": "Geheim", "level": "none", "named": true } });
    let f = day(&m, "wake", &Jv::from_value(&args)).unwrap().text();
    assert!(f.contains("\"kind\""), "none names no sender");
}

#[test]
fn the_store_cannot_replace_the_table() {
    let m = model();
    let got = settings(&m, Some("{\"__proto__\":{\"task_member_done\":false},\"constructor\":1}"));
    let v: Value = serde_json::from_str(&got).unwrap();
    for k in KEYS {
        assert_eq!(v[k], json!(true), "{k}");
    }
    let big = format!("\"{}\"", "a".repeat(200_000));
    let t = Instant::now();
    let got = settings(&m, Some(&big));
    assert!(got.starts_with("{\"0\":\"a\""), "a string spreads its characters, indices first");
    let huge = format!("{{{}}}", (0..2_000).map(|i| format!("\"k{i}\":true")).collect::<Vec<_>>().join(","));
    let _ = settings(&m, Some(&huge));
    assert!(t.elapsed().as_secs() < 10, "{:?}", t.elapsed());
}

#[test]
fn random_arguments_never_panic() {
    let m = model();
    let vals = ["null", "1", "\"x\"", "[]", "{}", "{\"\\u0000u\":1}", "{\"\\u0000n\":\"NaN\"}", "true", "[\"task_member_done\"]", "{\"show\":1}"];
    let mut seed: u64 = 4460;
    let mut next = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as usize
    };
    for _ in 0..2000 {
        let pick = |n: usize| vals[n % vals.len()];
        let args = format!(
            "{{\"key\":{},\"settings\":{},\"opts\":{},\"facts\":{{\"child\":{},\"decision\":{}}}}}",
            pick(next()), pick(next()), pick(next()), pick(next()), pick(next())
        );
        let _ = m.query(aregoland_core::viewmodel::Card::Day, json!({ "triggers": { "q": "fire", "args": args } }));
        let wargs = format!("{{\"what\":{},\"opts\":{{\"senderName\":{},\"objectTitle\":{},\"level\":{},\"named\":{}}}}}", pick(next()), pick(next()), pick(next()), pick(next()), pick(next()));
        match m.query(aregoland_core::viewmodel::Card::Day, json!({ "triggers": { "q": "wake", "args": wargs } })) {
            Ok(_) => {}
            Err(e) => assert!(e.to_string().contains("TypeError"), "{e}"),
        }
        let _ = settings(&m, Some(pick(next())));
    }
}
