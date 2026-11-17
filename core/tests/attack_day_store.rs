//! Attacks on card 5's event store and day frame (3897a): what a contact, an
//! own device or a broken store can put in front of these rules.
//!
//! * A received RSVP (a contact's packet): only the invitees the line proves
//!   take the answer — a proof list that is too long, too short or holds
//!   „truthy" non-booleans proves nothing more; a peer the line proves for no
//!   invitee changes nothing; a proof list that is no list is refused before
//!   anything is written.
//! * A counter-proposal (a contact's packet) applies only from an invitee.
//! * Values from the own devices (the Alltag layout's value pot) and stored
//!   texts: whatever their size, the answer stays as small as the rule says
//!   (six cards, ten task-form cards, five birthday reminders, 31 rolling
//!   days); `__proto__` members are only members; a text nested deeper than
//!   any record is no appointment list, and nothing panics.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const PEER: &str = "f00df00df00df00df00df00d";
const OTHER: &str = "abcabcabcabcabcabcabcabc";

fn call(r: &mut Rig, act: bool, part: &str, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ part: { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) }?;
    let text = out.as_str().unwrap().to_string();
    Ok(serde_json::from_str::<Value>(&text).unwrap()["v"].clone())
}

fn seed(r: &Rig, key: &str, text: &str) {
    r.store.raw_put(&LocalKey::known(key).unwrap(), Some(text));
}

fn stored(r: &Rig, key: &str) -> Option<String> {
    r.store.inner.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn events_with(invitees: Value) -> String {
    json!([{ "id": "e1", "title": "T", "reminders": [], "invitees": invitees }]).to_string()
}

#[test]
fn rsvp_takes_only_proven_invitees() {
    let inv = json!([{ "deviceId": OTHER, "status": "pending" }, { "deviceId": PEER, "status": "pending" }]);
    for proven in [json!([]), json!([false]), json!([false, false]), json!(["yes", 1]), json!([null, {}])] {
        let mut r = rig();
        seed(&r, "aregoland_calendar_events", &events_with(inv.clone()));
        let before = stored(&r, "aregoland_calendar_events");
        let got = call(&mut r, true, "events", "rsvp", json!({ "eventId": "e1", "status": "accepted", "proven": proven })).unwrap();
        assert_eq!(got, json!("noInvitee"), "{proven}");
        assert_eq!(stored(&r, "aregoland_calendar_events"), before, "{proven}: nothing written");
    }
    // A proof list longer than the invitees proves no further entry.
    let mut r = rig();
    seed(&r, "aregoland_calendar_events", &events_with(inv.clone()));
    let got = call(&mut r, true, "events", "rsvp", json!({ "eventId": "e1", "status": "accepted", "proven": [false, true, true, true] })).unwrap();
    let invitees = &got["ev"]["invitees"];
    assert_eq!(invitees.as_array().unwrap().len(), 2);
    assert_eq!(invitees[0]["status"], json!("pending"), "the unproven invitee keeps its answer");
    assert_eq!(invitees[1]["status"], json!("accepted"));
}

#[test]
fn rsvp_refuses_a_proof_that_is_no_list() {
    let mut r = rig();
    seed(&r, "aregoland_calendar_events", &events_with(json!([{ "deviceId": PEER, "status": "pending" }])));
    let before = stored(&r, "aregoland_calendar_events");
    for proven in [json!(true), json!("all"), json!({ "0": true })] {
        assert!(call(&mut r, true, "events", "rsvp", json!({ "eventId": "e1", "status": "accepted", "proven": proven })).is_err());
        assert_eq!(stored(&r, "aregoland_calendar_events"), before);
    }
}

#[test]
fn rsvp_finds_no_event_by_a_broken_id() {
    let mut r = rig();
    seed(&r, "aregoland_calendar_events", &events_with(json!([{ "deviceId": PEER, "status": "pending" }])));
    for id in [json!(null), json!(["e1"]), json!({ "id": "e1" }), json!("E1"), json!("e1 ")] {
        assert_eq!(call(&mut r, true, "events", "rsvp", json!({ "eventId": id, "status": "accepted", "proven": [true] })).unwrap(), json!("noEvent"), "{id}");
    }
}

#[test]
fn counter_proposal_applies_only_from_an_invitee() {
    let mut r = rig();
    let events = json!([{ "id": "e1", "invitees": [{ "deviceId": OTHER }] }]);
    let prop = json!({ "eventId": "e1", "fromDeviceId": PEER, "proposalId": "p" });
    for proven in [json!([false]), json!([]), json!(["yes"]), json!([1])] {
        assert_eq!(call(&mut r, false, "alt", "applyState", json!({ "events": events, "prop": prop, "proven": proven })).unwrap(), json!("gone"), "{proven}");
    }
}

#[test]
fn a_received_layout_stays_small() {
    let mut r = rig();
    let many: Vec<Value> = (0..20_000).map(|i| json!({ "count": 1 + i % 99, "unit": "days" })).collect();
    let order: Vec<Value> = (0..20_000).map(|i| json!(format!("k{i}"))).collect();
    let raw = json!({
        "order": order, "cards": { "x": "open", "__proto__": "off" },
        "birthdays": { "show": true, "reminders": many },
        "taskForm": { "order": order, "shown": { "__proto__": true } },
        "__proto__": { "weekPlan": false }, "evil": "x".repeat(100_000),
    });
    let got = call(&mut r, false, "layout", "normalize", json!({ "raw": raw })).unwrap();
    assert_eq!(got["order"].as_array().unwrap().len(), 6);
    // 4390: the old member of „Neue Aufgabe" is dropped like any unknown part.
    assert!(got.get("taskForm").is_none());
    assert_eq!(got["birthdays"]["reminders"].as_array().unwrap().len(), 5);
    assert_eq!(got["weekPlan"], json!(true), "a __proto__ member sets nothing");
    let keys: Vec<&String> = got.as_object().unwrap().keys().collect();
    assert!(keys.iter().all(|k| ["order", "cards", "weekPlan", "birthdays", "cooking"].contains(&k.as_str())), "{keys:?}");
    // Written through the value pot's apply: the same small value is stored.
    let done = call(&mut r, true, "layout", "save", json!({ "value": raw })).unwrap();
    assert_eq!(done["ok"], json!(true));
    assert!(stored(&r, "aregoland_day_layout").unwrap().len() < 2_000);
}

#[test]
fn rolling_days_stay_bounded() {
    let mut r = rig();
    for count in [json!(1e9), json!("1e300"), json!(-5), json!(f64::MAX)] {
        let got = call(&mut r, false, "grid", "rolling", json!({ "anchor": "2026-10-26", "count": count, "days": [0, 1, 2, 3, 4, 5, 6] })).unwrap();
        assert!(got.as_array().unwrap().len() <= 31, "{count}");
    }
    // A weekday no day has: the loop stops at its safety, with nothing.
    let got = call(&mut r, false, "grid", "rolling", json!({ "anchor": "275760-09-12", "count": 31, "days": [3] })).unwrap();
    assert!(got.as_array().unwrap().len() <= 31);
}

#[test]
fn a_store_nested_too_deep_is_no_list() {
    let mut r = rig();
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    seed(&r, "aregoland_calendar_events", &deep);
    assert_eq!(call(&mut r, false, "events", "load", json!({})).unwrap(), json!([]));
    seed(&r, "aregoland_day_layout", &format!("{}1{}", "{\"a\":".repeat(50_000), "}".repeat(50_000)));
    let got = call(&mut r, false, "layout", "load", json!({})).unwrap();
    assert_eq!(got["order"].as_array().unwrap().len(), 6);
    seed(&r, "aregoland_calendar_days_config", &deep);
    assert_eq!(call(&mut r, false, "days", "config", json!({})).unwrap()["count"], json!(3));
}

/// 5006: the „Woche" view shows 1 to 7 days side by side — 6 and 7 stand,
/// above 7 and below 1 are cut back, half days round.
#[test]
fn the_days_count_is_cut_to_one_to_seven() {
    let mut r = rig();
    for (stored, shown) in [(json!(6), 6), (json!(7), 7), (json!(9.4), 7), (json!(6.6), 7), (json!(0), 1), (json!(-3), 1)] {
        let cfg = json!({ "count": stored, "selectedDays": [0, 1, 2, 3, 4, 5, 6], "startHour": 0, "endHour": 24 }).to_string();
        seed(&r, "aregoland_calendar_days_config", &cfg);
        assert_eq!(call(&mut r, false, "days", "config", json!({})).unwrap()["count"], json!(shown), "{stored}");
    }
}

#[test]
fn a_refused_write_keeps_the_old_appointments_committed() {
    let mut r = rig();
    seed(&r, "aregoland_calendar_events", &events_with(json!([{ "deviceId": PEER, "status": "pending" }])));
    let before = stored(&r, "aregoland_calendar_events");
    r.store.full.store(true, Ordering::SeqCst);
    let got = call(&mut r, true, "events", "rsvp", json!({ "eventId": "e1", "status": "declined", "proven": [true] })).unwrap();
    r.store.full.store(false, Ordering::SeqCst);
    assert_eq!(got["ev"]["invitees"][0]["status"], json!("declined"));
    assert_eq!(stored(&r, "aregoland_calendar_events"), before, "the store refused it");
    // …and the shelf gives the answer back to the next read.
    let again = call(&mut r, false, "events", "load", json!({})).unwrap();
    assert_eq!(again[0]["invitees"][0]["status"], json!("declined"));
}
