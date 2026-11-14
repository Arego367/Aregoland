//! A task's reminder rows (4894, card 0.1.119): a task holds several
//! reminders, as an appointment does — each at its own time, on the due
//! date, some days before it, or on one day of its own that needs no due
//! date. The one `reminder` of before still reads as one row.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";

fn at_now() -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    r
}

/// Europe/Berlin around the clock change, as `local-zone.ts` measures it.
fn zone() -> Value {
    json!([[1792368000000i64, 120], [1792890000000i64, 60], [1806195600000i64, 120]])
}

fn plan(r: &mut Rig, task: Value) -> Vec<Jv> {
    let args = json!({ "tasks": [task], "me": ME, "own": [ME], "parses": {}, "zone": zone() });
    match r.m.query(Card::Day, json!({ "reminders": { "q": "planTaskReminders", "args": args.to_string() } })) {
        Ok(Value::String(t)) => match Jv::parse(&t).unwrap().get("v").and_then(|v| v.get("put")).cloned() {
            Some(Jv::Arr(a)) => a,
            other => panic!("no plan: {other:?}"),
        },
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) => panic!("{m}"),
        Err(e) => panic!("{e}"),
    }
}

fn ids(put: &[Jv]) -> Vec<String> {
    let mut out: Vec<String> = put
        .iter()
        .map(|e| match e.get("eventId").or_else(|| e.get("id")) {
            Some(Jv::Str(s)) => String::from_utf16_lossy(s),
            other => panic!("an entry without id: {other:?}"),
        })
        .collect();
    out.sort();
    out
}

fn fire(put: &[Jv], id: &str) -> f64 {
    for e in put {
        if let Some(Jv::Str(s)) = e.get("eventId").or_else(|| e.get("id")) {
            if String::from_utf16_lossy(s) == id {
                if let Some(Jv::Num(n)) = e.get("fireAt") {
                    return *n;
                }
            }
        }
    }
    panic!("no entry {id}");
}

#[test]
fn every_row_reminds_at_its_own_time() {
    let mut r = at_now();
    let task = json!({
        "id": "t1", "title": "Zimmer aufräumen", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-11-10",
        "reminders": [
            { "atMinutes": 540 },
            { "atMinutes": 1080, "leadDays": 1 },
            { "atMinutes": 480, "leadDays": 7 },
            { "atMinutes": 600, "onDate": "2026-10-30" }
        ]
    });
    let put = plan(&mut r, task);
    assert_eq!(
        ids(&put),
        vec!["task-rem:t1:2026-10-30:r3", "task-rem:t1:2026-11-10", "task-rem:t1:2026-11-10:r1", "task-rem:t1:2026-11-10:r2"],
    );
    // Berlin is UTC+1 in November: 09:00 on the 10th, 18:00 on the 9th, 08:00 on the 3rd.
    assert_eq!(fire(&put, "task-rem:t1:2026-11-10"), parse_iso("2026-11-10T08:00:00.000Z").unwrap() as f64);
    assert_eq!(fire(&put, "task-rem:t1:2026-11-10:r1"), parse_iso("2026-11-09T17:00:00.000Z").unwrap() as f64);
    assert_eq!(fire(&put, "task-rem:t1:2026-11-10:r2"), parse_iso("2026-11-03T07:00:00.000Z").unwrap() as f64);
    assert_eq!(fire(&put, "task-rem:t1:2026-10-30:r3"), parse_iso("2026-10-30T09:00:00.000Z").unwrap() as f64);
}

#[test]
fn a_row_on_its_own_day_needs_no_due_date() {
    let mut r = at_now();
    let task = json!({
        "id": "t2", "title": "Ohne Datum", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z",
        "reminders": [{ "atMinutes": 540 }, { "atMinutes": 600, "onDate": "2026-10-25" }]
    });
    assert_eq!(ids(&plan(&mut r, task)), vec!["task-rem:t2:2026-10-25:r1"]);
}

#[test]
fn the_old_single_reminder_is_one_row() {
    let mut r = at_now();
    let task = json!({
        "id": "t3", "title": "Alt", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-10-23",
        "reminder": { "atMinutes": 540 }
    });
    assert_eq!(ids(&plan(&mut r, task)), vec!["task-rem:t3:2026-10-23"]);
}

#[test]
fn a_series_reminds_before_each_occurrence_and_a_done_task_not_at_all() {
    let mut r = at_now();
    let series = json!({
        "id": "t4", "title": "Woche", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-10-26",
        "recurrence": "FREQ=WEEKLY;COUNT=2", "reminders": [{ "atMinutes": 540, "leadDays": 1 }]
    });
    assert_eq!(ids(&plan(&mut r, series)), vec!["task-rem:t4:2026-10-26", "task-rem:t4:2026-11-02"]);
    let done = json!({
        "id": "t5", "title": "Fertig", "status": "done", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-10-30",
        "reminders": [{ "atMinutes": 540 }, { "atMinutes": 600, "onDate": "2026-10-25" }]
    });
    assert!(plan(&mut r, done).is_empty());
}
