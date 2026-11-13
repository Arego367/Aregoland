//! Attacks on card 2's group invitations of a child (cover 4456, piece
//! 4456ac): an invitation comes from outside the family, so it must never
//! show more than 16 names or a name past 40, never a count below the names,
//! never a roster digest that is not 64 lower hex (the guardian's yes is
//! signed over it), never grow the inbox past its caps; the ask must keep the
//! full count while names fall to fit the envelope, and refuse when nothing
//! fits; the JSON face refuses bent questions.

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

fn add(m: &mut AppModel, child: &str, group: &str, extra: Value) -> Value {
    let mut r = json!({ "id": format!("{child}-{group}"), "childId": child, "groupId": group, "groupName": "G", "inviterId": "I", "inviterName": "O", "members": [], "memberCount": 0 });
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    let out = m.act(Card::Account, json!({ "parentInbox": { "op": "groupJoinAdd", "req": r.to_string() } })).unwrap();
    serde_json::from_str(out["entry"].as_str().unwrap()).unwrap()
}

fn ask(m: &mut AppModel, req: Value) -> Value {
    let out = m.query(Card::Account, json!({ "parentInbox": { "q": "groupJoinAsk", "req": req.to_string() } })).unwrap();
    out.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
}

#[test]
fn an_invitation_never_shows_more_than_it_may() {
    let (mut m, _) = rig();
    let members: Vec<Value> = (0..100).map(|i| json!({ "device_id": format!("{}{i}", "d".repeat(90)), "display_name": "n".repeat(500) })).collect();
    let e = add(&mut m, "K", "G", json!({ "members": members, "memberCount": 2, "rosterDigest": "AB".repeat(32) }));
    let shown = e["members"].as_array().unwrap();
    assert_eq!(shown.len(), 16);
    assert!(shown.iter().all(|x| x["deviceId"].as_str().unwrap().len() <= 64 && x["displayName"].as_str().unwrap().len() <= 40));
    assert_eq!(e["memberCount"], json!(16), "the count never below the names");
    assert!(e.get("rosterDigest").is_none(), "a digest in capitals is no digest");
    let e = add(&mut m, "K", "H", json!({ "rosterDigest": format!("{}g", "a".repeat(63)) }));
    assert!(e.get("rosterDigest").is_none());
}

#[test]
fn a_flood_never_grows_past_the_caps() {
    let (mut m, store) = rig();
    for c in 0..7 {
        for i in 0..60 {
            add(&mut m, &format!("K{c}"), &format!("G{i}"), json!({}));
        }
    }
    let cards: Vec<Value> = serde_json::from_slice(&store.get(&keys::AREGOLAND_PARENT_GROUP_JOIN_INBOX).unwrap().unwrap()).unwrap();
    assert_eq!(cards.len(), 300);
    assert!((0..7).all(|c| cards.iter().filter(|r| r["childId"] == format!("K{c}")).count() <= 50));
}

#[test]
fn names_fall_before_the_ask_does() {
    let (mut m, _) = rig();
    let members: Vec<Value> = (0..40).map(|i| json!({ "deviceId": format!("D{i}"), "displayName": "ü".repeat(60) })).collect();
    let p = ask(&mut m, json!({ "groupId": "G", "groupName": "x", "inviterId": "I", "inviterName": "O", "members": members, "rosterDigest": "a".repeat(64) }));
    assert_eq!(p["member_count"], json!(40), "the full count always travels");
    let n = p["members"].as_array().unwrap().len();
    assert!(n < 16, "names fell to fit, {n} left");
    assert!(p["members"].as_array().unwrap().iter().all(|x| x["display_name"].as_str().unwrap().chars().count() <= 40));
    let none = ask(&mut m, json!({ "groupId": "G", "groupName": "x", "inviterId": "I", "inviterName": "O", "members": [], "rosterDigest": "z".repeat(5000) }));
    assert_eq!(none, Value::Null, "nothing fits: no ask");
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "groupJoinAsk" }), json!({ "q": "groupJoinAsk", "req": json!({ "members": "x" }).to_string() }), json!({ "q": "groupJoinAsk", "req": json!({ "members": [null] }).to_string() })] {
        assert!(m.query(Card::Account, json!({ "parentInbox": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "groupJoinMark", "id": "x" }), json!({ "op": "groupJoinAdd", "req": "not json" })] {
        assert!(m.act(Card::Account, json!({ "parentInbox": a.clone() })).is_err(), "{a}");
    }
}
