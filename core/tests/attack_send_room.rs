//! Attacks on the send room's face (4454al, card 0's part `delivery`): an
//! Ausweis of another kind, a revoked or forgotten one, the door-free one
//! used twice, a revoke by a stranger issuer, a token that was never issued,
//! shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn issue(m: &mut AppModel, origin: &str, kind: &str) -> Value {
    act(m, json!({ "op": "roomIssue", "origin": origin, "room": "me:p", "kind": kind })).unwrap()
}

fn admit(m: &mut AppModel, token: Value, kinds: Value) -> Value {
    act(m, json!({ "op": "roomAdmit", "token": token, "kinds": kinds })).unwrap()
}

/// An Ausweis opens only the ways of its kind, and every refusal is counted.
#[test]
fn an_ausweis_opens_only_its_kind() {
    let mut m = model();
    let t = issue(&mut m, "door", "task");
    assert_eq!(admit(&mut m, t.clone(), json!(["message", "file"]))["why"], json!("kind"));
    assert_eq!(admit(&mut m, t.clone(), json!(["task"]))["room"], json!("me:p"));
    assert_eq!(act(&mut m, json!({ "op": "roomRejections" })).unwrap(), json!(1));
}

/// Only its own issuer revokes; revoked or forgotten, it opens nothing again.
#[test]
fn revoked_or_forgotten_opens_nothing() {
    let mut m = model();
    let t = issue(&mut m, "door", "message");
    act(&mut m, json!({ "op": "roomRevoke", "origin": "resend", "token": t })).unwrap();
    assert_eq!(admit(&mut m, t.clone(), json!(["message"]))["room"], json!("me:p"), "a stranger issuer revokes nothing");
    act(&mut m, json!({ "op": "roomRevoke", "origin": "door", "token": t })).unwrap();
    assert_eq!(admit(&mut m, t.clone(), json!(["message"]))["why"], json!("revoked"));
    let f = issue(&mut m, "resend", "message");
    act(&mut m, json!({ "op": "roomForget", "token": f })).unwrap();
    assert_eq!(admit(&mut m, f, json!(["message"]))["why"], json!("none"));
    assert_eq!(admit(&mut m, json!(9_999), json!(["message"]))["why"], json!("none"), "never issued");
    assert_eq!(admit(&mut m, Value::Null, json!(["message"]))["why"], json!("none"), "no Ausweis object");
}

/// The door-free Ausweis opens once; a door one stays valid until revoked.
#[test]
fn the_door_free_one_opens_once() {
    let mut m = model();
    let b = issue(&mut m, "before-door", "device-roster");
    assert_eq!(admit(&mut m, b.clone(), json!(["device-roster"]))["room"], json!("me:p"));
    assert_eq!(admit(&mut m, b, json!(["device-roster"]))["why"], json!("revoked"));
    let d = issue(&mut m, "door", "message");
    for _ in 0..3 {
        assert_eq!(admit(&mut m, d.clone(), json!(["message"]))["room"], json!("me:p"));
    }
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let mut m = model();
    for a in [
        json!({ "op": "roomIssue", "origin": "teleport", "room": "r", "kind": "message" }),
        json!({ "op": "roomIssue", "origin": "door", "room": "r", "kind": "nope" }),
        json!({ "op": "roomAdmit", "token": 1, "kinds": ["nope"] }),
        json!({ "op": "roomAdmit", "token": "1", "kinds": ["message"] }),
        json!({ "op": "roomRevoke", "origin": "door" }),
        json!({ "op": "roomUsed", "token": 1, "extra": true }),
    ] {
        assert!(act(&mut m, a.clone()).is_err(), "{a}");
    }
}
