//! Attacks on card 4's share consent (4458e). Nobody gets in without the
//! person's yes on a claim: an unproven sender's update to a known object, a
//! claimed own device, a claimed guardian (not anchored, not proven) are
//! parked or dropped, never applied; a no stays a no for the same sender
//! that sends it again and again (the note is refreshed, not lost); one
//! sender cannot flood the questions (10), nor many (100), nor replace
//! another sender's parked question; a group area counts only from a member
//! of the very group the payload names; an appointment always asks. A
//! withdrawal is filed only from the sharer's proven account. The wire
//! refuses what it does not know.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn gate(r: &mut Rig, input: Value, answers: Value) -> Value {
    let mut ans = answers;
    loop {
        let out = r.act("consent", json!({ "op": "gate", "input": input.to_string(), "answers": ans.to_string(), "now": 1 })).unwrap();
        if let Some(res) = out.get("result") {
            return res.clone();
        }
        let need = out["need"].as_str().unwrap().to_string();
        // Anything the caller did not answer is the cautious answer.
        ans[&need] = match need.as_str() {
            "members" => json!({ "gid": out["gid"], "list": [] }),
            "merge" => Value::Null,
            "name" => json!(""),
            _ => json!(false),
        };
    }
}

fn share(kind: &str, obj: &str, from: &str, peer: Value, payload: Value) -> Value {
    json!({ "kind": kind, "objectId": obj, "fromDeviceId": from, "peerId": peer, "title": "", "payload": payload })
}

#[test]
fn a_claim_never_lets_anything_in() {
    let mut r = rig();
    // A known object, but the sender is not proven: no shortcut.
    assert_eq!(gate(&mut r, share("poll", "p", "B1", json!("EVE"), json!({})), json!({ "proven": false, "known": true })), json!("held"));
    // A claimed own device / guardian: the web says no proof, nothing goes in.
    assert_eq!(gate(&mut r, share("poll", "q", "ME", json!("EVE"), json!({})), json!({ "proven": false })), json!("held"));
    let gs = json!([{ "id": "G", "anchored": false, "proven": true }, { "id": "H", "anchored": true, "proven": false }]).to_string();
    assert_eq!(r.ask("consent", json!({ "q": "guardian", "child": true, "guardians": gs })).unwrap(), json!(false));
    assert_eq!(r.ask("consent", json!({ "q": "guardian", "child": false, "guardians": json!([{ "id": "G", "anchored": true, "proven": true }]).to_string() })).unwrap(), json!(false), "no guardian for an adult");
    assert_eq!(r.ask("consent", json!({ "q": "device", "signer": "\"\"", "child": true, "guardians": "[]" })).unwrap(), json!(false));
    assert_eq!(r.ask("consent", json!({ "q": "claimed", "id": "\"\"", "rosters": json!([["", [""]]]).to_string() })).unwrap(), json!(false));
    // An id that is no text (a house's founder id as a number) is no guardian device, and does not throw.
    let g5 = json!([{ "id": "5", "anchored": true, "proven": false }]).to_string();
    assert_eq!(r.ask("consent", json!({ "q": "device", "signer": "5", "child": true, "guardians": g5 })).unwrap(), json!(false));
    assert_eq!(r.ask("consent", json!({ "q": "claimed", "id": "5", "rosters": json!([["5", ["5"]]]).to_string() })).unwrap(), json!(false));
}

#[test]
fn a_no_stays_a_no_and_nobody_floods() {
    let mut r = rig();
    r.act("consent", json!({ "op": "decline", "id": "poll:x" })).unwrap();
    // 600 other declines later the note is still hit — it was refreshed each time it was asked.
    for i in 0..600 {
        r.act("consent", json!({ "op": "decline", "id": format!("poll:o{i}") })).unwrap();
        if i % 100 == 0 {
            assert_eq!(gate(&mut r, share("poll", "x", "B1", json!("B1"), json!({})), json!({ "proven": true })), json!("dropped"), "at {i}");
        }
    }
    let notes: Value = serde_json::from_str(&r.seen("aregoland_declined_shares").unwrap()).unwrap();
    assert_eq!(notes.as_array().unwrap().len(), 500);
    // One sender: ten questions at most; all senders: a hundred.
    for i in 0..30 {
        gate(&mut r, share("poll", &format!("f{i}"), "FLOOD", json!("FLOOD"), json!({})), json!({ "proven": true }));
    }
    let held = |r: &Rig| serde_json::from_str::<Value>(r.ask("consent", json!({ "q": "list" })).unwrap().as_str().unwrap()).unwrap().as_array().unwrap().len();
    assert_eq!(held(&r), 10);
    for i in 0..200 {
        gate(&mut r, share("poll", &format!("m{i}"), &format!("S{i}"), json!(format!("S{i}")), json!({})), json!({ "proven": true }));
    }
    assert_eq!(held(&r), 100);
    // Another sender cannot take over a parked question.
    assert_eq!(gate(&mut r, share("poll", "f0", "EVE", json!("EVE"), json!({ "evil": 1 })), json!({ "proven": true })), json!("dropped"));
    let list = r.ask("consent", json!({ "q": "list" })).unwrap();
    assert!(!list.as_str().unwrap().contains("evil"));
}

#[test]
fn a_group_area_only_from_a_member_of_that_group_and_never_an_appointment() {
    let mut r = rig();
    let members = |gid: &str, list: Value| json!({ "gid": gid, "list": list });
    // The payload names G2; the sender is a member of G1 only — the web lists G2's members (not him).
    let out = gate(&mut r, share("poll", "p", "M", json!("M"), json!({ "poll": { "groupId": "G2" } })), json!({ "proven": true, "members": members("G2", json!([{ "deviceId": "X", "proven": false }])) }));
    assert_eq!(out, json!("held"));
    // A member's appointment asks.
    assert_eq!(gate(&mut r, share("calendar", "e", "M", json!("M"), json!({ "poll": { "groupId": "G1" } })), json!({ "proven": true })), json!("held"));
    // A member, but the sender is not proven on the line: no group exception.
    assert_eq!(gate(&mut r, share("bring_list", "b", "M", json!("EVE"), json!({ "list": { "groupId": "G1" } })), json!({ "proven": false, "members": members("G1", json!([{ "deviceId": "M", "proven": true }])) })), json!("held"));
    for kind in ["task", "task_list", "shopping_list", "calendar"] {
        assert_eq!(r.ask("consent", json!({ "q": "memberAnswer", "kind": kind, "member": true })).unwrap(), json!("ask"), "{kind}");
    }
}

#[test]
fn a_withdrawal_only_from_the_proven_sharer_and_the_wire_refuses() {
    let mut r = rig();
    gate(&mut r, share("task", "t", "B1", json!("B1"), json!({})), json!({ "proven": true }));
    let w = |r: &mut Rig, peer: Value, proven: bool| loop {
        let mut ans = json!({});
        let out = r.act("consent", json!({ "op": "withdraw", "kind": "task", "objectId": "t", "peer": peer, "answers": ans.to_string() })).unwrap();
        if out.get("need").is_none() {
            break out["done"].clone();
        }
        assert_eq!(out["from"], json!("B1"), "the proof is asked for the held sender");
        ans["proven"] = json!(proven);
        let out = r.act("consent", json!({ "op": "withdraw", "kind": "task", "objectId": "t", "peer": peer, "answers": ans.to_string() })).unwrap();
        break out["done"].clone();
    };
    assert_eq!(w(&mut r, Value::Null, true), json!(false), "no line, no withdrawal");
    assert_eq!(w(&mut r, json!("EVE"), false), json!(false));
    assert_eq!(w(&mut r, json!("B2"), true), json!(true));
    assert!(r.act("consent", json!({ "op": "gate", "input": "{}", "answers": "{}" })).is_err());
    assert!(r.ask("consent", json!({ "q": "everything" })).is_err());
    assert!(r.ask("consent", json!({ "q": "fromPerson", "person": "B1", "bound": [true, false] })).is_err(), "one answer per held share");
    assert!(r.ask("consent", json!({ "q": "guardian", "child": true, "guardians": "[{\"id\":\"G\"}]" })).is_err());
    // A broken stored list throws as the web did, never answers half.
    r.raw("aregoland_pending_shares", &json!("[null]"));
    assert!(r.act("consent", json!({ "op": "remove", "id": "x" })).is_err());
}
