//! Card 6's house sync roster against the web app's vectors
//! (house-sync-roster.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-roster.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — the reward ledgers, the old sender's replacement, the
//! tombstone list, a removed sibling device, the device ids of a member
//! and of a house (5307), the member behind a device id (5326), a member's
//! roles (5327), who sees content and chats and who writes (5328), the
//! union merge.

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
        "find" => ("findSpaceMember", vec![("members", "members"), ("deviceId", "deviceId")]),
        "isMemberDevice" => ("isSpaceMemberDevice", vec![("members", "members"), ("deviceId", "deviceId")]),
        "samePerson" => ("isSameSpacePerson", vec![("members", "members"), ("a", "a"), ("b", "b")]),
        "countAbsent" => ("countAbsentPeople", vec![("absences", "absences"), ("members", "members")]),
        "awaitsFounder" => ("spaceAwaitsFounder", vec![("space", "space"), ("myDeviceId", "myDeviceId")]),
        "roleList" => ("memberRoleList", vec![("member", "member")]),
        "hasRole" => ("memberHasRole", vec![("member", "member"), ("roleId", "roleId")]),
        "addRole" => ("addMemberRole", vec![("member", "member"), ("roleId", "roleId")]),
        "removeRole" => ("removeMemberRole", vec![("member", "member"), ("roleId", "roleId")]),
        "setRole" => ("setMemberRole", vec![("roleId", "roleId")]),
        "dropped" => ("rolesDroppedBySet", vec![("member", "member"), ("roleId", "roleId")]),
        "needsConfirm" => ("assignNeedsConfirm", vec![("member", "member"), ("roleId", "roleId")]),
        "handover" => ("applyFounderHandover", vec![("members", "members"), ("args", "args")]),
        "renameRole" => ("renameRoleInSpace", vec![("space", "space"), ("oldName", "oldName"), ("newName", "newName")]),
        "removeRoleAll" => ("removeRoleFromSpace", vec![("space", "space"), ("name", "name")]),
        "seesSettings" => ("memberSeesAnySettings", vec![("member", "member"), ("customRoles", "customRoles")]),
        "toggleFeature" => ("canToggleFeature", vec![("space", "space"), ("member", "member")]),
        "seeContent" => ("canSeeContent", vec![("role", "role"), ("content", "content")]),
        "seeChannel" => ("canSeeChannel", vec![("role", "role"), ("channel", "channel")]),
        "writeChannel" => ("canWriteChannel", vec![("role", "role"), ("channel", "channel")]),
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
        // The member's place: the adapter hands back the caller's own member.
        "find" => match got {
            Value::String(i) => {
                let members: Value = serde_json::from_str(st["members"].as_str().unwrap()).unwrap();
                Value::String(members[i.parse::<usize>().unwrap()].to_string())
            }
            other => other,
        },
        "narrow" if got.is_null() => st.get("member").cloned().unwrap_or(Value::Null),
        // 5327: a member's changes spread onto the caller's own member.
        "addRole" | "removeRole" | "setRole" => match got {
            Value::String(p) => Value::String(spread(&parsed(st, "member"), &serde_json::from_str(&p).unwrap()).to_string()),
            other => other,
        },
        "handover" => match got {
            Value::String(p) => {
                let patches: Value = serde_json::from_str(&p).unwrap();
                let members = parsed(st, "members");
                let out: Vec<Value> = members.as_array().unwrap().iter().zip(patches.as_array().unwrap())
                    .map(|(m, p)| if p.is_null() { m.clone() } else { spread(m, p) })
                    .collect();
                Value::String(Value::Array(out).to_string())
            }
            other => other,
        },
        // A house's changes: the members' changes, its chats, every room's chats.
        "renameRole" | "removeRoleAll" => match got {
            Value::Null => st.get("space").cloned().unwrap_or(Value::Null),
            Value::String(p) => {
                let p: Value = serde_json::from_str(&p).unwrap();
                let space = parsed(st, "space");
                let members: Vec<Value> = space["members"].as_array().unwrap().iter().zip(p["members"].as_array().unwrap())
                    .map(|(m, c)| if c.is_null() { m.clone() } else { spread(m, c) })
                    .collect();
                let rooms: Vec<Value> = space.get("rooms").and_then(Value::as_array).cloned().unwrap_or_default().iter()
                    .zip(p["rooms"].as_array().unwrap())
                    .map(|(rm, chs)| spread(rm, &json!({ "channels": chs })))
                    .collect();
                let out = spread(&space, &json!({ "members": members, "channels": p["channels"], "rooms": rooms }));
                Value::String(out.to_string())
            }
            other => other,
        },
        _ => got,
    }
}

/// A step's JSON-text argument as its value.
fn parsed(st: &Value, k: &str) -> Value {
    serde_json::from_str(st[k].as_str().unwrap()).unwrap()
}

/// `{...base, ...patch}` for an object or `null` base.
fn spread(base: &Value, patch: &Value) -> Value {
    let mut o = base.as_object().cloned().unwrap_or_default();
    for (k, v) in patch.as_object().unwrap() {
        o.insert(k.clone(), v.clone());
    }
    Value::Object(o)
}

/// The answer as the web wrote it: a found member is compared as JSON (the
/// test re-serialises the caller's member, the web wrote it in its own order).
fn same_answer(st: &Value, got: &Value) -> bool {
    match (st["op"].as_str(), got, &st["ret"]) {
        (Some("find" | "addRole" | "removeRole" | "setRole" | "handover" | "renameRole" | "removeRoleAll"), Value::String(g), Value::String(w)) => {
            serde_json::from_str::<Value>(g).ok() == serde_json::from_str::<Value>(w).ok()
        }
        _ => got == &st["ret"],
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
            if !same_answer(st, &got) {
                bad.push(format!("{} · step {n} {}:\n  got  {got}\n  want {}", sc["name"], st["op"], st["ret"]));
            }
            n += 1;
        }
    }
    assert!(bad.is_empty(), "{} of {n} steps differ:\n{}", bad.len(), bad.join("\n"));
    assert!(n > 2850, "only {n} steps");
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
