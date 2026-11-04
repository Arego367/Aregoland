//! Card 11's circle end against the web app's vectors (circle-end.json, 4011h;
//! writer `scripts/native-shared/vectors/circle-end.ts`, written before the
//! web ran it on the core). The membership questions run with the group's
//! meta and members out of the case's store and the identity as the adapter
//! hands them, and must answer as the web did. The teardown plans must match
//! what the web did to the store: the `left` announcement exactly when the web
//! made it, every draft the plan names gone afterwards and every other one
//! still there, the master data gone where the plan takes them. (The stores'
//! own clearing is the web's; the full stores are compared through the
//! adapters when the file is written.)

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-end.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn ask(m: &mut AppModel, op: &str, args: Value) -> Value {
    let mut answers = Map::new();
    loop {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("1792584000000"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = m.query(Card::House, json!({ "roles": q })).unwrap();
        if let Some(need) = v.get("need").filter(|_| v.is_object()) {
            for n in need.as_array().unwrap() {
                // No own linked devices in the writer's world: the actor-proof rule answers no.
                assert_eq!(n["fn"], "proven");
                answers.insert(n["key"].as_str().unwrap().to_string(), json!(false));
            }
            continue;
        }
        return v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
    }
}

fn store(map: &BTreeMap<String, String>, key: &str, id: &str) -> Value {
    map.get(key).map(|t| serde_json::from_str::<Value>(t).unwrap()).and_then(|all| all.get(id).cloned()).unwrap_or(Value::Null)
}

#[test]
fn circle_end_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 27, "circle-end.json: {} cases", cases.len());
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let seed: BTreeMap<String, String> = c["seed"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let after: BTreeMap<String, String> = c["after"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let a = |k: &str| c["args"].get(k).map(parsed);
        let identity: Value = seed.get("aregoland_identity").map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
        let me = a("myDeviceId").unwrap_or_else(|| identity["deviceId"].clone());
        let group = a("groupId").unwrap_or(Value::Null);
        let gid = group.as_str().unwrap_or("").to_string();
        let facts = || json!({
            "groupId": group, "myDeviceId": me,
            "meta": store(&seed, "aregoland_group_meta", &gid), "members": store(&seed, "aregoland_group_members", &gid),
        });
        match fun {
            "isMyGroupEntry" => {
                let out = ask(&mut m, fun, json!({ "entryDeviceId": a("entryDeviceId"), "myDeviceId": a("myDeviceId") }));
                assert_eq!(json!(out.to_string()), c["ret"], "{name}");
            }
            "groupMembershipEnded" | "settleGroupMembershipEnded" => {
                let out = ask(&mut m, fun, facts());
                assert_eq!(json!(out.to_string()), c["ret"], "{name}");
            }
            "removeGroupForMe" | "purgeGroupContentLocal" | "applyGroupExitFromSisterDevice" | "endMyGroupMembership" => {
                let way = match fun {
                    "removeGroupForMe" => "remove",
                    "purgeGroupContentLocal" => "content",
                    "applyGroupExitFromSisterDevice" => "sister",
                    _ => "end",
                };
                let ended = fun == "removeGroupForMe" && ask(&mut m, "groupMembershipEnded", facts()) == json!(true);
                let steps: Vec<String> = ask(&mut m, "groupTeardownPlan", json!({ "groupId": group, "way": way, "ended": ended }))
                    .as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect();
                if fun == "removeGroupForMe" && c.get("announced").is_some() && c["args"].get("groupId").is_some() {
                    // The callback was handed in by every case but `without a fanout`.
                    if name != "remove: without a fanout" {
                        assert_eq!(steps.first().map(String::as_str) == Some("announce"), !c["announced"].is_null(), "{name}: announced");
                    }
                }
                for k in seed.keys().filter(|k| k.starts_with("aregoland_draft:")) {
                    let draft = format!("draft:{}", k.trim_start_matches("aregoland_draft:"));
                    assert_eq!(after.contains_key(k), !steps.contains(&draft), "{name}: {k}");
                }
                let takes_master = steps.iter().any(|s| s == "leaveGroup") || fun == "applyGroupExitFromSisterDevice";
                if takes_master && !gid.is_empty() {
                    assert_eq!(store(&after, "aregoland_group_meta", &gid), Value::Null, "{name}: meta gone");
                }
                if gid.is_empty() {
                    assert!(steps.is_empty(), "{name}: no id, no plan");
                }
            }
            f => panic!("{name}: no replay for {f}"),
        }
    }
}
