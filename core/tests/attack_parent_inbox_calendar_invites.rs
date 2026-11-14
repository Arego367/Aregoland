//! Attacks on card 2's appointment invitations of a child (cover 4456, piece
//! 4456ae): an invitation comes from outside the family, so one without a
//! child, an appointment, an inviter, a 64-hex digest (the guardian's yes is
//! signed over it) or a real day is never filed; no field grows past its
//! bound and no custom duration past 31 days; the same version never
//! replaces its answered card, a changed one always does; a broken entry in
//! the inbox never stops it; the ask gives up the place and the title before
//! the day, the time or who invites; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_560_400_000) };
    (AppModel::new(cx), store)
}

fn msg(ev: &str, extra: Value) -> Value {
    let mut m = json!({ "event_id": ev, "inviter_id": "ORG", "inviter_name": "T", "invite_digest": "cd".repeat(32), "date": "2026-11-20", "title": "X" });
    for (k, v) in extra.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

fn add(m: &mut AppModel, child: &str, msg: Value) -> Value {
    let a = json!({ "parentInbox": { "op": "calendarInviteAdd", "child": child, "msg": msg.to_string(), "answers": { "[\"rid\",\"\\\"calreq\\\"\"]": "calreq_x" } } });
    let out = m.act(Card::Account, a).unwrap();
    out["entry"].as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
}

#[test]
fn an_invitation_that_does_not_hold_is_never_filed() {
    let (mut m, store) = rig();
    for (child, bent) in [("", msg("E", json!({}))), ("K", msg("", json!({}))), ("K", msg("E", json!({ "inviter_id": "" }))), ("K", msg("E", json!({ "invite_digest": "CD".repeat(32) }))), ("K", msg("E", json!({ "invite_digest": "cd".repeat(31) }))), ("K", msg("E", json!({ "date": "2026-11-20T10:00" }))), ("K", msg("E", json!({ "date": 20261120 })))] {
        assert_eq!(add(&mut m, child, bent.clone()), Value::Null, "{child} {bent}");
    }
    assert!(store.get(&keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX).unwrap().is_none());
}

#[test]
fn no_field_grows_past_its_bound() {
    let (mut m, _) = rig();
    let e = add(&mut m, "K", msg("e".repeat(300).as_str(), json!({ "title": "t".repeat(900), "address": "a".repeat(900), "group_name": "g".repeat(900), "inviter_name": "n".repeat(900), "start_time": "17:30:59", "duration": "d".repeat(90), "end_date": "2026-11-21T00:00", "custom_duration_minutes": 1e12 })));
    let len = |k: &str| e[k].as_str().unwrap().len();
    assert_eq!((len("eventId"), len("title"), len("address"), len("groupName"), len("inviterName")), (64, 120, 120, 200, 80));
    assert_eq!((len("startTime"), len("duration"), len("endDate")), (5, 16, 10));
    assert_eq!(e["customDurationMinutes"], json!(44640), "at most 31 days");
}

#[test]
fn the_same_version_keeps_its_card_and_a_changed_one_replaces_it() {
    let (mut m, store) = rig();
    let first = add(&mut m, "K", msg("E", json!({})));
    let same = add(&mut m, "K", msg("E", json!({ "title": "other" })));
    assert_eq!(same, first, "the same version answers with its card");
    let changed = add(&mut m, "K", msg("E", json!({ "invite_digest": "ef".repeat(32), "title": "neu" })));
    assert_eq!(changed["title"], "neu");
    let cards: Vec<Value> = serde_json::from_slice(&store.get(&keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX).unwrap().unwrap()).unwrap();
    assert_eq!(cards.len(), 1, "one card per child and appointment");
}

#[test]
fn a_broken_entry_never_stops_the_inbox() {
    let (mut m, store) = rig();
    store.put(&keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX, json!([null, 5, { "childId": "K" }, { "id": "ok", "childId": "K", "eventId": "E9", "answeredAt": 5 }]).to_string().as_bytes()).unwrap();
    assert!(add(&mut m, "K", msg("E1", json!({}))).is_object());
    let out = m.act(Card::Account, json!({ "parentInbox": { "op": "sweep", "devices": ["K"] } })).unwrap();
    assert_eq!(out["count"], json!(1), "the answered card goes, the broken ones were never read");
    let cards: Vec<Value> = serde_json::from_slice(&store.get(&keys::AREGOLAND_PARENT_CALENDAR_INVITE_INBOX).unwrap().unwrap()).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0]["eventId"], "E1");
}

#[test]
fn the_ask_gives_up_the_place_and_the_title_first() {
    let m = rig().0;
    let mut m = m;
    let ask = |m: &mut AppModel, n: usize| -> Value {
        let inv = json!({ "eventId": "E", "title": "ü".repeat(120), "date": "2026-11-20", "startTime": "17:30", "address": "ü".repeat(120), "organizerDeviceId": "ORG", "organizerName": "T", "digest": "z".repeat(n) });
        let out = m.query(Card::Account, json!({ "parentInbox": { "q": "calendarInviteAsk", "inv": inv.to_string() } })).unwrap();
        out.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
    };
    let whole = ask(&mut m, 0);
    assert!(whole.get("address").is_some() && whole["title"].as_str().unwrap().chars().count() == 120, "what fits goes whole");
    let placeless = ask(&mut m, 1300);
    assert!(placeless.get("address").is_none() && placeless["title"].as_str().unwrap().chars().count() == 120, "the place goes first");
    let short = ask(&mut m, 1550);
    assert!(short.get("address").is_none() && short["title"].as_str().unwrap().chars().count() == 40, "then the title shrinks");
    for p in [&whole, &placeless, &short] {
        assert_eq!((p["date"].clone(), p["start_time"].clone(), p["inviter_id"].clone()), (json!("2026-11-20"), json!("17:30"), json!("ORG")), "the day, the time and who invites never");
    }
    assert_eq!(ask(&mut m, 5000), Value::Null, "nothing fits: no ask");
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    assert!(m.query(Card::Account, json!({ "parentInbox": { "q": "calendarInviteAsk" } })).is_err());
    for a in [json!({ "op": "calendarInviteAdd", "child": "K" }), json!({ "op": "calendarInviteAdd", "child": "K", "msg": "not json" }), json!({ "op": "calendarInviteWithdraw", "child": "K" })] {
        assert!(m.act(Card::Account, json!({ "parentInbox": a.clone() })).is_err(), "{a}");
    }
}
