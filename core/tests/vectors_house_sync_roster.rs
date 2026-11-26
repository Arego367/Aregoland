//! Card 6's house sync roster against the web app's vectors
//! (house-sync-roster.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-roster.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — the reward ledgers, the old sender's replacement, the
//! tombstone list, a removed sibling device, the device ids of a member
//! and of a house (5307), the union merge.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{json, Value};

/// The step's op as the web function the adapter calls, and its arguments.
fn call(st: &Value) -> (&'static str, Vec<(&'static str, &'static str)>) {
    match st["op"].as_str().unwrap() {
        "awardsOnly" => ("mergeRewardAwardsOnly", vec![("existing", "existing"), ("incoming", "incoming")]),
        "members" => ("mergeSpaceMembers", vec![("existing", "existing"), ("incoming", "incoming"), ("opts", "opts")]),
        "sanitize" => ("sanitizeRemovedMembers", vec![("raw", "raw"), ("nowMs", "nowMs")]),
        "add" => ("addRemovedMember", vec![("removed", "removed"), ("deviceId", "deviceId"), ("removedAt", "removedAt")]),
        "clear" => ("clearRemovedMember", vec![("removed", "removed"), ("deviceId", "deviceId")]),
        "deviceIds" => ("memberDeviceIds", vec![("member", "member")]),
        "spaceDeviceIds" => ("spaceMemberDeviceIds", vec![("members", "members")]),
        "hasDevice" => ("memberHasDevice", vec![("member", "member"), ("deviceId", "deviceId")]),
        "narrow" => ("narrowMemberDevices", vec![("member", "member"), ("removedDeviceIds", "removedDeviceIds")]),
        "roster" => ("mergeSpaceRoster", vec![("local", "local"), ("incoming", "incoming"), ("founderId", "founderId"), ("selfDeviceId", "selfDeviceId"), ("opts", "opts")]),
        other => panic!("no op {other}"),
    }
}

/// The answer as the adapter hands it on: "unchanged" (`null`) is the
/// caller's own value.
fn as_web(st: &Value, got: Value) -> Value {
    match st["op"].as_str().unwrap() {
        // `{members, changed}`: the members the core answered, or the
        // caller's own (`existing ?? []`) when no new award came.
        "awardsOnly" => {
            let (members, changed) = match got {
                Value::String(t) => (t, true),
                _ => match st.get("existing").and_then(Value::as_str) {
                    Some(t) if t != "null" => (t.to_string(), false),
                    _ => ("[]".to_string(), false),
                },
            };
            Value::String(format!("{{\"members\":{members},\"changed\":{changed}}}"))
        }
        "narrow" if got.is_null() => st.get("member").cloned().unwrap_or(Value::Null),
        _ => got,
    }
}

#[test]
fn house_sync_roster_vectors() {
    let doc = vectors("house-sync-roster.json");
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
    assert!(n > 470, "only {n} steps");
}

/// A stamp beyond ISO is asked of the web, once.
#[test]
fn dates_are_asked() {
    let r = rig();
    let q = json!({ "sync": { "q": "sanitizeRemovedMembers", "raw": json!([{ "deviceId": "x", "removedAt": "2026-10-21" }]).to_string(), "nowMs": "1792584000000" } });
    let need = r.m.query(aregoland_core::viewmodel::Card::House, q).unwrap();
    assert_eq!(need["need"][0]["fn"], "dateParse");
    assert_eq!(need["need"].as_array().unwrap().len(), 1);
}
