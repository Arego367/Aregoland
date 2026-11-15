//! Attacks on the rows of my sendings (4454bi, card 0's part `delivery`): a
//! group message that tries to mark a 1:1 chat, a sending that is no longer
//! the chat's newest, an invitation answered by a message since, a chat marked
//! twice, a declined answer already delivered, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_800_000_000_000.0;
const PAST: f64 = NOW - 1.0;
const LATER: f64 = NOW + 1_000.0;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// A group's ended message is no candidate; a still trying one only sets the clock.
#[test]
fn only_ended_one_to_one_sendings_are_candidates() {
    let m = model();
    let c = ask(&m, json!({ "q": "srRows", "part": "msgCandidates", "records": [], "now": NOW,
        "text": [{ "msg": "g", "group": true, "triesUntil": PAST, "target": "b" }, { "msg": "t", "group": false, "triesUntil": LATER, "target": "b" }, { "msg": "x", "group": false, "triesUntil": PAST, "target": "b" }],
        "files": [{ "msg": "x", "group": false, "triesUntil": PAST, "target": "b" }] })).unwrap();
    assert_eq!(c["msgs"], json!(["x"]), "once, and no group's");
    assert_eq!(c["nextChangeAt"], json!(LATER as i64));
}

/// The mark stands only while the sending is the chat's newest; each chat once.
#[test]
fn only_the_newest_marks_and_each_chat_once() {
    let m = model();
    let pick = |pairs: Value| ask(&m, json!({ "q": "srRows", "part": "msgPick", "pairs": pairs })).unwrap();
    assert_eq!(pick(json!([{ "msg": "a", "chat": "c", "at": 0, "len": 2 }])), json!([]), "something came after it");
    assert_eq!(pick(json!([{ "msg": "a", "chat": "c", "at": -1, "len": 0 }])), json!([]), "not in the history");
    assert_eq!(pick(json!([{ "msg": "a", "chat": "c", "at": 1, "len": 2 }, { "msg": "b", "chat": "c", "at": 1, "len": 2 }])), json!(["c"]));
    assert_eq!(pick(json!([{ "msg": "a", "chat": "c", "at": 0, "len": 2 }, { "msg": "b", "chat": "c", "at": 1, "len": 2 }])), json!(["c"]), "a later failed one marks by itself");
}

/// A message since — theirs, or mine after the order was queued — answers an invitation's mark.
#[test]
fn a_message_since_goes_first() {
    let m = model();
    let pick = |check: Value, last: Value| ask(&m, json!({ "q": "srRows", "part": "taskPick", "checks": [{ "check": check, "last": last }] })).unwrap();
    let order = json!({ "chat": "c", "left": false, "queuedAt": NOW, "sortKey": NOW - 5.0 });
    assert_eq!(pick(order.clone(), Value::Null), json!(["c"]), "an empty chat");
    assert_eq!(pick(order.clone(), json!({ "theirs": false, "at": NOW + 1.0 })), json!([]), "mine since");
    assert_eq!(pick(order.clone(), json!({ "theirs": true })), json!(["c"]), "theirs without a time falls back to the chat's sort key, before the order");
    assert_eq!(pick(json!({ "chat": "c", "left": false, "queuedAt": "NaN", "sortKey": NOW }), json!({ "theirs": true, "at": NOW + 9.0 })), json!(["c"]), "an unreadable queue time never hides");
    let left = json!({ "chat": "c", "left": true, "markedAt": NOW });
    assert_eq!(pick(left.clone(), json!({ "theirs": true, "at": 1 })), json!([]), "theirs at any time");
    assert_eq!(pick(left.clone(), json!({ "theirs": false, "at": NOW - 1.0 })), json!(["c"]));
    assert_eq!(pick(left, json!({ "theirs": false, "at": NOW + 1.0 })), json!([]));
}

/// A sending finds only the chat of one of its targets' persons.
#[test]
fn a_sending_marks_only_its_persons_chat() {
    let m = model();
    let q = |same: Value| ask(&m, json!({ "q": "srRows", "part": "msgChats", "undelivered": ["a"], "left": [["a", ["d2"]]], "chats": ["x", "d1"],
        "text": [{ "msg": "z", "group": false, "triesUntil": PAST, "target": "x" }], "files": [], "same": same })).unwrap();
    assert_eq!(q(json!([])), json!([]), "nobody is d2's person");
    assert_eq!(q(json!([["d1", "d2"]])), json!([["a", "d1"]]));
}

/// A delivered or unknown answer goes; the order is JavaScript's.
#[test]
fn only_answers_on_their_way_stay() {
    let m = model();
    let r = ask(&m, json!({ "q": "srRows", "part": "declined", "answers": [
        { "id": "b", "state": "not-delivered", "nextChangeAt": null }, { "id": "a", "state": "delivered", "nextChangeAt": null },
        { "id": "c", "state": null, "nextChangeAt": null }, { "id": "\u{e000}", "state": "in-delivery", "nextChangeAt": LATER }, { "id": "😀", "state": "in-delivery", "nextChangeAt": null } ] })).unwrap();
    assert_eq!(r["eventIds"], json!(["b", "😀", "\u{e000}"]), "UTF-16 order puts the surrogate pair first");
    assert_eq!(r["nextChangeAt"], json!(LATER as i64));
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(ask(&m, json!({ "q": "srRows", "part": "everything" })).is_err());
    assert!(ask(&m, json!({ "q": "srRows", "part": "msgPick", "pairs": [{ "msg": "a", "chat": "c", "at": 0 }] })).is_err());
    assert!(ask(&m, json!({ "q": "srRows", "part": "declined", "answers": [{ "id": "a", "state": "maybe", "nextChangeAt": null }] })).is_err());
    assert!(ask(&m, json!({ "q": "srRows", "part": "taskPick", "checks": [{ "check": { "chat": "c" }, "last": null }] })).is_err());
    assert!(ask(&m, json!({ "q": "srRows", "part": "msgCandidates", "text": [{ "msg": "a" }], "files": [], "records": [], "now": NOW })).is_err());
}
