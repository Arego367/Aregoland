//! Attacks on a shared task's members and approvals (3897q): what another
//! member's device, a stranger with a task id or a forged line can send.
//!
//! * A decision counts only from the creator's ACCOUNT, read from the line: a
//!   line the index does not prove, or a proof answer that is no `true`, decides
//!   nothing.
//! * A status from a device that is no member and no member of the task's list
//!   writes nothing — knowing the id is not enough.
//! * A report on a task that needs no approval, or for a day that is no date,
//!   writes nothing.
//! * An older status never overwrites a newer one.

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

fn stored(r: &Rig) -> Option<String> {
    r.store.inner.get(&LocalKey::known("aregoland_tasks").unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn seed(r: &Rig, tasks: Value) {
    r.store.raw_put(&LocalKey::known("aregoland_tasks").unwrap(), Some(&tasks.to_string()));
}

fn clock(parses: &[(&str, f64)], provens: &[(&str, Value)]) -> Value {
    let p: serde_json::Map<String, Value> = parses.iter().map(|(k, v)| (k.to_string(), json!(v))).collect();
    let q: serde_json::Map<String, Value> = provens.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    json!({ "walls": {}, "days": {}, "parses": p, "provens": q })
}

fn task() -> Value {
    json!([{ "id": "t", "title": "T", "status": "open", "requiresApproval": true, "invitedBy": CREATOR,
        "invitedMembers": [{ "deviceId": OWN, "name": "Ich", "status": "open", "updatedAt": "new", "pendingApproval": { "reportedAt": "old" } },
                           { "deviceId": MEMBER, "name": "M", "status": "open", "updatedAt": "new" }] }])
}

#[test]
fn a_decision_needs_the_creators_account_on_the_line() {
    for proof in [json!(false), json!("yes"), json!(1), json!(null)] {
        let mut r = rig();
        seed(&r, task());
        let before = stored(&r);
        let got = call(&mut r, "remoteDecision", json!({ "taskId": "t", "peer": STRANGER, "memberDeviceId": OWN, "decision": "approved", "updatedAt": "later", "own": [OWN],
            "clock": clock(&[("later", 3.0), ("new", 2.0), ("old", 1.0)], &[(CREATOR, proof.clone())]) })).unwrap();
        assert_eq!(got["ret"], json!(false), "{proof}");
        assert_eq!(stored(&r), before, "{proof}: nothing written");
    }
}

#[test]
fn a_stranger_with_the_id_writes_no_status() {
    let mut r = rig();
    seed(&r, task());
    let before = stored(&r);
    let got = call(&mut r, "remoteStatus", json!({ "taskId": "t", "peer": STRANGER, "member": { "deviceId": STRANGER, "name": "X", "status": "done", "updatedAt": "later" },
        "clock": clock(&[("later", 3.0), ("new", 2.0)], &[(OWN, json!(false)), (MEMBER, json!(false))]) })).unwrap();
    assert_eq!(got["ret"], json!(false));
    assert_eq!(stored(&r), before);
    // Claiming a member's id from another line: the member's entry is matched
    // only by the line's proof, never by the claim of a different device.
    let got = call(&mut r, "remoteStatus", json!({ "taskId": "t", "peer": STRANGER, "member": { "deviceId": STRANGER, "name": "M", "status": "done", "updatedAt": "later" },
        "clock": clock(&[("later", 3.0), ("new", 2.0)], &[(OWN, json!("yes")), (MEMBER, json!(1))]) })).unwrap();
    assert_eq!(got["ret"], json!(false), "a proof that is no true proves nothing");
    assert_eq!(stored(&r), before);
}

#[test]
fn reports_where_none_belong_write_nothing() {
    let mut r = rig();
    seed(&r, json!([
        { "id": "plain", "title": "P", "status": "open", "invitedBy": CREATOR, "invitedMembers": [{ "deviceId": MEMBER, "name": "M", "status": "open", "updatedAt": "new" }] },
        { "id": "ser", "title": "S", "status": "open", "requiresApproval": true, "recurrence": "FREQ=DAILY", "dueDate": "2026-10-01", "invitedBy": CREATOR, "invitedMembers": [] },
    ]));
    let before = stored(&r);
    let c = clock(&[("later", 3.0), ("new", 2.0)], &[(MEMBER, json!(true))]);
    for (id, occ) in [("plain", Value::Null), ("ser", json!("2026-10-2")), ("ser", json!("__proto__")), ("ser", Value::Null)] {
        let got = call(&mut r, "remoteReport", json!({ "taskId": id, "member": { "deviceId": MEMBER, "name": "M", "updatedAt": "later" }, "report": { "reportedAt": "later" }, "peer": MEMBER, "occDate": occ, "own": [OWN], "clock": c })).unwrap();
        assert_eq!(got["ret"], json!(false), "{id} {occ}");
    }
    assert_eq!(stored(&r), before);
}

#[test]
fn an_older_status_never_overwrites_a_newer_one() {
    let mut r = rig();
    seed(&r, task());
    let before = stored(&r);
    let got = call(&mut r, "remoteStatus", json!({ "taskId": "t", "peer": MEMBER, "member": { "deviceId": MEMBER, "name": "M", "status": "done", "updatedAt": "old" },
        "clock": clock(&[("old", 1.0), ("new", 2.0)], &[(OWN, json!(false)), (MEMBER, json!(true))]) })).unwrap();
    assert_eq!(got["ret"], json!(false));
    assert_eq!(stored(&r), before);
}
