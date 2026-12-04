//! Attacks on the rest of card 5's received invitations (4460cj). A
//! cancellation arrives from a peer, the stored invitations from an own
//! device's sync that once took them in:
//!
//! 1. A cancellation never comes through on a line that is not the
//!    organizer's account: the proof is asked, a "no" refuses, and nothing
//!    is written.
//! 2. A viewer's answer never goes to the organizer (4115r).
//! 3. „Löschen" on many takes only withdrawn invitations; an id of one that
//!    still stands keeps it.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::Card;
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const KEY: &str = "aregoland_calendar_invitations";
const PEER: &str = "f00df00df00df00df00df00d";
const OTHER: &str = "abcabcabcabcabcabcabcabc";

fn inv(id: &str, more: Value) -> Value {
    let mut o = json!({ "eventId": id, "title": "T", "date": "2026-10-05", "startTime": "09:30", "duration": "1h", "organizerDeviceId": PEER, "organizerName": "Ola", "myStatus": "pending" });
    for (k, v) in more.as_object().unwrap() {
        o[k] = v.clone();
    }
    o
}

fn rig_with(list: Value) -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    r.store.raw_put(&LocalKey::known(KEY).unwrap(), Some(&list.to_string()));
    r
}

fn ask(r: &mut Rig, act: bool, q: &str, args: Value) -> Value {
    let c = json!({ "invitations": { "q": q, "args": args.to_string() } });
    let t = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) };
    let Ok(Value::String(t)) = t else { panic!("{q}: {t:?}") };
    serde_json::from_str::<Value>(&t).unwrap()["v"].clone()
}

fn stored(r: &Rig) -> Option<String> {
    r.store.inner.get(&LocalKey::known(KEY).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

#[test]
fn a_cancel_needs_the_organizers_line() {
    let mut r = rig_with(json!([inv("a", json!({ "organizerDeviceId": OTHER }))]));
    let before = stored(&r);
    let args = json!({ "eventId": "a", "origin": "deleted", "deletedAt": "2026-10-20T10:00:00.000Z", "parsed": 1792490400000u64 });
    let first = ask(&mut r, false, "cancelWay", args.clone());
    assert_eq!(first, json!({ "need": [{ "k": "proven", "t": OTHER }] }), "the organizer's proof is asked");
    let mut refused = args.clone();
    refused["ans"] = json!([false]);
    assert_eq!(ask(&mut r, false, "cancelWay", refused), json!({ "do": "refuse" }));
    let mut none = args;
    none["ans"] = json!([]);
    assert_eq!(ask(&mut r, false, "cancelWay", none), json!({ "do": "refuse" }), "a missing answer is no proof");
    assert_eq!(stored(&r), before, "nothing written");
}

#[test]
fn a_viewer_never_answers_the_organizer() {
    let mut r = rig_with(json!([inv("v", json!({ "viewer": true })), inv("i", json!({}))]));
    assert_eq!(ask(&mut r, false, "answerWay", json!({ "eventId": "v" })), json!({ "send": false }));
    assert_eq!(ask(&mut r, false, "answerWay", json!({ "eventId": "i" })), json!({ "send": true, "organizer": PEER }));
    assert_eq!(ask(&mut r, false, "answerWay", json!({ "eventId": "x" })), Value::Null);
}

#[test]
fn only_withdrawn_ones_are_deleted() {
    let mut r = rig_with(json!([inv("a", json!({})), inv("b", json!({ "revoked": { "origin": "deleted", "at": 1 } })), inv("c", json!({ "revoked": false }))]));
    assert_eq!(ask(&mut r, true, "dropRevoked", json!({ "eventIds": ["a", "c"] })), json!([]));
    let kept = stored(&r).unwrap();
    assert!(kept.contains("\"a\"") && kept.contains("\"c\""), "{kept}");
    assert_eq!(ask(&mut r, true, "dropRevoked", json!({ "eventIds": ["a", "b", "c"] })), json!(["b"]));
    let left = stored(&r).unwrap();
    assert!(left.contains("\"a\"") && !left.contains("\"b\"") && left.contains("\"c\""), "{left}");
}
