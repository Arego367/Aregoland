//! Card 6's house sync merges against the web app's vectors
//! (house-sync-merges.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-merges.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — posts, reports, channels and their activity, rooms, the
//! deletion gate and what a sync deleted here.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{json, Value};

/// The step's op as the web function the adapter calls, and its arguments.
fn call(st: &Value) -> (&'static str, Vec<(&'static str, &'static str)>) {
    let lr = vec![("local", "local"), ("remote", "remote")];
    let lrn = vec![("local", "local"), ("remote", "remote"), ("nowMs", "nowMs")];
    let args = vec![("args", "args"), ("nowMs", "nowMs")];
    match st["op"].as_str().unwrap() {
        "posts" => ("mergeSpacePosts", lr),
        "reports" => ("mergeIncomingReports", vec![("local", "local"), ("remote", "remote"), ("myDeviceId", "myDeviceId"), ("members", "members")]),
        "channels" => ("mergeSpaceChannels", lrn),
        "later" => ("laterChannelActivity", vec![("local", "local"), ("incoming", "incoming"), ("nowMs", "nowMs")]),
        "activity" => ("mergeChannelActivityOnly", lrn),
        "roomActivity" => ("mergeRoomChannelActivityOnly", lrn),
        "rooms" => ("mergeSpaceRooms", lr),
        "gate" => ("listDeletionGate", vec![("args", "args")]),
        "removed" => ("channelsRemovedBySync", args),
        "leaves" => ("syncLeavesDeletionsOpen", args),
        other => panic!("no op {other}"),
    }
}

/// The answer as the adapter hands it on: "unchanged" (`null`) of a list
/// merge is the caller's own `local ?? []`.
fn as_web(st: &Value, got: Value) -> Value {
    match st["op"].as_str().unwrap() {
        "posts" | "channels" | "activity" | "roomActivity" | "rooms" if got.is_null() => match st.get("local").and_then(Value::as_str) {
            Some(t) if t != "null" => Value::String(t.to_string()),
            _ => Value::String("[]".into()),
        },
        _ => got,
    }
}

#[test]
fn house_sync_merges_vectors() {
    let doc = vectors("house-sync-merges.json");
    let (mut n, mut bad) = (0, Vec::new());
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let (op, keep) = call(st);
            let got = thrown(ask(&r, st, op, args_of(st, &keep)));
            let got = if got.is_object() { got } else { as_web(st, got) };
            if got != st["ret"] {
                bad.push(format!("{} · step {n} {}:\n  got  {got}\n  want {}", sc["name"], st["op"], st["ret"]));
            }
            n += 1;
        }
    }
    assert!(bad.is_empty(), "{} of {n} steps differ:\n{}", bad.len(), bad.join("\n"));
    assert!(n > 500, "only {n} steps");
}

/// A stamp beyond ISO is asked of the web, once.
#[test]
fn dates_are_asked() {
    let r = rig();
    let q = json!({ "sync": { "q": "laterChannelActivity", "local": "\"2026-10-20\"", "incoming": "\"2026-10-21T12:00:00Z\"", "nowMs": "1792584000000" } });
    let need = r.m.query(aregoland_core::viewmodel::Card::House, q).unwrap();
    assert_eq!(need["need"][0]["fn"], "dateParse");
    assert_eq!(need["need"].as_array().unwrap().len(), 1);
}
