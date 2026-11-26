//! 5267x „Abwechselnd erledigen" (card 0.1.119, Aras Q1097/Q1141/Q1142): a
//! group task taken in turns. Who is up follows from the done marks: the turn
//! passes on only when the one up did their occurrence, a missed day keeps it
//! with them; the creator's tick counts for the one up.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const EMMA: &str = "e1e1e1e1e1e1e1e1e1e1e1e1";
const MIA: &str = "f2f2f2f2f2f2f2f2f2f2f2f2";
const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";

fn call(r: &mut Rig, act: bool, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) }?;
    Ok(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone())
}

/// Saturdays from 7 Nov 2026, Emma first.
fn task(members: Value) -> Value {
    json!({
        "id": "bad", "title": "Bad putzen", "status": "open", "createdAt": "2026-11-01T08:00:00.000Z",
        "dueDate": "2026-11-07", "recurrence": "FREQ=WEEKLY;BYDAY=SA", "invitedBy": ME,
        "invitedMembers": members, "turns": { "order": [EMMA, MIA] },
    })
}

fn member(id: &str, occ: Value) -> Value {
    json!({ "deviceId": id, "name": id, "status": "open", "updatedAt": "2026-11-01T08:00:00.000Z", "occurrences": occ })
}

fn up(r: &mut Rig, t: &Value, date: &str) -> (String, String) {
    let got = call(r, false, "turn", json!({ "task": t, "date": date })).unwrap()["ret"].clone();
    (got["up"].as_str().unwrap_or("-").to_string(), got["next"].as_str().unwrap_or("-").to_string())
}

#[test]
fn the_turn_passes_only_when_done() {
    let mut r = rig();
    // Nothing done yet: Emma is up every Saturday, Mia after her.
    let none = task(json!([member(EMMA, json!({})), member(MIA, json!({}))]));
    assert_eq!(up(&mut r, &none, "2026-11-07"), (EMMA.into(), MIA.into()));
    assert_eq!(up(&mut r, &none, "2026-11-21"), (EMMA.into(), MIA.into()), "a missed day keeps the turn");
    // Emma did the 7th: Mia is up on the 14th; Mia missed it, still Mia on the 21st.
    let one = task(json!([member(EMMA, json!({ "2026-11-07": { "status": "done" } })), member(MIA, json!({}))]));
    assert_eq!(up(&mut r, &one, "2026-11-14"), (MIA.into(), EMMA.into()));
    assert_eq!(up(&mut r, &one, "2026-11-21"), (MIA.into(), EMMA.into()));
    // The 7th itself is still Emma's, and done.
    let day = call(&mut r, false, "turn", json!({ "task": one, "date": "2026-11-07" })).unwrap()["ret"].clone();
    assert_eq!((day["up"].as_str(), day["done"].as_bool()), (Some(EMMA), Some(true)));
    // A date between Saturdays answers for the next one.
    assert_eq!(up(&mut r, &one, "2026-11-10"), (MIA.into(), EMMA.into()));
    // Mia ticking Emma's day does not pass Emma's turn.
    let wrong = task(json!([member(EMMA, json!({})), member(MIA, json!({ "2026-11-07": { "status": "done" } }))]));
    assert_eq!(up(&mut r, &wrong, "2026-11-14"), (EMMA.into(), MIA.into()));
}

#[test]
fn no_turns_without_two_people_or_a_series() {
    let mut r = rig();
    let mut one = task(json!([member(EMMA, json!({}))]));
    one["turns"] = json!({ "order": [EMMA, EMMA] });
    assert!(call(&mut r, false, "turn", json!({ "task": one, "date": "2026-11-07" })).unwrap()["ret"].get("up").is_none());
    let mut plain = task(json!([member(EMMA, json!({})), member(MIA, json!({}))]));
    plain.as_object_mut().unwrap().remove("recurrence");
    assert!(call(&mut r, false, "turn", json!({ "task": plain, "date": "2026-11-07" })).unwrap()["ret"].get("up").is_none());
}

#[test]
fn the_creators_tick_counts_for_the_one_up() {
    let mut r = rig();
    r.now.store(aregoland_core::js::parse_iso("2026-11-07T18:00:00Z").unwrap(), Ordering::SeqCst);
    let t = task(json!([member(EMMA, json!({})), member(MIA, json!({}))]));
    r.store.raw_put(&LocalKey::known("aregoland_tasks").unwrap(), Some(&json!([t]).to_string()));
    let clock = json!({ "walls": {}, "days": {}, "parses": { "2026-11-01T08:00:00.000Z": 1_793_520_000_000_i64 } });
    let got = call(&mut r, true, "decide", json!({ "taskId": "bad", "memberDeviceId": EMMA, "decision": "approved", "occDate": "2026-11-07", "own": [ME], "clock": clock })).unwrap();
    let saved = got["ret"].clone();
    assert!(saved["invitedMembers"][0]["approvedDates"]["2026-11-07"].is_string(), "{got}");
    assert_eq!(up(&mut r, &saved, "2026-11-14"), (MIA.into(), EMMA.into()));
}
