//! Attacks on the received tasks and lists (3897r): what another member's
//! device, a stranger with an id or a forged packet can send into the store.
//!
//! * On an established approval task an invite that is not from the creator's
//!   account brings no done, no report, no new creator and does not strip the
//!   duty; it adds nobody and speaks for no other member.
//! * A withdrawal counts only from the stored creator's account on the line: a
//!   proof answer that is no `true` withdraws nothing.
//! * A list invite that is not from the stored owner's account changes neither
//!   the title nor the members of an established list, and an item naming
//!   another list stays out.
//! * A task deleted here does not come back with a late invite, nor with a
//!   newer one that still carries my old entry.
//! * Broken per-occurrence marks never reach the store.
//! * A leave older than the entry, or from someone not in the task, writes nothing.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const OWN: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const CREATOR: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const MEMBER: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const STRANGER: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";

fn call(r: &mut Rig, q: &str, args: Value) -> Result<Value, CoreError> {
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = r.m.act(Card::Day, c)?;
    Ok(serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone())
}

fn stored(r: &Rig, key: &str) -> Option<String> {
    r.store.inner.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn tasks(r: &Rig) -> Value {
    serde_json::from_str(&stored(r, "aregoland_tasks").unwrap()).unwrap()
}

fn seed(r: &Rig, key: &str, v: Value) {
    r.store.raw_put(&LocalKey::known(key).unwrap(), Some(&v.to_string()));
}

/// Every stamp these tests use, as `Date.parse` answers it; the proofs given.
fn clock(provens: &[(&str, Value)]) -> Value {
    let q: serde_json::Map<String, Value> = provens.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    json!({ "walls": {}, "days": {}, "parses": { "old": 1.0, "new": 2.0, "later": 3.0, "undefined": null }, "provens": q })
}

fn member(id: &str, status: &str, at: &str) -> Value {
    json!({ "deviceId": id, "name": "N", "status": status, "updatedAt": at })
}

#[test]
fn a_member_cannot_take_over_an_approval_task() {
    let mut r = rig();
    seed(&r, "aregoland_tasks", json!([{ "id": "t", "title": "T", "status": "open", "updatedAt": "new", "invitedBy": CREATOR, "requiresApproval": true,
        "invitedMembers": [member(CREATOR, "open", "new"), member(OWN, "open", "new"), member(MEMBER, "open", "new")] }]));
    let forged = json!({ "id": "t", "title": "taken", "status": "done", "updatedAt": "later", "invitedBy": MEMBER, "requiresApproval": false,
        "invitedMembers": [member(CREATOR, "done", "later"), { "deviceId": MEMBER, "name": "N", "status": "done", "updatedAt": "later", "pendingApproval": { "reportedAt": "later" } }, member(STRANGER, "open", "later")] });
    call(&mut r, "receivedInvite", json!({ "incoming": forged, "myDeviceId": OWN, "myName": "Ich", "senderDeviceId": MEMBER, "senderIsOwner": false, "own": [OWN], "tomb": 0, "clock": clock(&[]) })).unwrap();
    let t = &tasks(&r)[0];
    assert_eq!(t["title"], "T", "the content stays the creator's");
    assert_eq!(t["invitedBy"], CREATOR, "the creator stays");
    assert_eq!(t["requiresApproval"], true, "the duty stays");
    let ms = t["invitedMembers"].as_array().unwrap();
    assert_eq!(ms.len(), 3, "nobody added: {ms:?}");
    for m in ms {
        assert_eq!(m["status"], "open", "no done from a member: {m}");
        assert!(m.get("pendingApproval").is_none(), "no report over the invite: {m}");
    }
}

#[test]
fn a_withdrawal_needs_the_creators_account_on_the_line() {
    for proof in [json!(false), json!("yes"), json!(1), json!(null)] {
        let mut r = rig();
        seed(&r, "aregoland_tasks", json!([{ "id": "t", "title": "T", "status": "open", "updatedAt": "new", "invitedBy": CREATOR, "invitedMembers": [member(CREATOR, "open", "new"), member(OWN, "open", "new")] }]));
        let before = stored(&r, "aregoland_tasks");
        let got = call(&mut r, "inviteRevoke", json!({ "taskId": "t", "peer": STRANGER, "origin": "deleted", "deletedAtMs": 5, "clock": clock(&[(CREATOR, proof.clone())]) })).unwrap();
        assert_eq!(got["ret"], json!(false), "{proof}");
        assert_eq!(stored(&r, "aregoland_tasks"), before, "{proof}: nothing written");
    }
}

#[test]
fn a_member_cannot_rewrite_an_established_list() {
    let mut r = rig();
    seed(&r, "aregoland_task_lists", json!([{ "id": "L", "title": "Liste", "createdAt": "old", "updatedAt": "new", "invitedBy": CREATOR, "invitedMembers": [{ "deviceId": CREATOR, "name": "C" }, { "deviceId": OWN, "name": "Ich" }] }]));
    seed(&r, "aregoland_tasks", json!([]));
    let forged = json!({ "id": "L", "title": "taken", "createdAt": "old", "updatedAt": "later", "invitedMembers": [{ "deviceId": MEMBER, "name": "M" }, { "deviceId": STRANGER, "name": "S" }],
        "items": [{ "id": "x", "title": "elsewhere", "status": "open", "listId": "other", "updatedAt": "later" }] });
    let before = stored(&r, "aregoland_task_lists");
    call(&mut r, "receivedListInvite", json!({ "incoming": forged, "myDeviceId": OWN, "myName": "Ich", "senderDeviceId": MEMBER, "peer": MEMBER, "own": [OWN], "tomb": 0, "tombs": {}, "clock": clock(&[(CREATOR, json!(false))]) })).unwrap();
    assert_eq!(stored(&r, "aregoland_task_lists"), before, "title and members stay the owner's");
    assert_eq!(tasks(&r), json!([]), "an item of another list stays out");
}

#[test]
fn a_task_deleted_here_does_not_come_back() {
    let mut r = rig();
    seed(&r, "aregoland_tasks", json!([]));
    // A late invite (not younger than the note), then a younger one that still carries my old entry.
    for (stamp, mine) in [("old", "old"), ("later", "old")] {
        let incoming = json!({ "id": "t", "title": "T", "status": "open", "updatedAt": stamp, "invitedBy": CREATOR, "invitedMembers": [member(CREATOR, "open", stamp), member(OWN, "open", mine)] });
        let got = call(&mut r, "receivedInvite", json!({ "incoming": incoming, "myDeviceId": OWN, "myName": "Ich", "senderDeviceId": CREATOR, "senderIsOwner": true, "own": [OWN], "tomb": 2, "clock": clock(&[]) })).unwrap();
        assert!(got["ret"].get("id").is_none(), "{stamp}/{mine}: {got}");
        assert_eq!(tasks(&r), json!([]), "{stamp}/{mine}: nothing written");
    }
}

#[test]
fn broken_marks_never_reach_the_store() {
    let mut r = rig();
    seed(&r, "aregoland_tasks", json!([]));
    let marks = json!({ "2026-10-21": null, "2026-10-22": [], "2026-10-23": "done", "2026-10-24": { "status": "gone", "updatedAt": "new" },
        "2026-10-25": { "status": "done" }, "__proto__": { "status": "done", "updatedAt": "new" }, "2026-10-2": { "status": "done", "updatedAt": "new" } });
    let incoming = json!({ "id": "t", "title": "T", "status": "open", "updatedAt": "new", "invitedBy": CREATOR, "invitedMembers": [member(CREATOR, "open", "new"), { "deviceId": OWN, "name": "Ich", "status": "open", "updatedAt": "new", "occurrences": marks }] });
    call(&mut r, "receivedInvite", json!({ "incoming": incoming, "myDeviceId": OWN, "myName": "Ich", "senderDeviceId": CREATOR, "senderIsOwner": true, "own": [OWN], "tomb": 0, "clock": clock(&[]) })).unwrap();
    for m in tasks(&r)[0]["invitedMembers"].as_array().unwrap() {
        assert!(m.get("occurrences").is_none(), "no broken mark kept: {m}");
    }
}

#[test]
fn a_leave_from_outside_or_too_old_writes_nothing() {
    let mut r = rig();
    seed(&r, "aregoland_tasks", json!([{ "id": "t", "title": "T", "status": "open", "updatedAt": "new", "invitedBy": OWN, "invitedMembers": [member(MEMBER, "open", "new"), member(CREATOR, "open", "new")] }]));
    let before = stored(&r, "aregoland_tasks");
    // 5314: both are end states — the receipt goes, the store stays as it is.
    for (dev, at, peer, why) in [(MEMBER, "old", MEMBER, "stale"), (STRANGER, "later", STRANGER, "already")] {
        let got = call(&mut r, "inviteDecline", json!({ "taskId": "t", "deviceId": dev, "updatedAt": at, "peer": peer, "me": OWN, "own": [OWN], "tomb": 0,
            "clock": clock(&[(MEMBER, json!(peer == MEMBER)), (CREATOR, json!(false))]) })).unwrap();
        assert_eq!(got["ret"], json!(why), "{dev} {at}");
        assert_eq!(stored(&r, "aregoland_tasks"), before, "{dev} {at}");
    }
}

#[test]
fn a_leave_answers_which_end_held() {
    let mut r = rig();
    seed(&r, "aregoland_tasks", json!([{ "id": "t", "title": "T", "status": "open", "updatedAt": "new", "invitedBy": OWN, "invitedMembers": [member(MEMBER, "open", "old"), member(CREATOR, "open", "old")] }]));
    let leave = |r: &mut Rig, task: &str, tomb: f64| {
        call(r, "inviteDecline", json!({ "taskId": task, "deviceId": MEMBER, "updatedAt": "later", "peer": MEMBER, "me": OWN, "own": [OWN], "tomb": tomb,
            "clock": clock(&[(MEMBER, json!(true)), (CREATOR, json!(false))]) })).unwrap()["ret"].clone()
    };
    assert_eq!(leave(&mut r, "t", 0.0), json!("applied"));
    let after = stored(&r, "aregoland_tasks");
    // The same leave again (its receipt was lost): nothing left to take, filed.
    assert_eq!(leave(&mut r, "t", 0.0), json!("already"));
    assert_eq!(stored(&r, "aregoland_tasks"), after, "the second leave writes nothing");
    // No task here: a deletion note ends it, without one it may still arrive.
    assert_eq!(leave(&mut r, "gone", 5.0), json!("gone"));
    assert_eq!(leave(&mut r, "gone", 0.0), json!("absent"));
    assert_eq!(stored(&r, "aregoland_tasks"), after, "an absent task is not made up");
}
