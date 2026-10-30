//! Card 6's house sync audience against the web app's vectors
//! (house-sync-audience.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-audience.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — the recipient filters, the org tree's sight, a child's
//! data, the authority of a received sync's sender.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{json, Value};

/// The step's op as the web function the adapter calls, and its arguments.
fn call(st: &Value) -> (&'static str, Vec<(&'static str, &'static str)>) {
    match st["op"].as_str().unwrap() {
        "posts" => ("filterPostsForRecipient", vec![("posts", "posts"), ("recipientId", "recipientId"), ("members", "members")]),
        "channels" => ("filterChannelsForRecipient", vec![("channels", "channels"), ("recipientId", "recipientId"), ("members", "members")]),
        "reports" => ("filterReportsForRecipient", vec![("reports", "reports"), ("recipientId", "recipientId"), ("members", "members")]),
        "members" => ("filterMembersForRecipient", vec![("members", "members"), ("recipientId", "recipientId")]),
        "rooms" => ("filterRoomsForRecipient", vec![("rooms", "rooms"), ("recipientId", "recipientId"), ("members", "members"), ("founderId", "founderId")]),
        "mayReceive" => ("mayReceiveChildData", vec![("childId", "childId"), ("recipientId", "recipientId"), ("members", "members"), ("myDeviceId", "myDeviceId")]),
        "configs" => ("filterChildConfigsForRecipient", vec![("configs", "configs"), ("recipientId", "recipientId"), ("members", "members"), ("myDeviceId", "myDeviceId")]),
        "authority" => ("spaceSyncSenderAuthority", vec![("input", "input")]),
        other => panic!("no op {other}"),
    }
}

#[test]
fn house_sync_audience_vectors() {
    let doc = vectors("house-sync-audience.json");
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let got = if st["op"] == "may" {
                let mut args = args_of(st, &[("auth", "auth")]);
                args.insert("field".into(), st["field"].clone());
                thrown(ask(&r, st, "spaceSyncSenderMay", args))
            } else {
                let (op, keep) = call(st);
                thrown(ask(&r, st, op, args_of(st, &keep)))
            };
            assert_eq!(got, st["ret"], "{} · step {}: {}", sc["name"], st["op"], st);
            n += 1;
        }
    }
    assert!(n > 200, "only {n} steps");
}

/// The child-data rule asks the web for the guardians — once per child.
#[test]
fn guardians_are_asked() {
    let r = rig();
    let members = json!([{ "deviceId": "k" }, { "deviceId": "p" }]).to_string();
    let q = json!({ "sync": { "q": "mayReceiveChildData", "childId": "\"k\"", "recipientId": "\"p\"", "members": members } });
    let need = r.m.query(aregoland_core::viewmodel::Card::House, q).unwrap();
    assert_eq!(need["need"][0]["fn"], "guardians");
    assert_eq!(need["need"][0]["args"][0], "\"k\"");
}
