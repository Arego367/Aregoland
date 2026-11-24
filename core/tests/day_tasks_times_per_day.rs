//! 5267 „Mehrmals am Tag erledigen" with „Wie oft am Tag" (card 0.1.119,
//! card 5 5.34/5.49): a day counts as done once it was ticked that many
//! times — on a series and on a one-off task; without a count a multi-tap
//! task stays done from its first tick, as before.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const DAY: &str = "2026-10-21";

fn call(r: &mut Rig, act: bool, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) }?;
    Ok(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone())
}

fn start(tasks: Value) -> Rig {
    let r = rig();
    r.now.store(aregoland_core::js::parse_iso("2026-10-21T12:00:00Z").unwrap(), Ordering::SeqCst);
    r.store.raw_put(&LocalKey::known("aregoland_tasks").unwrap(), Some(&tasks.to_string()));
    r
}

fn tick(r: &mut Rig, q: &str, id: &str) -> Value {
    let args = json!({ "id": id, "today": DAY, "localToday": DAY, "clock": { "walls": {}, "days": {}, "parses": {} } });
    call(r, true, q, args).unwrap()["ret"].clone()
}

fn occurrence_status(r: &mut Rig, id: &str) -> Value {
    let tasks = call(r, false, "load", json!({})).unwrap()["ret"].clone();
    let got = call(r, false, "expand", json!({ "tasks": tasks, "rangeStart": DAY, "rangeEnd": DAY })).unwrap()["ret"].clone();
    got.as_array().unwrap().iter().find(|t| t["id"] == json!(format!("{id}@{DAY}"))).unwrap()["status"].clone()
}

#[test]
fn a_series_day_is_done_at_its_count() {
    let mut r = start(json!([
        { "id": "z", "title": "Zähne", "status": "open", "recurrence": "FREQ=DAILY", "dueDate": "2026-10-01", "allowMultiTap": true, "timesPerDay": 3 },
    ]));
    let occ = format!("z@{DAY}");
    assert_eq!(tick(&mut r, "done", &occ)["status"], json!("open"), "1 of 3");
    assert_eq!(tick(&mut r, "done", &occ)["status"], json!("open"), "2 of 3");
    assert_eq!(occurrence_status(&mut r, "z"), json!("open"));
    assert_eq!(tick(&mut r, "done", &occ)["status"], json!("done"), "3 of 3");
    assert_eq!(occurrence_status(&mut r, "z"), json!("done"));
    assert_eq!(tick(&mut r, "unmark", &occ)["status"], json!("open"), "one back, short again");
}

#[test]
fn a_one_off_task_counts_its_ticks_per_day() {
    let mut r = start(json!([
        { "id": "o", "title": "Gießen", "status": "open", "allowMultiTap": true, "timesPerDay": 2 },
    ]));
    let first = tick(&mut r, "done", "o");
    assert_eq!(first["status"], json!("open"), "1 of 2: {first}");
    assert_eq!(first["completedDates"][DAY], json!(1));
    let second = tick(&mut r, "done", "o");
    assert_eq!(second["status"], json!("done"), "2 of 2: {second}");
    assert!(second["completedAt"].is_string());
    let back = tick(&mut r, "unmark", "o");
    assert_eq!(back["status"], json!("open"), "reopened: {back}");
    assert_eq!(back["completedDates"][DAY], json!(1));
}

#[test]
fn without_a_count_nothing_changes() {
    let mut r = start(json!([
        { "id": "s", "title": "S", "status": "open", "recurrence": "FREQ=DAILY", "dueDate": "2026-10-01", "allowMultiTap": true },
        { "id": "p", "title": "P", "status": "open", "timesPerDay": 4 },
    ]));
    assert_eq!(tick(&mut r, "done", &format!("s@{DAY}"))["status"], json!("done"), "multi-tap without a count: done at once");
    // A count without the switch is no count (the editor drops it; an old device may keep it).
    let p = tick(&mut r, "done", "p");
    assert_eq!(p["status"], json!("done"));
    assert!(p.get("completedDates").map_or(true, |c| c.is_null()), "{p}");
}

#[test]
fn a_broken_count_reads_as_none() {
    let mut r = start(json!([
        { "id": "b", "title": "B", "status": "open", "allowMultiTap": true, "timesPerDay": "2" },
        { "id": "n", "title": "N", "status": "open", "allowMultiTap": true, "timesPerDay": -5 },
    ]));
    assert_eq!(tick(&mut r, "done", "b")["status"], json!("done"));
    assert_eq!(tick(&mut r, "done", "n")["status"], json!("done"));
}
