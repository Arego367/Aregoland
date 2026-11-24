//! Attacks on card 6's member continue flow rules (5202d,
//! `core/src/cards/house/continue_flow.rs`): a block that must stop the swap
//! and ones that must not, a statement from someone else than its old id, a
//! server answer that only looks like a yes or like a no, an anchoring that
//! must not repeat, the new founder telling himself, a seat outcome that
//! hides a failure, a resign plan that signs for the founder or forgets the
//! AL-ID.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

const NOW: &str = "2026-10-21T12:00:00.000Z";

#[test]
fn only_an_active_running_block_of_this_house_stops_it() {
    let m = model();
    let blocked = |b: Value| roles(&m, "continueOwnBlocked", json!({ "blocks": [b], "spaceId": "h", "now": NOW }));
    assert_eq!(blocked(json!({ "scope_target": "h", "status": "active", "expires_at": "2026-10-21T12:00:01.000Z" })), json!(true));
    assert_eq!(blocked(json!({ "scope_target": "h", "status": "active", "expires_at": NOW })), json!(false), "runs out now");
    assert_eq!(blocked(json!({ "scope_target": "hh", "status": "active", "expires_at": "2099" })), json!(false), "another house");
    assert_eq!(blocked(json!({ "scope_target": "h", "status": "Active", "expires_at": "2099" })), json!(false));
    assert_eq!(blocked(json!({ "scope_target": "h", "status": "active", "expires_at": 9e15 })), json!(false), "a number against a stamp is NaN");
    assert_eq!(roles(&m, "continueOwnBlocked", json!({ "blocks": [], "spaceId": "h", "now": NOW })), json!(false));
}

#[test]
fn a_statement_counts_only_from_its_old_id() {
    let m = model();
    let msg = json!({ "kind": "space-member-continue", "space_id": "h", "old": { "device_id": "o" }, "next": { "device_id": "n" }, "at": 5 });
    let key = |msg: &Value, s: &str| roles(&m, "continueGuardKey", json!({ "msg": msg, "senderDeviceId": s }));
    assert_eq!(key(&msg, "o"), json!("continue|h|o|n|5"));
    assert_eq!(key(&msg, "n"), Value::Null, "the new id may not send it");
    assert_eq!(key(&msg, ""), Value::Null);
    let mut other = msg.clone();
    other["kind"] = json!("space-member-continued");
    assert_eq!(key(&other, "o"), Value::Null);
    assert_eq!(roles(&m, "continuedGuardKey", json!({ "msg": msg })), Value::Null, "a statement is no answer");
}

#[test]
fn only_the_servers_plain_yes_and_its_own_no_count() {
    let m = model();
    let read = |ok: bool, data: Value| roles(&m, "continueVerifyAnswer", json!({ "ok": ok, "data": data }));
    assert_eq!(read(true, json!({ "ok": true })), json!("ok"));
    assert_eq!(read(true, json!({ "ok": 1 })), json!("unconfirmed"));
    assert_eq!(read(false, json!({ "ok": true })), json!("unconfirmed"), "not a 2xx");
    for e in ["not_same_person", "not_allowed", "invalid_statement", "statement_expired"] {
        assert_eq!(read(false, json!({ "error": e })), json!("refused"));
    }
    assert_eq!(read(false, json!({ "error": "rate_limited" })), json!("unconfirmed"));
    assert_eq!(read(false, json!({ "error": ["not_allowed"] })), json!("unconfirmed"));
    assert_eq!(read(false, Value::Null), json!("unconfirmed"));
}

#[test]
fn the_verify_body_drops_the_bundle_and_signs_all_six() {
    let m = model();
    let msg = json!({ "kind": "space-member-continue", "v": 1, "space_id": "h", "at": 5, "old": { "device_id": "o" }, "next": { "device_id": "n" }, "next_name": "N", "next_bundle": { "b": 1 } });
    let b = roles(&m, "continueVerifyBody", json!({ "me": { "deviceId": "f" }, "msg": msg, "timestamp": 9 }));
    assert_eq!(b["canonical"], json!("space-member-continue-verify|f|h|o|n|5|9"));
    assert!(b["statement"].get("next_bundle").is_none());
    assert_eq!(b["statement"]["next_name"], json!("N"));
}

#[test]
fn an_unknown_house_is_anchored_once_and_only_by_the_founders_own_change() {
    let m = model();
    let read = |a: Value, can: bool| roles(&m, "founderServerAnswer", json!({ "answer": a, "canAnchor": can }));
    assert_eq!(read(json!({ "ok": false, "error": "unknown_space" }), true), json!("anchor"));
    assert_eq!(read(json!({ "ok": false, "error": "unknown_space" }), false), json!("refused"));
    assert_eq!(read(json!({ "ok": false, "error": "network_error" }), true), json!("unreachable"));
    assert_eq!(read(json!({ "ok": false }), true), json!("refused"));
    assert_eq!(read(json!({ "ok": true, "approval": {} }), false), json!("go"));
}

#[test]
fn the_new_founder_tells_everyone_but_himself() {
    let m = model();
    let to = roles(&m, "founderRosterTo", json!({ "space": { "members": [{ "deviceId": "q" }, { "deviceId": "a" }, { "deviceId": "" }, { "deviceId": "b" }] }, "me": "q" }));
    assert_eq!(to, json!(["a", "", "b"]));
}

#[test]
fn every_failed_move_is_named_and_only_network_ones_are_unreachable() {
    let m = model();
    let out = roles(&m, "seatMovesOutcome", json!({ "results": [
        { "name": "A", "id": "a", "result": "done" }, { "name": "", "id": "b", "result": "unreachable" },
        { "name": "C", "id": "c", "result": "refused" }, { "id": "d", "result": "not-possible" },
    ] }));
    assert_eq!(out, json!({ "ok": false, "failed": ["b", "C", "d"], "unreachable": ["b"] }));
    assert_eq!(roles(&m, "seatMovesOutcome", json!({ "results": [] })), json!({ "ok": true, "failed": [], "unreachable": [] }));
}

#[test]
fn the_new_founder_signs_for_the_others_and_keeps_the_house_grants() {
    let m = model();
    let space = json!({ "id": "h", "alId": "AL-H", "alIdGrant": { "issued_at": 7 }, "fskGrant": { "issued_at": 8 }, "members": [
        { "deviceId": "q", "role": "founder", "roles": ["founder"] }, { "deviceId": "a", "role": "admin", "roles": ["admin"] }, { "deviceId": "g", "role": "guest", "roles": ["guest"] },
    ] });
    let plan = roles(&m, "founderResignPlan", json!({ "space": space, "me": "q" }));
    assert_eq!(plan["targets"].as_array().unwrap().iter().map(|t| t["deviceId"].clone()).collect::<Vec<_>>(), vec![json!("a")]);
    assert_eq!(plan["alIdGrant"], json!({ "spaceId": "h", "alId": "AL-H", "founderId": "q", "previousIssuedAt": 7 }));
    assert_eq!(plan["fskGrant"], json!({ "spaceId": "h", "founderId": "q", "previousIssuedAt": 8 }));
    let mut plain = space.clone();
    plain.as_object_mut().unwrap().remove("alId");
    assert_eq!(roles(&m, "founderResignPlan", json!({ "space": plain, "me": "q" }))["alIdGrant"], Value::Null);
}

#[test]
fn the_answer_names_the_statement_and_a_reason_only_when_given() {
    let m = model();
    let msg = json!({ "space_id": "h", "old": { "device_id": "o" }, "next": { "device_id": "n" }, "at": 5 });
    assert_eq!(roles(&m, "continueReply", json!({ "msg": msg, "status": "done" })), json!({ "kind": "space-member-continued", "space_id": "h", "old_id": "o", "new_id": "n", "at": 5, "status": "done" }));
    assert_eq!(roles(&m, "continueReply", json!({ "msg": msg, "status": "refused", "reason": "blocked" }))["reason"], json!("blocked"));
    let rights = json!([{ "memberDeviceId": "o", "roomId": "r1" }, { "memberDeviceId": "x", "roomId": "r2" }]);
    assert_eq!(roles(&m, "continueRightsToMove", json!({ "rights": rights, "oldId": "o" })), json!([{ "memberDeviceId": "o", "roomId": "r1" }]));
}
