//! Attacks on card 5's tasks (3897b): what another member, an own device or a
//! broken store can put in front of these rules.
//!
//! * A call-off mark from another member: a key that is no date (or a
//!   prototype name) on a series, a date key on a one-off task, a stamp that
//!   is no time, an older stamp over a newer one — none changes the task.
//! * Records from the own devices: an old device's numbered trigger with ten
//!   thousand members, a completion map with ten thousand dates, a series
//!   rule that never hits — the rules stay bounded and nothing panics; a
//!   store text nested past any record is put aside and reads as empty.
//! * The platform's answers: an action that still needs one writes nothing,
//!   so a missing answer never leaves half a change behind.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

fn call(r: &mut Rig, act: bool, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) }?;
    Ok(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone())
}

fn seed(r: &Rig, key: &str, text: &str) {
    r.store.raw_put(&LocalKey::known(key).unwrap(), Some(text));
}

fn stored(r: &Rig, key: &str) -> Option<String> {
    r.store.inner.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn clock_parses(texts: &[&str]) -> Value {
    let parses: serde_json::Map<String, Value> = texts.iter().map(|t| (t.to_string(), json!(1_792_000_000_000_i64))).collect();
    json!({ "walls": {}, "days": {}, "parses": parses })
}

#[test]
fn foreign_cancel_marks_change_nothing() {
    let mut r = rig();
    let tasks = json!([
        { "id": "ser", "title": "S", "status": "open", "recurrence": "FREQ=DAILY", "dueDate": "2026-10-01" },
        { "id": "one", "title": "O", "status": "open", "cancelMarks": { "*": { "at": "new" } } },
    ]);
    seed(&r, "aregoland_tasks", &tasks.to_string());
    let before = stored(&r, "aregoland_tasks");
    let cases = [
        ("ser", "__proto__"), ("ser", "*"), ("ser", "2026-1-01"), ("ser", "2026-10-01 "), ("ser", "x2026-10-01"),
        ("one", "2026-10-01"), ("one", "constructor"), ("nope", "*"),
    ];
    for (id, key) in cases {
        let got = call(&mut r, true, "cancelMark", json!({ "taskId": id, "key": key, "mark": { "at": "t" }, "clock": clock_parses(&["t", "new"]) })).unwrap();
        assert!(got["ret"].is_object() && got["ret"].get("\u{0}u").is_some(), "{id} {key}: {got}");
        assert_eq!(stored(&r, "aregoland_tasks"), before, "{id} {key}: nothing written");
    }
    // A stamp that is no time (`Date.parse` → NaN, answered `null`).
    let got = call(&mut r, true, "cancelMark", json!({ "taskId": "ser", "key": "2026-10-03", "mark": { "at": "nonsense" }, "clock": { "walls": {}, "days": {}, "parses": { "nonsense": null } } })).unwrap();
    assert!(got["ret"].get("\u{0}u").is_some());
    // An older stamp over a newer one.
    let older = json!({ "walls": {}, "days": {}, "parses": { "old": 1.0, "new": 2.0 } });
    let got = call(&mut r, true, "cancelMark", json!({ "taskId": "one", "key": "*", "mark": { "at": "old" }, "clock": older })).unwrap();
    assert!(got["ret"].get("\u{0}u").is_some());
    assert_eq!(stored(&r, "aregoland_tasks"), before);
}

#[test]
fn records_from_own_devices_stay_bounded() {
    let mut r = rig();
    let mut dep = serde_json::Map::new();
    for i in 0..10_000 {
        dep.insert(i.to_string(), json!({ "sourceTaskId": format!("s{i}"), "threshold": 1 }));
    }
    dep.insert("lastResolvedAt".into(), json!("2026-10-01T00:00:00Z"));
    let mut cd = serde_json::Map::new();
    for d in 0..10_000 {
        cd.insert(format!("{:04}-{:02}-{:02}", 2000 + d / 365, 1 + (d / 28) % 12, 1 + d % 28), json!(1));
    }
    let tasks = json!([
        { "id": "a", "title": "A", "status": "open", "dependsOn": Value::Object(dep) },
        { "id": "b", "title": "B", "status": "open", "recurrence": "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "dueDate": "2026-01-01", "priorityEscalation": true, "completedDates": Value::Object(cd) },
    ]);
    seed(&r, "aregoland_tasks", &tasks.to_string());
    let loaded = call(&mut r, false, "load", json!({})).unwrap();
    let list = loaded["ret"].as_array().unwrap();
    assert_eq!(list[0]["dependsOn"].as_array().unwrap().len(), 10_000, "the numbered trigger is a list, once");
    assert!(list[0]["dependsOn"][9_999]["lastResolvedAt"] == json!("2026-10-01T00:00:00Z"));
    let p = call(&mut r, false, "priority", json!({ "task": list[1], "today": "2026-10-21" })).unwrap();
    assert!(p["ret"].as_f64().unwrap() >= 1.0 && p["ret"].as_f64().unwrap() <= 10.0);
    let n = call(&mut r, false, "completions", json!({ "task": list[1] })).unwrap();
    assert_eq!(n["ret"], json!(cdlen(&list[1])));
    let e = call(&mut r, false, "expand", json!({ "tasks": [list[1]], "rangeStart": "2000-01-01", "rangeEnd": "2099-12-31" })).unwrap();
    assert!(e["ret"].as_array().unwrap().is_empty(), "a rule that never hits gives nothing");
}

fn cdlen(t: &Value) -> usize {
    t["completedDates"].as_object().unwrap().len()
}

#[test]
fn a_store_nested_too_deep_is_put_aside() {
    let mut r = rig();
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    seed(&r, "aregoland_tasks", &deep);
    let got = call(&mut r, false, "load", json!({})).unwrap();
    assert_eq!(got["ret"], json!([]));
    assert_eq!(stored(&r, "aregoland_tasks_corrupt").as_deref(), Some(deep.as_str()), "kept aside, not lost");
    assert_eq!(got["fx"][0]["e"], json!("unreadable"));
    // A second read does not put it aside twice.
    let again = call(&mut r, false, "load", json!({})).unwrap();
    assert!(again.get("fx").is_none());
}

#[test]
fn an_action_that_still_asks_writes_nothing() {
    let mut r = rig();
    r.now.store(aregoland_core::js::parse_iso("2026-10-21T12:00:00Z").unwrap(), Ordering::SeqCst);
    let tasks = json!([
        { "id": "src", "title": "S", "status": "open" },
        { "id": "dep", "title": "D", "status": "open", "dependsOn": [{ "sourceTaskId": "src" }, { "sourceEventId": "e1" }] },
    ]);
    seed(&r, "aregoland_tasks", &tasks.to_string());
    seed(&r, "aregoland_calendar_events", &json!([{ "id": "e1", "date": "2026-10-21", "startTime": "10:00", "duration": "1h" }]).to_string());
    let before = stored(&r, "aregoland_tasks");
    let args = json!({ "id": "src", "today": "2026-10-21", "localToday": "2026-10-21", "clock": { "walls": {}, "days": {}, "parses": {} } });
    let got = call(&mut r, true, "done", args).unwrap();
    assert_eq!(got["need"][0], json!({ "k": "wall", "t": "2026-10-21T10:00:00" }), "{got}");
    assert_eq!(stored(&r, "aregoland_tasks"), before, "asked first, wrote nothing");
    let args = json!({ "id": "src", "today": "2026-10-21", "localToday": "2026-10-21", "clock": { "walls": { "2026-10-21T10:00:00": 1_792_576_800_000_i64 }, "days": {}, "parses": {} } });
    let got = call(&mut r, true, "done", args).unwrap();
    assert_eq!(got["ret"]["status"], json!("done"));
    assert!(got["fx"].as_array().unwrap().iter().any(|e| e["e"] == json!("push")), "the dependent became visible: {got}");
    let _ = Jv::Null;
}

#[test]
fn a_refused_write_keeps_the_committed_tasks() {
    let mut r = rig();
    r.now.store(aregoland_core::js::parse_iso("2026-10-21T12:00:00Z").unwrap(), Ordering::SeqCst);
    seed(&r, "aregoland_tasks", &json!([{ "id": "a", "title": "A", "status": "open" }]).to_string());
    let before = stored(&r, "aregoland_tasks");
    r.store.full.store(true, Ordering::SeqCst);
    let got = call(&mut r, true, "cancel", json!({ "id": "a" })).unwrap();
    r.store.full.store(false, Ordering::SeqCst);
    assert_eq!(got["ret"]["status"], json!("done"));
    assert_eq!(stored(&r, "aregoland_tasks"), before, "the store refused it");
    let again = call(&mut r, false, "load", json!({})).unwrap();
    assert_eq!(again["ret"][0]["status"], json!("done"), "the shelf answers the next read");
}
