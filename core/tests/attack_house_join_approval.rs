//! Card 6's house join approval under attack (4012b): forged, replayed,
//! foreign and over-long input against the founder's own-house rule, the
//! no-tap approval of an own child, the straight way to the own guardian, the
//! roster write after an approval and the guardian's payload — through the
//! JSON face. A join request comes from the server and the line; the house
//! store is this device's own.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const SPACES: &str = "aregoland_spaces";
const ME: &str = "me0000000001";
const OTHER: &str = "oth000000001";
const T0: i64 = 1_792_584_000_000;

/// One `roles` op with the web's answers from `rule`; the questions asked come back too.
fn op(r: &mut Rig, name: &str, args: Value, write: bool, rule: &dyn Fn(&str, &Value) -> Value) -> (Result<Value, CoreError>, Vec<(String, Value)>) {
    let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    let mut answers = Map::new();
    let mut asked = Vec::new();
    for _ in 0..20 {
        let mut q = base.clone();
        q.insert("clock".into(), json!(r.now.load(Ordering::SeqCst).to_string()));
        q.insert(if write { "op" } else { "q" }.into(), json!(name));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = match if write { r.m.act(Card::House, json!({ "roles": q })) } else { r.m.query(Card::House, json!({ "roles": q })) } {
            Ok(v) => v,
            Err(e) => return (Err(e), asked),
        };
        let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
            return (Ok(done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)), asked);
        };
        for n in need.as_array().unwrap() {
            let f = n["fn"].as_str().unwrap().to_string();
            let arg: Value = n["args"].get(0).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
            asked.push((f.clone(), arg.clone()));
            answers.insert(n["key"].as_str().unwrap().to_string(), rule(&f, &arg));
        }
    }
    panic!("{name}: still asking");
}

fn store(r: &Rig, v: &Value) {
    r.store.raw_put(&LocalKey::known(SPACES).unwrap(), Some(&v.to_string()));
}

fn stored(r: &Rig) -> Value {
    let t = r.store.get(&LocalKey::known(SPACES).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap();
    serde_json::from_str(&t).unwrap()
}

/// No sibling, the given ids my children, nobody my guardian.
fn web(children: &'static [&'static str]) -> impl Fn(&str, &Value) -> Value {
    move |f, a| match f {
        "siblings" => json!([]),
        "myChild" => json!(a.as_str().is_some_and(|x| children.contains(&x))),
        "myGuardian" => json!(false),
        other => panic!("unexpected question {other}"),
    }
}

fn house(id: &str, founder: &str, members: Value) -> Value {
    json!({ "id": id, "name": "Haus", "founderId": founder, "members": members })
}

#[test]
fn a_house_that_only_names_me_is_not_mine() {
    let mut r = rig();
    // A foreign house that lists this device as a plain member, and one whose
    // founder entry claims this device without the founder being it.
    store(&r, &json!([
        house("h-foreign", OTHER, json!([{ "deviceId": OTHER, "role": "founder" }, { "deviceId": ME, "role": "admin" }])),
        house("h-claim", OTHER, json!([{ "deviceId": ME, "role": "founder" }])),
    ]));
    for id in ["h-foreign", "h-claim", "h-none"] {
        let (got, _) = op(&mut r, "isOwnHouseAsFounder", json!({ "spaceId": id, "myId": ME }), false, &web(&[]));
        assert_eq!(got.unwrap(), json!(false), "{id}: not my house as founder");
    }
    // The sibling list is asked once, however many entries share the id.
    store(&r, &json!([house("h", OTHER, json!([])), house("h", OTHER, json!([])), house("h", OTHER, json!([]))]));
    let (_, asked) = op(&mut r, "isOwnHouseAsFounder", json!({ "spaceId": "h", "myId": ME }), false, &web(&[]));
    assert_eq!(asked.iter().filter(|(f, _)| f == "siblings").count(), 1);
}

#[test]
fn a_forged_request_never_goes_in_without_a_tap() {
    let mut r = rig();
    store(&r, &json!([house("h1", ME, json!([{ "deviceId": ME, "role": "founder" }]))]));
    let row = |extra: Value| {
        let mut o = json!({ "user_id": "kid", "space_id": "h1", "status": "pending", "guardian_path": true });
        o.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        o
    };
    let yes = |row: Value| op(&mut rig_with(&r), "mayAutoApproveOwnChild", json!({ "row": row, "myId": ME }), false, &web(&["kid"])).0.unwrap();
    assert_eq!(yes(row(json!({}))), json!(true), "the real case goes in");
    for (what, forged) in [
        ("guardian_path as text", json!({ "guardian_path": "true" })),
        ("guardian_path as 1", json!({ "guardian_path": 1 })),
        ("not pending", json!({ "status": "approved" })),
        ("a stranger's child", json!({ "user_id": "stranger" })),
        ("another house", json!({ "space_id": "h-foreign" })),
        ("a house id as list", json!({ "space_id": ["h1"] })),
    ] {
        assert_eq!(yes(row(forged)), json!(false), "{what}");
    }
    // A request that is not the guardian's path asks nobody whether it is my child.
    let (_, asked) = op(&mut r, "mayAutoApproveOwnChild", json!({ "row": row(json!({ "guardian_path": false })), "myId": ME }), false, &web(&["kid"]));
    assert!(asked.is_empty());
}

/// A rig on the same house store (the closures above borrow the first).
fn rig_with(r: &Rig) -> Rig {
    let n = rig();
    if let Some(b) = r.store.get(&LocalKey::known(SPACES).unwrap()).unwrap() {
        n.store.raw_put(&LocalKey::known(SPACES).unwrap(), Some(&String::from_utf8(b).unwrap()));
    }
    n
}

#[test]
fn the_straight_way_asks_only_for_the_guardian_gate_with_a_code() {
    let mut r = rig();
    for (gate, founder, code) in [("free", OTHER, "C"), ("blocked", OTHER, "C"), ("guardian", OTHER, ""), ("guardian", "", "C"), ("GUARDIAN", OTHER, "C")] {
        let (got, asked) = op(&mut r, "joinGoesStraightToGuardian", json!({ "gate": gate, "founderId": founder, "inviteCode": code }), false, &web(&[]));
        assert_eq!((got.unwrap(), asked.len()), (json!(false), 0), "{gate}/{founder}/{code}");
    }
    let mine = |f: &str, a: &Value| {
        assert_eq!(f, "myGuardian");
        json!(a == OTHER)
    };
    let (got, asked) = op(&mut r, "joinGoesStraightToGuardian", json!({ "gate": "guardian", "founderId": OTHER, "inviteCode": "C" }), false, &mine);
    assert_eq!(got.unwrap(), json!(true));
    assert_eq!(asked, vec![("myGuardian".to_string(), json!(OTHER))], "asked of the founder named, no other");
}

#[test]
fn a_replayed_approval_adds_the_requester_once() {
    let mut r = rig();
    store(&r, &json!([house("h1", ME, json!([{ "deviceId": ME, "role": "founder" }]))]));
    for i in 0..50 {
        r.now.store(T0 + i, Ordering::SeqCst);
        op(&mut r, "applyApprovedJoin", json!({ "row": { "space_id": "h1", "user_id": "u1", "user_name": "Uli" }, "bundle": { "b": 1 }, "bundleOk": true, "myId": ME }), true, &web(&[]));
    }
    let members = stored(&r)[0]["members"].as_array().unwrap().clone();
    assert_eq!(members.iter().filter(|m| m["deviceId"] == "u1").count(), 1, "one entry, however often the approval comes");
}

#[test]
fn a_request_cannot_choose_what_its_entry_holds() {
    let mut r = rig();
    r.now.store(T0, Ordering::SeqCst);
    store(&r, &json!([house("h1", ME, json!([{ "deviceId": ME, "role": "founder" }]))]));
    let row = json!({
        "space_id": "h1", "user_id": "u1", "user_name": "AL-12-34", "invite_role": "founder", "role": "founder",
        "devices": [{ "deviceId": ME }], "memberDevices": { "devices": [] }, "signalBundle": "forged", "roles": ["founder"],
    });
    let (got, _) = op(&mut r, "applyApprovedJoin", json!({ "row": row, "bundle": { "b": 1 }, "bundleOk": false, "myId": ME }), true, &web(&[]));
    assert_eq!(got.unwrap()["kind"], "added");
    let entry = stored(&r)[0]["members"][1].clone();
    let keys: Vec<&String> = entry.as_object().unwrap().keys().collect();
    // (serde sorts the names; their order is the vectors' business)
    assert_eq!(keys, vec!["deviceId", "displayName", "joinedAt", "role", "updatedAt"], "only what the founder's side writes");
    assert_eq!(entry["role"], "guest", "an invite cannot make a founder");
    // An unchecked bundle is never stored; a non-text name becomes no name.
    let (got, _) = op(&mut r, "applyApprovedJoin", json!({ "row": { "space_id": "h1", "user_id": "u2", "user_name": { "x": 1 }, "al_id": ["AL"] }, "bundle": { "b": 1 }, "bundleOk": 0, "myId": ME }), true, &web(&[]));
    let entry = got.unwrap()["space"]["members"][2].clone();
    assert_eq!((entry["displayName"].clone(), entry.get("signalBundle").is_none(), entry.get("alId").is_none()), (json!(""), true, true));
}

#[test]
fn an_over_long_roster_and_id_are_taken_once_and_nothing_else_moves() {
    let mut r = rig();
    r.now.store(T0, Ordering::SeqCst);
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("d{i}"), "role": "guest" })).collect();
    let tombs: Vec<Value> = (0..200).map(|i| json!({ "deviceId": format!("t{i}"), "removedAt": "2026-10-01T00:00:00.000Z" })).collect();
    let mut h = house("h1", ME, Value::Array(many));
    h["removedMembers"] = Value::Array(tombs);
    store(&r, &json!([h, house("h2", OTHER, json!([]))]));
    let long = "u".repeat(64 * 1024);
    let (got, _) = op(&mut r, "applyApprovedJoin", json!({ "row": { "space_id": "h1", "user_id": long, "user_name": "L" }, "bundle": null, "bundleOk": false, "myId": ME }), true, &web(&[]));
    assert_eq!(got.unwrap()["approverRole"], "founder", "the approver not in the roster answers as founder");
    let after = stored(&r);
    assert_eq!(after[0]["members"].as_array().unwrap().len(), 10_001);
    assert_eq!(after[0]["removedMembers"].as_array().unwrap().len(), 200, "foreign tombstones stay");
    assert_eq!(after[1], house("h2", OTHER, json!([])), "the other house is untouched");
}

#[test]
fn the_payload_carries_only_its_own_members() {
    let mut r = rig();
    let args = json!({
        "parentId": "g", "childId": "k", "spaceId": "h", "gruenderId": ME, "sealed": "s", "spaceNameEncrypted": "e",
        "parentPublicKeyJwk": { "kty": "EC" }, "signature": "sig", "timestamp": "t",
        "space_name": "Klartext", "type": "forged", "childBundle": { "b": 1 },
    });
    let (got, _) = op(&mut r, "spaceJoinApprovalPayload", json!({ "args": args }), false, &web(&[]));
    let got = got.unwrap();
    let keys: Vec<&String> = got["payload"].as_object().unwrap().keys().collect();
    assert_eq!(keys, vec!["child_bundle", "child_id", "gruender_id", "parent_id", "parent_public_key_jwk", "sealed", "signature", "space_id", "space_name_encrypted", "timestamp"]);
    assert_eq!(got["delivery"]["type"], "child_space_join_approved", "the type cannot be handed in");
    assert!(!got.to_string().contains("Klartext"), "a plain house name never travels");
    // Without the child's key the name is never sealed — and so never sent.
    let (plan, _) = op(&mut r, "spaceJoinApprovalPlan", json!({ "sealed": null, "childPublicKeyJwk": null, "spaceName": "Haus" }), false, &web(&[]));
    assert_eq!(plan.unwrap(), json!({ "sealed": "", "sealName": false }));
}
