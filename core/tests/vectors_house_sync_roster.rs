//! Card 6's house sync roster against the web app's vectors
//! (house-sync-roster.json, 4007a; writer
//! `scripts/native-shared/vectors/house-sync-roster.ts`, written before the
//! web ran them on the core): every step replays through the JSON face the
//! way the adapters in `spaces-domain.ts` call it and gives the same answer,
//! byte for byte — the reward ledgers, the old sender's replacement, the
//! tombstone list, a removed sibling device, the device ids of a member
//! and of a house (5307), the member behind a device id (5326), a member's
//! roles (5327), who sees content and chats and who writes (5328), a
//! house's features and templates (5329), which name a member shows
//! (5330), the union merge.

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
        "wakePref" => ("memberWakePref", vec![("member", "member")]),
        "highRole" => ("isHighRole", vec![("role", "role")]),
        "onWeb" => ("isEventOnWeb", vec![("post", "post")]),
        "fskLevels" => ("spaceFskLevels", vec![("space", "space")]),
        "fromKeys" => ("featuresFromKeys", vec![("keys", "keys")]),
        "withProtection" => ("featuresWithProtection", vec![("keys", "keys")]),
        "template" => ("templateOf", vec![("template", "template")]),
        "offered" => ("offeredTemplates", vec![]),
        "templateRoles" => ("templateRoles", vec![("template", "template")]),
        "globalChannel" => ("createGlobalChannel", vec![("spaceId", "spaceId")]),
        "hasContent" => ("featureHasContent", vec![("space", "space"), ("key", "key")]),
        "nameInfo" => ("memberNameInfo", vec![("member", "member"), ("me", "me"), ("unknown", "unknown")]),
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
        // 5329: the role's id and name are the web's (`id-<n>`, the step's `names`).
        "templateRoles" => match got {
            Value::String(t) => {
                let specs: Value = serde_json::from_str(&t).unwrap();
                let names = parsed(st, "names");
                let roles: Vec<Value> = specs.as_array().unwrap().iter().enumerate()
                    .map(|(i, sp)| json!({ "id": format!("id-{i}"), "name": names[sp["nameKey"].as_str().unwrap()], "color": sp["color"], "permissions": sp["permissions"] }))
                    .collect();
                Value::String(Value::Array(roles).to_string())
            }
            other => other,
        },
        _ => got,
    }
}

/// 5329: a template as the web reads it — the id the core names and its
/// default features (`{id, defaultFeatures}`), as JSON text in the core's order.
fn template_as_web(r: &Rig, st: &Value, id: &str) -> String {
    let args = serde_json::Map::from_iter([("template".to_string(), json!(json!(id).to_string()))]);
    let f = thrown(ask(r, st, "templateFeatures", args));
    format!(r#"{{"id":{},"defaultFeatures":{}}}"#, json!(id), f.as_str().unwrap())
}

/// 5329: the steps whose web function asks the core more than once.
fn templates_as_web(r: &Rig, st: &Value, got: Value) -> Value {
    let Value::String(t) = &got else { return got };
    match st["op"].as_str().unwrap() {
        "template" => Value::String(template_as_web(r, st, &serde_json::from_str::<String>(t).unwrap())),
        "offered" => {
            let ids: Vec<String> = serde_json::from_str(t).unwrap();
            Value::String(format!("[{}]", ids.iter().map(|id| template_as_web(r, st, id)).collect::<Vec<_>>().join(",")))
        }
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
/// test re-serialises the caller's member, the web wrote it in its own order;
/// a template role too — its order is proven by the web's own replay).
fn same_answer(st: &Value, got: &Value) -> bool {
    match (st["op"].as_str(), got, &st["ret"]) {
        (Some("find" | "addRole" | "removeRole" | "setRole" | "handover" | "renameRole" | "removeRoleAll" | "templateRoles"), Value::String(g), Value::String(w)) => {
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
            let got = if got.is_object() { got } else { templates_as_web(&r, st, as_web(st, got)) };
            if !same_answer(st, &got) {
                bad.push(format!("{} · step {n} {}:\n  got  {got}\n  want {}", sc["name"], st["op"], st["ret"]));
            }
            n += 1;
        }
    }
    assert!(bad.is_empty(), "{} of {n} steps differ:\n{}", bad.len(), bad.join("\n"));
    assert!(n > 4240, "only {n} steps");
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
