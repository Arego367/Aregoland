//! Attacks on card 5's reminder plan (cover 4021): what a planner reads is
//! a stored or shared record — a series someone else made, a task shared by
//! another person — and what leaves the plan goes to the server or the shell.
//!
//! 1. An endless series with many reminders never floods the plan: only the
//!    60-day horizon, nothing in the past.
//! 2. The server's times carry no name and no id in clear: an opaque 22-sign
//!    hash and the instant, nothing else.
//! 3. The shell's entries carry no words when titles are off.
//! 4. A task shared by another person that I am not part of never reminds me
//!    (no nudge, no reminder).
//! 5. A broken record is refused as the web refused it (a TypeError), never
//!    half a plan and never a crash.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";

fn at_now() -> (Rig, f64) {
    let r = rig();
    let now = parse_iso("2026-10-21T12:00:00.000Z").unwrap();
    r.now.store(now, Ordering::SeqCst);
    (r, now as f64)
}

/// Europe/Berlin around the clock change, as `local-zone.ts` measures it.
fn zone() -> Value {
    json!([[1792368000000i64, 120], [1792890000000i64, 60], [1806195600000i64, 120]])
}

fn ask(r: &mut Rig, q: &str, args: Value) -> Result<Jv, String> {
    match r.m.query(Card::Day, json!({ "reminders": { "q": q, "args": args.to_string() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) => Err(m),
        Err(e) => panic!("{e}"),
    }
}

fn list(v: &Jv) -> Vec<Jv> {
    match v {
        Jv::Arr(a) => a.clone(),
        _ => panic!("no list: {}", v.text()),
    }
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

#[test]
fn an_endless_series_stays_in_the_horizon() {
    let (mut r, now) = at_now();
    let reminders: Vec<Value> = (0..12).map(|i| json!({ "preset": "custom", "customMinutes": i + 1 })).collect();
    let ev = json!({ "id": "x", "title": "Flut", "date": "2020-01-01", "startTime": "00:05", "duration": "1h", "rrule": "FREQ=DAILY", "reminders": reminders });
    let plan = ask(&mut r, "planEvent", json!({ "ev": ev, "zone": zone() })).unwrap();
    let put = list(plan.get("put").unwrap());
    assert!(!put.is_empty() && put.len() <= 61 * 12, "{} entries", put.len());
    for e in &put {
        let f = num(e.get("fireAt"));
        assert!(f > now && f <= now + 61.0 * 86_400_000.0, "an entry outside the horizon: {}", e.text());
    }
}

#[test]
fn the_server_sees_no_names() {
    let (mut r, now) = at_now();
    let up = json!([
        { "eventId": "e1:2026-10-23:r0", "title": "Termin: Arzt Dr. Geheim", "body": "10:00", "fireAt": now + 3_600_000.0, "msg": { "k": "event", "title": "Arzt Dr. Geheim", "allday": false, "time": "10:00" } },
        { "eventId": "birthday:anna:2026:r0", "title": "Anna", "body": "", "fireAt": now + 7_200_000.0 },
    ]);
    let set = ask(&mut r, "serverSet", json!({ "upcoming": up })).unwrap();
    let text = set.text();
    for secret in ["Geheim", "Arzt", "Anna", "anna", "e1", "birthday", "title", "body", "msg"] {
        assert!(!text.contains(secret), "the server would see {secret}: {text}");
    }
    for e in list(&set) {
        let Jv::Obj(o) = &e else { panic!() };
        assert_eq!(o.keys().collect::<Vec<_>>(), vec!["id", "fireAt"], "only the hash and the instant");
        let id = String::from_utf16_lossy(e.get("id").and_then(Jv::as_str).unwrap());
        assert!(id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'), "an opaque id: {id}");
    }
}

#[test]
fn the_shell_gets_no_words_with_titles_off() {
    let (mut r, now) = at_now();
    let up = json!([{ "eventId": "e1", "title": "Termin: Geheim", "body": "Geheim", "fireAt": now + 60_000.0 }]);
    let out = ask(&mut r, "nativePayload", json!({ "upcoming": up, "showTitles": false })).unwrap();
    assert!(!out.text().contains("Geheim"), "{}", out.text());
    assert_eq!(list(&out).len(), 1, "the alarm itself stays");
}

#[test]
fn a_task_i_am_not_part_of_never_reminds_me() {
    let (mut r, _) = at_now();
    let task = json!({
        "id": "fremd", "title": "Fremde Aufgabe", "status": "open", "createdAt": "2026-10-10T08:00:00.000Z", "dueDate": "2026-10-22",
        "reminder": { "atMinutes": 600 }, "recurrence": "FREQ=DAILY",
        "invitedMembers": [{ "deviceId": "b1b1b1b1b1b1b1b1b1b1b1b1", "name": "P", "status": "open", "occurrences": { "__proto__": { "status": "open" } } }]
    });
    let base = json!({ "me": ME, "own": [ME], "parses": {}, "zone": zone(), "on": true });
    let mut args = base.clone();
    args["tasks"] = json!([task.clone()]);
    for q in ["planNudges", "planTaskReminders"] {
        let plan = ask(&mut r, q, args.clone()).unwrap();
        assert!(list(plan.get("put").unwrap()).is_empty(), "{q}: {}", plan.text());
    }
}

#[test]
fn a_broken_record_is_refused_whole() {
    let (mut r, _) = at_now();
    let z = zone();
    for (q, args) in [
        ("planEvent", json!({ "ev": null, "zone": z })),
        ("planEvent", json!({ "ev": { "id": "e", "date": "2026-10-22", "reminders": "abc" }, "zone": z })),
        ("planBlock", json!({ "block": { "id": "k", "startTime": 800, "daysOfWeek": [0], "reminders": [{ "preset": "10min" }] }, "days": {}, "zone": z })),
        ("planBirthdays", json!({ "birthdays": [{ "id": "b", "name": "B", "date": 1023 }], "rules": [{ "count": 1, "unit": "days" }], "zone": z })),
        ("planTaskReminders", json!({ "tasks": [{ "id": "t", "dueDate": 20261022, "reminder": { "atMinutes": 600 }, "status": "open" }], "me": ME, "own": [], "parses": {}, "zone": z })),
        ("planTaskReminders", json!({ "tasks": [{ "id": "t", "dueDate": "2026-10-22", "description": 5, "reminder": { "atMinutes": 600 }, "status": "open" }], "me": ME, "own": [], "parses": {}, "zone": z })),
    ] {
        let got = ask(&mut r, q, args.clone());
        assert!(matches!(&got, Err(m) if m.contains("TypeError: ")), "{q} {args}: {got:?}");
    }
}
