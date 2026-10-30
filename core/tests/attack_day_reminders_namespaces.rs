//! Attack on card 5's reminder plan (4021e): an appointment's entries live
//! under `<id>:`, and an appointment id comes from the own event store and
//! from the own devices' calendar sync. An id that names one of the plan's own
//! namespaces (`task`, `task-rem`, `birthday`, `block`, `cancel`, or one of
//! them and a colon) must never replace or cancel another source's entries:
//! planning and cancelling it leave every one of them. A lookalike (`task-x`)
//! still plans as an appointment.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

fn ask(r: &mut Rig, q: &str, args: Value) -> Result<Jv, String> {
    match r.m.query(Card::Day, json!({ "reminders": { "q": q, "args": args.to_string() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) => Err(m),
        Err(e) => panic!("{e}"),
    }
}

/// Europe/Berlin around the clock change, as `local-zone.ts` measures it.
fn zone() -> Value {
    json!([[1792368000000i64, 120], [1792890000000i64, 60], [1806195600000i64, 120]])
}

fn len(v: Option<&Jv>) -> usize {
    match v {
        Some(Jv::Arr(a)) => a.len(),
        other => panic!("no list: {other:?}"),
    }
}

#[test]
fn an_appointment_id_never_reaches_into_the_plans_own_namespaces() {
    let mut r = rig();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    r.now.store(now, Ordering::SeqCst);
    let soon = now as f64 + 86_400_000.0;
    let others: Vec<Value> = ["task:t1:2026-10-22", "task-rem:t1:2026-10-22:r0", "birthday:b1:2026:r0", "block:k1:2026-10-22:r0", "cancel:x"]
        .iter()
        .map(|id| json!({ "eventId": id, "title": "t", "body": "b", "fireAt": soon }))
        .collect();
    for id in ["task", "task-rem", "birthday", "block", "cancel", "task:t1", "task-rem:t1", "birthday:b1", "block:k1", "cancel:x"] {
        let ev = json!({ "id": id, "title": "Termin", "date": "2026-10-22", "startTime": "10:00", "duration": "1h", "reminders": [{ "preset": "10min" }] });
        for (q, args) in [("planEvent", json!({ "ev": ev, "zone": zone() })), ("cancelEvent", json!({ "id": id }))] {
            let c = ask(&mut r, q, args).unwrap();
            assert_eq!(len(c.get("put")), 0, "{q} {id}: {}", c.text());
            let mut a = serde_json::from_str::<Value>(&c.text()).unwrap();
            a["all"] = json!(others);
            let gone = ask(&mut r, "change", a).unwrap();
            assert_eq!(len(Some(&gone)), 0, "{q} {id} removes another source's entries: {}", gone.text());
        }
    }
    let ev = json!({ "id": "task-x", "title": "Termin", "date": "2026-10-22", "startTime": "10:00", "duration": "1h", "reminders": [{ "preset": "10min" }] });
    let c = ask(&mut r, "planEvent", json!({ "ev": ev, "zone": zone() })).unwrap();
    assert_eq!(len(c.get("put")), 1, "a lookalike id still plans: {}", c.text());
}
