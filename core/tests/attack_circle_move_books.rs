//! A circle group's move book and refused moves under attack (4012g):
//! forged, replayed, foreign and over-long input — a stored entry that points
//! nowhere or at itself redirects nothing, a second attempt keeps the first
//! target, the same refusal twice fires no second event, an id that names a
//! member of `Object.prototype` never becomes a redirect, and the sentence
//! never claims a name nobody compared. Through the JSON face over the store.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

const MOVES: &str = "aregoland_group_moves";
const REFUSED: &str = "aregoland_group_move_refused";

fn ask(r: &mut Rig, op: &str, args: Value) -> Value {
    let mut q = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect::<serde_json::Map<_, _>>();
    let write = ["beginGroupMove", "finishGroupMove", "finishGroupMoveAnnounce", "noteRefusedGroupMove", "clearRefusedGroupMove", "clearRefusedGroupMoveByAnnounced"].contains(&op);
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!("1000"));
    q.insert("answers".into(), json!({}));
    let v = if write { r.m.act(Card::House, json!({ "roles": q })) } else { r.m.query(Card::House, json!({ "roles": q })) }.unwrap();
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn seed(r: &mut Rig, key: &str, v: Value) {
    r.common(&json!({ "op": "raw", "key": key, "value": v.to_string() }));
}

#[test]
fn a_forged_entry_redirects_nothing() {
    let mut r = rig();
    seed(&mut r, MOVES, json!({ "group-a": { "to": "group-a" }, "group-b": { "to": "" }, "group-c": { "to": 7 }, "group-d": "group-gx", "": { "to": "group-gx" } }));
    for id in ["group-a", "group-b", "group-c", "group-d"] {
        assert_eq!(ask(&mut r, "groupMovedTo", json!({ "from": id })), json!(""), "{id}");
    }
    assert_eq!(ask(&mut r, "openGroupMoves", json!({})), json!([]));
    // A forged refusal pointing at the held group itself is no row.
    seed(&mut r, REFUSED, json!({ "group-a": { "announced": "group-a" }, "group-b": { "announced": 5 } }));
    assert_eq!(ask(&mut r, "allRefusedGroupMoves", json!({})), json!([]));
}

#[test]
fn a_replay_keeps_the_first_target_and_fires_once() {
    let mut r = rig();
    assert_eq!(ask(&mut r, "beginGroupMove", json!({ "from": "group-a", "to": "group-g1" })), json!("group-g1"));
    assert_eq!(ask(&mut r, "beginGroupMove", json!({ "from": "group-a", "to": "group-g2" })), json!("group-g1"), "a second attempt never splits the move");
    ask(&mut r, "finishGroupMove", json!({ "from": "group-a" }));
    let first = r.committed(MOVES).unwrap();
    ask(&mut r, "finishGroupMove", json!({ "from": "group-a" }));
    assert_eq!(r.committed(MOVES).unwrap(), first, "done is stamped once");
    assert_eq!(ask(&mut r, "noteRefusedGroupMove", json!({ "held": "group-a", "announced": "group-gx" }))["changed"], json!(true));
    assert_eq!(ask(&mut r, "noteRefusedGroupMove", json!({ "held": "group-a", "announced": "group-gx" }))["changed"], json!(false), "the same refusal again: no second event");
}

#[test]
fn a_prototype_name_never_becomes_a_redirect() {
    let mut r = rig();
    seed(&mut r, MOVES, json!({ "group-a": { "to": "group-g1" } }));
    for id in ["constructor", "toString", "__proto__", "hasOwnProperty"] {
        assert_eq!(ask(&mut r, "groupMovedTo", json!({ "from": id })), json!(""), "{id}");
        assert_eq!(ask(&mut r, "beginGroupMove", json!({ "from": id, "to": "group-g9" })), Value::Null, "{id}: no target is booked");
        assert_eq!(ask(&mut r, "refusedGroupMoveFor", json!({ "held": id })), json!(""), "{id}");
    }
    assert!(!r.committed(MOVES).unwrap().contains("group-g9"));
}

#[test]
fn over_long_input_and_the_unknown_equality() {
    let mut r = rig();
    let mut book = serde_json::Map::new();
    for i in 1..=10_000 {
        book.insert(format!("group-{i}"), json!({ "to": format!("group-g{i}"), "startedAt": i, "doneAt": i }));
    }
    let long = format!("group-{}", "x".repeat(64 * 1024));
    book.insert(long.clone(), json!({ "to": "group-glong" }));
    seed(&mut r, MOVES, Value::Object(book));
    assert_eq!(ask(&mut r, "groupMovedTo", json!({ "from": long })), json!("group-glong"));
    assert_eq!(ask(&mut r, "unannouncedGroupMoves", json!({})).as_array().map(Vec::len), Some(10_000));
    let name = "K".repeat(64 * 1024);
    for (args, want) in [
        (json!({ "ownName": name, "announcedGroup": { "name": name } }), "kreis.groupMoveUnverifiedTwiceSameName"),
        (json!({ "announcedGroup": { "name": "" } }), "kreis.groupMoveUnverifiedTwice"),
        (json!({ "ownName": "", "waitingInvitation": { "name": "" } }), "kreis.groupMoveUnverifiedHeld"),
        (json!({ "ownName": "Kreis", "waitingInvitation": {} }), "kreis.groupMoveUnverifiedHeld"),
    ] {
        assert_eq!(ask(&mut r, "refusedGroupMoveLine", json!({ "args": args })), json!(want));
    }
}
