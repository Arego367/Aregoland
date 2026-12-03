//! Attacks on card 5's task messages (4460au, `core/src/cards/day/task_messages.rs`):
//! nothing goes to my own devices, a viewer never answers, a recipient never
//! withdraws a list it was invited to, a long member list is read once.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let call = json!({ "taskinvites": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, call).expect("an answer");
    let v: Value = serde_json::from_str(t.as_str().unwrap()).unwrap();
    v["v"].clone()
}

#[test]
fn never_to_my_own_devices() {
    let r = rig();
    let task = json!({ "id": "t", "invitedMembers": [{ "deviceId": "a" }, { "deviceId": "own2" }, { "deviceId": "me" }], "viewers": ["own3", "v"] });
    let plan = ask(&r, "removal", json!({ "task": task, "me": "me", "own": ["own2", "own3"] }));
    assert_eq!(plan["recipients"], json!(["a", "v"]));
    let invited = json!({ "id": "t", "invitedBy": "a", "invitedMembers": [{ "deviceId": "a" }, { "deviceId": "own2", "name": "Zweit" }] });
    let plan = ask(&r, "removal", json!({ "task": invited, "me": "me", "own": ["own2"] }));
    assert_eq!(plan, json!({ "way": "decline", "deviceId": "own2", "name": "Zweit", "recipients": ["a"] }), "my account's entry leaves");
    let plan = ask(&r, "listRevoke", json!({ "list": { "id": "l" }, "origin": "deleted", "ids": ["own2", "me", "b"], "me": "me", "own": ["own2"] }));
    assert_eq!(plan["recipients"], json!(["b"]));
}

#[test]
fn a_viewer_and_a_recipient_send_nothing() {
    let r = rig();
    let task = json!({ "id": "t", "invitedBy": "a", "invitedMembers": [{ "deviceId": "a" }], "viewer": true });
    assert_eq!(ask(&r, "removal", json!({ "task": task, "me": "me", "own": [] })), json!({ "way": "none" }));
    let list = json!({ "id": "l", "invitedBy": "a", "invitedMembers": [{ "deviceId": "a" }] });
    assert_eq!(ask(&r, "listRevoke", json!({ "list": list, "origin": "deleted", "ids": ["a"], "me": "me", "own": [] })), json!({ "way": "none" }));
    // A packet that names me as its creator through a profile is mine.
    let list = json!({ "id": "l", "invitedBy": "prof", "invitedMembers": [{ "deviceId": "a" }] });
    assert_eq!(ask(&r, "listRevoke", json!({ "list": list, "origin": "deleted", "ids": ["a"], "me": "me", "own": ["prof"] }))["senderDeviceId"], json!("prof"));
}

#[test]
fn the_end_states_and_long_lists() {
    let r = rig();
    for (o, filed) in [("unproven", false), ("absent", false), ("applied", true), ("gone", true)] {
        assert_eq!(ask(&r, "declineFiled", json!({ "outcome": o })), json!(filed), "{o}");
    }
    let members: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("d{i}") })).collect();
    let started = std::time::Instant::now();
    let plan = ask(&r, "removal", json!({ "task": { "id": "t", "invitedBy": "d0", "invitedMembers": members }, "me": "me", "own": [] }));
    assert_eq!(plan["recipients"].as_array().unwrap().len(), 20_000);
    let ids = ask(&r, "listPeerIds", json!({ "list": { "invitedMembers": members }, "peer": "x" }));
    assert_eq!(ids["ids"].as_array().unwrap().len(), 20_000);
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
