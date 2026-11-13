//! Attacks on the contact memory's face (4454ah, card 0's part `delivery`):
//! a have-ask that floods or smuggles ids, an answer naming ids nobody asked,
//! a second ask over an open one, a cursor pushed back, a delta past the
//! batch, receipts that outlive their keep time, shapes the face does not
//! know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const R: &str = "me:peer";
const DAY: i64 = 86_400_000;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// A request carries at most 200 items of known kinds, ids of at most 128 units, each once.
#[test]
fn a_have_request_cannot_flood_or_smuggle() {
    let mut m = model();
    let flood: Vec<Value> = (0..1000).map(|i| json!({ "k": "msg", "id": format!("i{i}") })).collect();
    assert_eq!(act(&mut m, json!({ "op": "cParse", "raw": flood })).unwrap().as_array().unwrap().len(), 200);
    let odd = json!([{ "k": "msg", "id": "x".repeat(129) }, { "k": "door", "id": "a" }, { "k": "pkt", "id": "a" }, { "k": "msg", "id": "a" }]);
    assert_eq!(act(&mut m, json!({ "op": "cParse", "raw": odd })).unwrap(), json!([{ "k": "pkt", "id": "a" }]));
}

/// An answer clears only what was asked, each once, and only for the open ask's pid;
/// a second ask over an open one is the open one.
#[test]
fn an_answer_clears_only_what_was_asked() {
    let mut m = model();
    let first = act(&mut m, json!({ "op": "cBegin", "room": R, "items": [{ "k": "msg", "id": "m1" }, { "k": "pkt", "id": "ob1" }], "pid": "p1", "now": 0 })).unwrap();
    assert_eq!((first["pid"].clone(), first["fresh"].clone()), (json!("p1"), json!(true)));
    let second = act(&mut m, json!({ "op": "cBegin", "room": R, "items": [{ "k": "msg", "id": "other" }], "pid": "p2", "now": 1 })).unwrap();
    assert_eq!((second["pid"].clone(), second["fresh"].clone()), (json!("p1"), json!(false)));
    assert_eq!(act(&mut m, json!({ "op": "cApply", "room": R, "pid": "p2", "have": ["m1"] })).unwrap(), Value::Null, "a wrong pid applies nothing");
    let s = act(&mut m, json!({ "op": "cApply", "room": R, "pid": "p1", "have": ["m1", "m1", "other", "ob1", 7] })).unwrap();
    assert_eq!((s["messageIds"].clone(), s["packetIds"].clone()), (json!(["m1"]), json!(["ob1"])));
}

/// The cursor only goes forward; the delta never carries more than 50.
#[test]
fn the_cursor_never_goes_back_and_the_delta_is_bounded() {
    let mut m = model();
    act(&mut m, json!({ "op": "cSavePeer", "room": R, "seq": 100 })).unwrap();
    act(&mut m, json!({ "op": "cSavePeer", "room": R, "seq": 5 })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "cPeerSeq", "room": R })).unwrap(), json!(100));
    for i in 0..120 {
        act(&mut m, json!({ "op": "cRecord", "room": R, "kind": "msg", "key": format!("k{i}"), "now": 1_000 })).unwrap();
    }
    let d = act(&mut m, json!({ "op": "cDelta", "room": R, "since": 0, "now": 1_000 })).unwrap();
    assert_eq!((d["entries"].as_array().unwrap().len(), d["capped"].clone()), (50, json!(true)));
}

/// A receipt is remembered 30 days and not a moment longer; a room that is no pair room keeps none.
#[test]
fn receipts_do_not_outlive_their_keep_time() {
    let mut m = model();
    act(&mut m, json!({ "op": "cIssued", "room": R, "ids": ["a"], "now": 0 })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "cHasIssued", "room": R, "id": "a", "now": 30 * DAY - 1 })).unwrap(), json!(true));
    assert_eq!(act(&mut m, json!({ "op": "cHasIssued", "room": R, "id": "a", "now": 30 * DAY })).unwrap(), json!(false));
    act(&mut m, json!({ "op": "cIssued", "room": "lonely", "ids": ["b"], "now": 0 })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "cHasIssued", "room": "lonely", "id": "b", "now": 1 })).unwrap(), json!(false));
    let answer = act(&mut m, json!({ "op": "cAnswerHave", "room": R, "items": [{ "k": "msg", "id": "a" }], "now": 31 * DAY })).unwrap();
    assert_eq!(answer, json!([]), "an expired receipt answers nothing");
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let mut m = model();
    for a in [
        json!({ "op": "cRecord", "room": R, "kind": "msg", "now": 0 }),
        json!({ "op": "cSavePeer", "room": R, "seq": "high" }),
        json!({ "op": "cMark", "key": "k", "unacked": 0 }),
        json!({ "op": "cBegin", "room": R, "items": [], "now": 0 }),
        json!({ "op": "cDelta", "room": R, "since": "x", "now": 0 }),
        json!({ "op": "cIssued", "room": R, "ids": "a", "now": 0 }),
        json!({ "op": "cAsked", "room": R, "id": "a", "now": 0, "extra": 1 }),
    ] {
        assert!(act(&mut m, a.clone()).is_err(), "{a}");
    }
}
