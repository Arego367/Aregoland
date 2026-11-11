//! Attacks on the resend door and the ask before a resend (4454w, card 0's
//! part `delivery`): a resend that skips its spacing by changing its way or
//! its receipt, a row that never acknowledges recorded as one that does, an
//! endless count that breaks the answer, an ask smuggling in a kind that
//! never asks or an id twice, an ask past its cap, and members, ways and
//! kinds the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn text(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn open(m: &mut AppModel, kind: &str, receipt: Value, unacked: Value, via: &str, now: i64) -> Value {
    text(m.act(Card::App, json!({ "delivery": { "op": "resendOpen", "kind": kind, "room": "me:peer", "receipt": receipt, "unacked": unacked, "via": via, "now": now } })).unwrap())
}

fn note(m: &mut AppModel, kind: &str, receipt: &str, unacked: Value, now: i64) {
    m.act(Card::App, json!({ "delivery": { "op": "noteSend", "kind": kind, "room": "me:peer", "receipt": receipt, "startedAt": now, "unacked": unacked, "now": now } })).unwrap();
}

fn items(m: &AppModel, candidates: Value) -> Vec<(String, String)> {
    let v = text(m.query(Card::App, json!({ "delivery": { "q": "askItems", "candidates": candidates } })).unwrap());
    v.as_array().unwrap().iter().map(|x| (x["k"].as_str().unwrap().to_string(), x["id"].as_str().unwrap().to_string())).collect()
}

/// A recorded entry is held on its queue way until its spacing ran out —
/// and only the same entry is held: another receipt, another room or the
/// delta way are not, and nothing is held without a count.
#[test]
fn the_spacing_holds_its_entry_and_only_it() {
    let mut m = model();
    note(&mut m, "message", "m1", json!(0), 1_000);
    assert_eq!(open(&mut m, "message", json!("m1"), json!(0), "queue", 2_000)["notDue"], json!(true));
    assert_eq!(open(&mut m, "message", json!("m1"), json!(1), "queue", 2_000)["notDue"], json!(true), "a higher count does not skip the spacing");
    assert_eq!(open(&mut m, "message", json!("m2"), json!(0), "queue", 2_000)["notDue"], json!(false));
    assert_eq!(open(&mut m, "message", json!("m1"), Value::Null, "queue", 2_000)["notDue"], json!(false), "no count, no gate (as the web)");
    assert_eq!(open(&mut m, "message", json!("m1"), json!(0), "delta", 2_000)["notDue"], json!(false), "the delta way is never held");
    assert_eq!(open(&mut m, "message", json!("m1"), json!(0), "queue", 1_000 + 15_000)["notDue"], json!(false), "past its spacing it goes");
}

/// A row that never acknowledges is neither spaced nor recorded, whatever
/// the caller claims; an empty receipt expects nothing.
#[test]
fn the_row_decides_not_the_caller() {
    let mut m = model();
    let p = open(&mut m, "call", json!("c1"), json!(0), "queue", 5);
    assert_eq!((p["spaced"].clone(), p["expectation"].clone()), (json!(false), json!("sort-no")));
    let p = open(&mut m, "message", json!(""), json!(0), "queue", 5);
    assert_eq!((p["spaced"].clone(), p["expectation"].clone()), (json!(true), json!("none")));
    let p = open(&mut m, "message", json!("m"), json!(2), "queue", 5);
    assert_eq!((p["attempt"].clone(), p["noteUnacked"].clone(), p["expectation"].clone()), (json!(4), json!(2), json!("yes")));
    let p = open(&mut m, "message", json!("m"), json!(2), "delta", 5);
    assert_eq!((p["attempt"].clone(), p["noteUnacked"].clone()), (Value::Null, json!(0)), "the delta way counts nothing");
}

/// An endless or broken count keeps the answer JSON and its names intact.
#[test]
fn an_endless_count_keeps_the_answer_whole() {
    let mut m = model();
    for (n, attempt) in [(json!("Infinity"), json!("Infinity")), (json!("NaN"), json!("NaN")), (json!(1e300), json!(1e300))] {
        let p = open(&mut m, "task", json!("ob"), n.clone(), "queue", 9);
        assert_eq!(p["attempt"], attempt, "{n}");
        assert_eq!(p["noteUnacked"], n, "{n}");
    }
}

/// The ask takes only kinds whose row asks, each id once, nothing asked
/// recently, an unknown kind never (the web threw on one), and stops at 200.
#[test]
fn the_ask_takes_only_what_its_rows_allow() {
    let m = model();
    let got = items(&m, json!([
        { "kind": "space-leave", "id": "s" }, { "kind": "call", "id": "c" }, { "kind": "no-such-kind", "id": "x" },
        { "kind": "message", "id": "m" }, { "kind": "task", "id": "m" }, { "kind": "file", "id": "f", "recent": true },
        { "kind": "file", "id": 7 }, { "kind": null, "id": "n" }, { "kind": "task", "id": "ob" },
    ]));
    assert_eq!(got, vec![("msg".into(), "m".into()), ("pkt".into(), "ob".into())]);
    let many: Vec<Value> = (0..500).map(|i| json!({ "kind": "message", "id": format!("m{i}") })).collect();
    assert_eq!(items(&m, json!(many)).len(), 200);
}

/// Members, ways and kinds the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let mut m = model();
    for a in [
        json!({ "op": "resendOpen", "kind": "message", "room": "r", "receipt": "m", "unacked": 0, "via": "sideways", "now": 1 }),
        json!({ "op": "resendOpen", "kind": "nope", "room": "r", "receipt": "m", "unacked": 0, "via": "queue", "now": 1 }),
        json!({ "op": "resendOpen", "kind": "message", "room": "r", "receipt": "m", "unacked": 0, "via": "queue", "now": 1, "spaced": false }),
        json!({ "op": "resendOpen", "kind": "message", "room": "r", "receipt": 5, "unacked": 0, "via": "queue", "now": 1 }),
    ] {
        assert!(m.act(Card::App, json!({ "delivery": a })).is_err(), "{a}");
    }
    assert!(m.query(Card::App, json!({ "delivery": { "q": "askItems", "candidates": [{ "kind": "message", "id": "m", "k": "pkt" }] } })).is_err());
    assert!(m.query(Card::App, json!({ "delivery": { "q": "askItems" } })).is_err());
}
