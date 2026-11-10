//! Attacks on the child calendar part (cover 4456, piece 4456c): a held
//! invitation decides what a guardian is asked to allow, so another inviter
//! must not take one over under its id, a flood must not run past the caps of
//! 30 and of 10 per inviter, a run that still needs the platform's answer
//! must write nothing, a bent store must not throw where the web did not or
//! open a house list it never had, and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_794_301_200_000.0; // 2026-11-10T09:00:00Z

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW as i64) };
    (AppModel::new(cx), store)
}

fn facts(id: &str, org: &str, date: &str) -> String {
    format!(r#"{{"eventId":{},"title":"T","date":{},"organizerDeviceId":{}}}"#, json!(id), json!(date), json!(org))
}

/// A hold with the answer for the one local end-of-day this test uses.
fn hold(m: &mut AppModel, f: &str) -> Value {
    let f2: Value = serde_json::from_str(f).unwrap();
    let text = format!("{}T23:59:59", f2["date"].as_str().unwrap_or(""));
    let key = json!(["dateParse", json!(text).to_string()]).to_string();
    let ms = if text.starts_with("2026-11-20") { json!(1_795_215_599_000.0) } else { Value::Null };
    m.act(Card::Account, json!({ "childCalendar": { "op": "hold", "facts": f, "name": "\"x\"", "record": "{}", "now": NOW, "answers": { key: ms } } })).unwrap()
}

fn held_count(store: &MemoryStore) -> usize {
    store.get(&keys::AREGOLAND_CALENDAR_INVITES_HELD).unwrap().map_or(0, |b| serde_json::from_slice::<Value>(&b).unwrap().as_array().unwrap().len())
}

#[test]
fn another_inviter_cannot_take_a_held_invitation_over() {
    let (mut m, store) = rig();
    assert_eq!(hold(&mut m, &facts("e1", "ORG", "2026-11-20"))["result"], json!("held"));
    let before = store.get(&keys::AREGOLAND_CALENDAR_INVITES_HELD).unwrap();
    assert_eq!(hold(&mut m, &facts("e1", "EVIL", "2026-11-20"))["result"], json!("no"));
    assert_eq!(store.get(&keys::AREGOLAND_CALENDAR_INVITES_HELD).unwrap(), before, "the held one stays as it was");
}

#[test]
fn a_flood_stays_inside_the_caps() {
    let (mut m, store) = rig();
    for i in 0..50 {
        hold(&mut m, &facts(&format!("a{i}"), "ONE", "2026-11-20"));
    }
    assert_eq!(held_count(&store), 10, "10 from one inviter");
    for i in 0..100 {
        hold(&mut m, &facts(&format!("b{i}"), &format!("O{i}"), "2026-11-20"));
    }
    assert_eq!(held_count(&store), 30, "30 in all");
}

#[test]
fn a_run_that_still_asks_writes_nothing() {
    let (mut m, store) = rig();
    let out = m.act(Card::Account, json!({ "childCalendar": { "op": "hold", "facts": facts("e1", "ORG", "11/20/2026"), "name": "\"x\"", "record": "{}", "now": NOW } })).unwrap();
    assert!(out.get("need").is_some(), "the platform's Date.parse is asked: {out}");
    assert!(store.get(&keys::AREGOLAND_CALENDAR_INVITES_HELD).unwrap().is_none());
    // A past day is not held, whatever else.
    let past = facts("e2", "ORG", "2026-11-01");
    let key = json!(["dateParse", json!("2026-11-01T23:59:59").to_string()]).to_string();
    let out = m.act(Card::Account, json!({ "childCalendar": { "op": "hold", "facts": past, "name": "\"x\"", "record": "{}", "now": NOW, "answers": { key: 1_793_919_599_000.0 } } })).unwrap();
    assert_eq!(out["result"], json!("no"));
}

#[test]
fn a_bent_settings_store_opens_no_house_list() {
    let (m, store) = rig();
    for bent in [r#"{"visibleSpaceIds":"h1"}"#, r#"{"visibleSpaceIds":{"0":"h1"}}"#, "null", "[\"h1\"]", "kaputt"] {
        store.put(&keys::AREGOLAND_CHILD_SETTINGS, bent.as_bytes()).unwrap();
        assert_eq!(m.query(Card::Account, json!({ "childCalendar": { "q": "visibleSpaces", "selfDetermined": false } })).unwrap(), Value::Null, "{bent}");
    }
    // From 12 on there is none, whatever the store holds.
    store.put(&keys::AREGOLAND_CHILD_SETTINGS, br#"{"visibleSpaceIds":["h1"]}"#).unwrap();
    assert_eq!(m.query(Card::Account, json!({ "childCalendar": { "q": "visibleSpaces", "selfDetermined": true } })).unwrap(), Value::Null);
}

#[test]
fn a_bent_outbox_throws_only_where_the_web_threw() {
    let (mut m, store) = rig();
    store.put(&keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX, b"kaputt").unwrap();
    // `JSON.parse` failing reads as an empty list: adding works.
    assert!(m.act(Card::Account, json!({ "childCalendar": { "op": "addOutbox", "proposal": r#"{"proposalId":"p"}"# } })).is_ok());
    store.put(&keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX, b"{}").unwrap();
    let e = m.act(Card::Account, json!({ "childCalendar": { "op": "addOutbox", "proposal": r#"{"proposalId":"p"}"# } })).unwrap_err();
    assert!(e.to_string().contains("TypeError"), "{e}");
    assert_eq!(store.get(&keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX).unwrap().unwrap(), b"{}".to_vec(), "nothing written");
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [
        json!({ "q": "held" }),
        json!({ "q": "held", "now": "x" }),
        json!({ "q": "digest", "facts": 5 }),
        json!({ "q": "spaceFilter", "spaceIds": [], "filter": [5] }),
        json!({ "q": "visibleSpaces" }),
        json!({ "q": "outbox", "extra": 1 }),
    ] {
        assert!(m.query(Card::Account, json!({ "childCalendar": q.clone() })).is_err(), "{q}");
    }
    for a in [
        json!({ "op": "hold", "facts": "{}", "name": "\"x\"" }),
        json!({ "op": "hold", "facts": "not json", "name": "\"x\"", "now": NOW }),
        json!({ "op": "restore", "list": "{}" }),
        json!({ "op": "setStatus", "id": "p", "status": "approved" }),
        json!({ "op": "saveVisibleSpaces", "ids": [5] }),
    ] {
        assert!(m.act(Card::Account, json!({ "childCalendar": a.clone() })).is_err(), "{a}");
    }
}
