//! 5267w „Muss bis zu einer Uhrzeit erledigt sein" (card 5 5.36, card 0.1.119):
//! the creator gets one notice at the due day + „Bis" while the task is not
//! done by then; nobody else, and nothing ends by itself. A series notices
//! each open occurrence; a moved (snoozed) task counts from its new day.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const KID: &str = "b3b3b3b3b3b3b3b3b3b3b3b3";

fn at_now() -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    r
}

fn zone() -> Value {
    json!([[1792368000000i64, 120], [1792890000000i64, 60], [1806195600000i64, 120]])
}

fn plan_as(r: &mut Rig, me: &str, task: Value) -> Vec<Jv> {
    let args = json!({ "tasks": [task], "me": me, "own": [me], "parses": {}, "zone": zone() });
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

fn due_ids(put: &[Jv]) -> Vec<String> {
    let mut out: Vec<String> = put
        .iter()
        .filter_map(|e| match e.get("eventId").or_else(|| e.get("id")) {
            Some(Jv::Str(s)) => Some(String::from_utf16_lossy(s)),
            _ => None,
        })
        .filter(|id| id.ends_with(":due"))
        .collect();
    out.sort();
    out
}

fn entry<'a>(put: &'a [Jv], id: &str) -> &'a Jv {
    put.iter()
        .find(|e| matches!(e.get("eventId").or_else(|| e.get("id")), Some(Jv::Str(s)) if String::from_utf16_lossy(s) == id))
        .unwrap_or_else(|| panic!("no entry {id}"))
}

fn base() -> Value {
    json!({ "id": "t1", "title": "Zimmer aufräumen", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-10-22", "dueTime": "18:00" })
}

#[test]
fn the_creator_gets_one_notice_at_the_bis_time() {
    let mut r = at_now();
    let put = plan_as(&mut r, ME, base());
    assert_eq!(due_ids(&put), vec!["task-rem:t1:2026-10-22:due".to_string()]);
    let e = entry(&put, "task-rem:t1:2026-10-22:due");
    // 18:00 in Berlin (UTC+2 before 25.10.) = 16:00 UTC.
    assert_eq!(e.get("fireAt"), Some(&Jv::Num(parse_iso("2026-10-22T16:00:00.000Z").unwrap() as f64)));
    let msg = e.get("msg").expect("msg");
    assert!(matches!(msg.get("k"), Some(Jv::Str(s)) if String::from_utf16_lossy(s) == "taskDue"));
    assert!(matches!(msg.get("time"), Some(Jv::Str(s)) if String::from_utf16_lossy(s) == "18:00"));
}

#[test]
fn done_cancelled_or_without_bis_gives_none() {
    let mut r = at_now();
    let mut done = base();
    done["status"] = json!("done");
    assert!(due_ids(&plan_as(&mut r, ME, done)).is_empty());
    let mut off = base();
    off["cancelledAt"] = json!("2026-10-21T10:00:00.000Z");
    assert!(due_ids(&plan_as(&mut r, ME, off)).is_empty());
    let mut plain = base();
    plain.as_object_mut().unwrap().remove("dueTime");
    assert!(due_ids(&plan_as(&mut r, ME, plain)).is_empty());
    for bad in ["25:00", "18:60", "18", "x8:00", "18:00:00"] {
        let mut b = base();
        b["dueTime"] = json!(bad);
        assert!(due_ids(&plan_as(&mut r, ME, b)).is_empty(), "{bad}");
    }
    // Already past: no notice afterwards.
    let mut past = base();
    past["dueDate"] = json!("2026-10-21");
    past["dueTime"] = json!("08:00");
    assert!(due_ids(&plan_as(&mut r, ME, past)).is_empty());
}

#[test]
fn a_shared_task_notices_only_its_creator_until_every_doer_is_done() {
    let mut r = at_now();
    let mut shared = base();
    shared["invitedBy"] = json!(ME);
    shared["invitedMembers"] = json!([{ "deviceId": KID, "name": "Emma", "status": "open" }]);
    assert_eq!(due_ids(&plan_as(&mut r, ME, shared.clone())).len(), 1, "the creator");
    assert!(due_ids(&plan_as(&mut r, KID, shared.clone())).is_empty(), "the child gets no notice");
    shared["invitedMembers"][0]["status"] = json!("done");
    assert!(due_ids(&plan_as(&mut r, ME, shared)).is_empty(), "done by the child");
}

#[test]
fn a_series_notices_each_open_day_and_a_moved_task_its_new_day() {
    let mut r = at_now();
    let mut series = base();
    series["recurrence"] = json!("FREQ=DAILY;COUNT=3");
    series["completedDates"] = json!({ "2026-10-23": 1 });
    assert_eq!(
        due_ids(&plan_as(&mut r, ME, series)),
        vec!["task-rem:t1:2026-10-22:due".to_string(), "task-rem:t1:2026-10-24:due".to_string()]
    );
    let mut moved = base();
    moved["status"] = json!("snoozed");
    moved["snoozedUntil"] = json!("2026-10-25");
    assert_eq!(due_ids(&plan_as(&mut r, ME, moved)), vec!["task-rem:t1:2026-10-25:due".to_string()]);
}
