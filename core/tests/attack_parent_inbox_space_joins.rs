//! Attacks on card 2's house join wishes (cover 4456, piece 4456ab): a
//! child's device relays them, so a flood must never grow the inbox past its
//! caps, a long house name never past its bound, an answered wish whose yes
//! still waits must never get its buttons back, the ask must never carry a
//! cut blob or a bundle past the envelope, and the JSON face refuses bent
//! questions.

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

fn add(m: &mut AppModel, child: &str, space: &str, extra: Value) -> Value {
    let mut r = json!({ "id": format!("{child}-{space}"), "childId": child, "spaceId": space, "spaceName": "H", "gruenderId": "G", "sealed": "s" });
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    m.act(Card::Account, json!({ "parentInbox": { "op": "spaceJoinAdd", "req": r.to_string() } })).unwrap()
}

fn inbox(store: &MemoryStore) -> Vec<Value> {
    store.get(&keys::AREGOLAND_PARENT_SPACE_JOIN_INBOX).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
}

fn ask(m: &mut AppModel, req: Value) -> Value {
    let out = m.query(Card::Account, json!({ "parentInbox": { "q": "spaceJoinAsk", "req": req.to_string() } })).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

#[test]
fn a_flood_never_grows_past_the_caps() {
    let (mut m, store) = rig();
    for c in 0..8 {
        for i in 0..60 {
            add(&mut m, &format!("K{c}"), &format!("H{i}"), json!({ "spaceName": "n".repeat(900) }));
        }
    }
    let cards = inbox(&store);
    assert_eq!(cards.len(), 300);
    assert!((0..8).all(|c| cards.iter().filter(|r| r["childId"] == format!("K{c}")).count() <= 50));
    assert!(cards.iter().all(|r| r["spaceName"].as_str().unwrap().len() <= 200));
}

#[test]
fn an_answered_wish_whose_yes_waits_keeps_its_state() {
    let (mut m, store) = rig();
    add(&mut m, "K1", "H1", json!({}));
    m.act(Card::Account, json!({ "parentInbox": { "op": "spaceJoinMark", "id": "K1-H1", "now": 5.0 } })).unwrap();
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, json!([{ "childId": "K1", "key": "spacejoin:H1", "message": { "t": "x" } }]).to_string().as_bytes()).unwrap();
    let again = add(&mut m, "K1", "H1", json!({ "id": "repeat", "spaceName": "anders" }));
    let entry: Value = serde_json::from_str(again["entry"].as_str().unwrap()).unwrap();
    assert_eq!((entry["id"].clone(), entry["answeredAt"].clone()), (json!("K1-H1"), json!(5)), "a repeat answers with the answered card");
    assert_eq!(inbox(&store).len(), 1);
}

#[test]
fn the_ask_never_carries_a_cut_blob_or_a_bundle_past_the_envelope() {
    let (mut m, _) = rig();
    let long = ask(&mut m, json!({ "spaceId": "H", "spaceName": "x", "gruenderId": "G", "sealed": "b".repeat(4097) }));
    assert_eq!(long["sealed"], json!(""), "a long blob is dropped, never cut");
    let wide = ask(&mut m, json!({ "spaceId": "H", "spaceName": "x", "gruenderId": "G", "sealed": "b".repeat(3000), "bundle": { "k": "v".repeat(1993) } }));
    assert!(wide.get("bundle").is_none(), "blob and bundle together past 5000");
    let fits = ask(&mut m, json!({ "spaceId": "H", "spaceName": "x", "gruenderId": "G", "sealed": "b".repeat(3000), "bundle": { "k": "v".repeat(1992) } }));
    assert!(fits.get("bundle").is_some(), "exactly 5000 rides along");
    let capped = ask(&mut m, json!({ "spaceId": "s".repeat(300), "spaceName": "n".repeat(300), "gruenderId": "g".repeat(300), "aboveLevel": "yes" }));
    assert_eq!((capped["space_id"].as_str().unwrap().len(), capped["space_name"].as_str().unwrap().len(), capped["gruender_id"].as_str().unwrap().len()), (64, 80, 64));
    assert_eq!(capped["above_level"], json!(true));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    assert!(m.query(Card::Account, json!({ "parentInbox": { "q": "spaceJoinAsk" } })).is_err());
    for a in [json!({ "op": "spaceJoinMark", "id": "x" }), json!({ "op": "spaceJoinAdd", "req": "not json" }), json!({ "op": "spaceJoinRemove" })] {
        assert!(m.act(Card::Account, json!({ "parentInbox": a.clone() })).is_err(), "{a}");
    }
}
