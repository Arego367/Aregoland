//! Attacks on what a surface reads about its sendings (4454g, card 0's part
//! `delivery`): an order of another object or another kind that tries to
//! join a Sendung, a changed invitation that tries to hide an open first one,
//! a removed member „Erneut senden" would invite back, a file with its bytes
//! that tries to pass as gone, a circle entry without a group, shapes the face
//! does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_800_000_000_000.0;
const LATER: f64 = NOW + 1_000_000.0;
const PAST: f64 = NOW - 1.0;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn rec(id: &str, parked: Value, reached: Value) -> Value {
    json!(json!({ "id": id, "parked": parked, "reached": reached, "updatedAt": "2026-10-21T12:00:00.000Z" }).to_string())
}

/// An order of another object or another kind never joins a withdrawal.
#[test]
fn only_the_sendings_own_orders_count() {
    let m = model();
    let w = |orders: Value| ask(&m, json!({ "q": "srState", "kind": "withdrawal", "object": "event", "id": "e1", "record": null, "orders": orders, "same": [], "now": NOW })).unwrap();
    assert_eq!(w(json!([{ "target": "b", "kind": "invite", "eventId": "e1", "triesUntil": PAST }]))["state"], Value::Null, "another kind");
    assert_eq!(w(json!([{ "target": "b", "kind": "invite_cancel", "eventId": "e2", "triesUntil": PAST }]))["state"], Value::Null, "another object");
    assert_eq!(w(json!([{ "target": "b", "kind": "invite_cancel", "taskId": "e1", "triesUntil": PAST }]))["state"], Value::Null, "the id in another field");
    assert_eq!(w(json!([{ "target": "b", "kind": "invite_cancel", "eventId": "e1", "triesUntil": PAST }]))["state"], "not-delivered");
}

/// A later version does not hide an open first invitation; another device of the person that has it closes it.
#[test]
fn the_word_follows_the_first_invitation() {
    let m = model();
    let inv = |first_reached: Value, same: Value| {
        ask(&m, json!({ "q": "srState", "kind": "invitation", "id": "e1", "invitees": ["a1", "a2"], "me": "me",
            "record": rec("invite:e1", json!({ "a1": "v2", "a2": "v1" }), json!({})),
            "first": rec("invite-first:e1", json!({ "a1": "v1", "a2": "v1" }), first_reached),
            "removal": null, "calendar": [{ "target": "a1", "kind": "invite", "eventId": "e1", "triesUntil": LATER }], "same": same, "now": NOW })).unwrap()["word"].clone()
    };
    assert_eq!(inv(json!({}), json!([])), "invitation", "nobody has the first one");
    assert_eq!(inv(json!({ "a1": "v1" }), json!([])), "invitation", "a2 still waits for its first");
    assert_eq!(inv(json!({ "a1": "v1" }), json!([["a2", "a1"], ["a1", "a2"]])), "change", "a2 is a1's person, who has it");
    assert_eq!(inv(json!({ "a1": "x" }), json!([["a2", "a1"], ["a1", "a2"]])), "invitation", "an acknowledgement of something else is none");
}

/// „Erneut senden" never invites a removed member back, never un-invites a member; same person counts.
#[test]
fn an_ended_order_fits_the_members_or_not_at_all() {
    let m = model();
    let fits = |kind: Value, target: &str, same: Value| ask(&m, json!({ "q": "srFits", "object": "task", "kind": kind, "target": target, "members": ["me", "a1"], "same": same })).unwrap();
    assert_eq!(fits(json!("task_invite"), "b", json!([])), false);
    assert_eq!(fits(json!("task_invite_revoke"), "a1", json!([])), false);
    assert_eq!(fits(json!("task_invite_revoke"), "b", json!([])), true);
    assert_eq!(fits(json!("task_invite"), "a2", json!([["a1", "a2"]])), true, "another device of a member");
    assert_eq!(fits(json!("task_invite_revoke"), "a2", json!([["a1", "a2"]])), false);
    assert_eq!(fits(json!("task_list_invite_revoke"), "b", json!([])), false, "a list's kind is no task's");
    assert_eq!(fits(Value::Null, "a1", json!([])), true);
}

/// One ended file that still has its bytes keeps „send again".
#[test]
fn bytes_gone_only_when_all_are_gone() {
    let m = model();
    let gone = |have: Value| ask(&m, json!({ "q": "srBytesGone", "have": have })).unwrap();
    assert_eq!(gone(json!([false, false])), true);
    assert_eq!(gone(json!([false, true])), false);
    let chat = ask(&m, json!({ "q": "srState", "kind": "chat", "msgs": ["f"], "records": { "f": rec("chat:f", json!({ "b": "f" }), json!({})) },
        "text": [], "files": [{ "msgId": "f", "target": "b", "held": PAST, "ended": true }, { "msgId": "f", "target": "b", "held": PAST, "ended": false }, { "msgId": "f", "target": null, "ended": true }], "same": [], "now": NOW })).unwrap();
    assert_eq!(chat["check"], json!([["f", [0]]]), "only the ended file with a target is looked at");
}

/// An entry without a group joins no row; a group whose Sendungen all arrived has none.
#[test]
fn the_group_row_shows_only_uhr_or_x() {
    let m = model();
    let groups = ask(&m, json!({ "q": "srState", "kind": "circleGroups", "circle": [
        { "groupId": null, "key": "k0", "target": "b", "triesUntil": PAST },
        { "groupId": "", "key": "k1", "target": "b", "triesUntil": PAST },
        { "groupId": "g", "key": "k2", "target": "b", "triesUntil": LATER },
        { "groupId": "g", "key": "k3", "target": "c", "triesUntil": PAST },
        { "groupId": "h", "key": "k4", "target": "b", "triesUntil": LATER },
    ], "same": [], "now": NOW })).unwrap();
    assert_eq!(groups["states"], json!([["g", "not-delivered"], ["h", "in-delivery"]]));
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(ask(&m, json!({ "q": "srState", "kind": "everything", "same": [], "now": NOW })).is_err());
    assert!(ask(&m, json!({ "q": "srState", "kind": "answer", "id": "e", "record": { "parked": {} }, "calendar": [], "same": [], "now": NOW })).is_err(), "a record is its text");
    assert!(ask(&m, json!({ "q": "srState", "kind": "answer", "id": "e", "record": null, "calendar": [{ "target": "b", "order": {} }], "same": [], "now": NOW })).is_err());
    assert!(ask(&m, json!({ "q": "srState", "kind": "withdrawal", "object": "moment", "id": "x", "record": null, "orders": [], "same": [], "now": NOW })).is_err());
    assert!(ask(&m, json!({ "q": "srState", "kind": "circleGroups", "circle": [], "same": [["a"]], "now": NOW })).is_err());
    assert!(ask(&m, json!({ "q": "srFits", "object": "event", "kind": null, "target": "b", "members": [], "same": [] })).is_err());
}
