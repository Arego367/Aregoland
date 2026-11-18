//! Attacks on notices and echo (4458h). A withdrawn object's echo never
//! outlives its withdrawal: unknown past the grace or delivered, it is gone;
//! a snapshot of one object never replaces another's. A forced AL-ID notice
//! that was read never jumps up again for the same change, a stored notice
//! without a word and a time is no notice, a house's notice never overwrites
//! another house's. A contact-added notice is told once per person and
//! session, never for an own peer or a known contact. The wire refuses what
//! it does not know.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

fn text(v: Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

#[test]
fn an_echo_never_outlives_its_withdrawal() {
    let mut r = rig();
    let echo = |id: &str, object: &str, at: i64| json!({ "id": id, "title": "T", "at": at, "object": object }).to_string();
    for (id, object) in [("a", "event"), ("a", "task"), ("b", "task-list")] {
        r.m.act(Card::App, json!({ "echo": { "op": "note", "echo": echo(id, object, 0) } })).unwrap();
    }
    let all = text(r.m.query(Card::App, json!({ "echo": { "q": "load" } })).unwrap());
    assert_eq!(all.as_array().unwrap().len(), 3, "same id, other kind: both kept");
    // Delivered, unknown past the grace, not delivered: only the last is shown and kept.
    let states = json!([{ "state": "delivered", "endedTargets": [], "nextChangeAt": null }, { "state": null, "endedTargets": [], "nextChangeAt": null }, { "state": "not-delivered", "endedTargets": ["X"], "nextChangeAt": 5 }]);
    let out = r.m.act(Card::App, json!({ "echo": { "op": "shown", "states": states.to_string(), "now": 60_000 } })).unwrap();
    let shown = text(out["shown"].clone());
    assert_eq!(shown["echoes"].as_array().unwrap().len(), 1);
    assert_eq!(shown["nextChangeAt"], json!(5));
    assert_eq!(text(r.m.query(Card::App, json!({ "echo": { "q": "load" } })).unwrap()).as_array().unwrap().len(), 1);
    assert!(r.m.act(Card::App, json!({ "echo": { "op": "shown", "states": "[]", "now": 0 } })).is_err(), "one state per snapshot");
    assert!(r.m.query(Card::App, json!({ "echo": { "q": "everything" } })).is_err());
}

#[test]
fn a_read_notice_never_jumps_up_again() {
    let mut r = rig();
    let note = |r: &mut Rig, raw: Value| r.m.act(Card::Account, json!({ "alIdForced": { "op": "note", "raw": raw.to_string(), "alId": "null" } })).unwrap()["event"].clone();
    assert_eq!(note(&mut r, json!({ "word": "W", "at": "t1" })), json!(true));
    r.m.act(Card::Account, json!({ "alIdForced": { "op": "dismiss" } })).unwrap();
    for _ in 0..5 {
        assert_eq!(note(&mut r, json!({ "word": "W", "at": "t1", "kind": "reserved" })), json!(false), "the same change, read: silent");
    }
    assert_eq!(text(r.m.query(Card::Account, json!({ "alIdForced": { "q": "pending" } })).unwrap()), Value::Null);
    assert_eq!(note(&mut r, json!({ "word": "W", "at": "t2" })), json!(true), "a new time is a new notice");
    for bad in [json!({ "at": "t" }), json!({ "word": "W" }), json!([1]), json!("W"), Value::Null] {
        assert_eq!(note(&mut r, bad.clone()), json!(false), "{bad}");
    }
    // Two houses never overwrite each other; forgetting one leaves the other.
    let space = |r: &mut Rig, id: &str| r.m.act(Card::Account, json!({ "alIdForced": { "op": "spaceNote", "spaceId": id, "spaceName": "null", "raw": json!({ "word": "W", "at": "t" }).to_string(), "alId": "null" } })).unwrap();
    space(&mut r, "S1");
    space(&mut r, "S2");
    r.m.act(Card::Account, json!({ "alIdForced": { "op": "spaceForget", "spaceId": "S1" } })).unwrap();
    assert_eq!(text(r.m.query(Card::Account, json!({ "alIdForced": { "q": "spacePending" } })).unwrap())["spaceId"], json!("S2"));
    assert!(r.m.query(Card::Account, json!({ "alIdForced": { "q": "pending", "x": 1 } })).is_err());
}

#[test]
fn a_contact_is_announced_once_and_never_an_own_peer() {
    let mut r = rig();
    let own = |r: &Rig, id: &str, identity: bool, roster: Value| r.ask("added", json!({ "q": "ownPeer", "deviceId": id, "identity": identity, "identityDevice": false, "roster": roster })).unwrap();
    assert_eq!(own(&r, "", false, json!([])), json!(true), "no id is no stranger");
    assert_eq!(own(&r, "P", true, json!([])), json!(true));
    assert_eq!(own(&r, "R", false, json!(["R"])), json!(true));
    assert_eq!(own(&r, "X", false, json!([null, "Y"])), json!(false));
    assert_eq!(r.act("added", json!({ "op": "claim", "deviceId": "X", "furtherId": null, "own": true, "known": false })).unwrap(), json!(false));
    assert_eq!(r.act("added", json!({ "op": "claim", "deviceId": "X", "furtherId": null, "own": false, "known": true })).unwrap(), json!(false));
    let ann = |r: &mut Rig, f: Value| r.act("added", json!({ "op": "announce", "deviceId": "X", "furtherId": f })).unwrap();
    let firsts: Vec<Value> = (0..20).map(|_| ann(&mut r, Value::Null)).collect();
    assert_eq!(firsts.iter().filter(|v| **v == json!(true)).count(), 1, "twenty overlapping copies, one notice");
    assert_eq!(ann(&mut r, json!("ID2")), json!(true), "another identity is another person to tell");
    assert!(r.act("added", json!({ "op": "claim", "deviceId": "X" })).is_err());
}
