//! Card 6's org tree against the web app's vectors (house-org-tree.json,
//! 4459b; writer `scripts/native-shared/vectors/house-org-tree.ts`, written
//! before `org-tree.ts` ran on the core): every step replays through the JSON
//! face the way the adapter calls it, and the nodes mapped back onto the
//! step's rooms give the web's answer (as a value: the key order is the
//! adapter's, and `cmp` of the writer's output proves the bytes).

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{Map, Value};

/// The core's nodes with each `at` replaced by the room at that place, in the
/// key order of the web's `OrgTreeNode`.
fn lift(nodes: &Value, rooms: &Value) -> Value {
    Value::Array(
        nodes
            .as_array()
            .unwrap()
            .iter()
            .map(|n| {
                let mut o = Map::new();
                o.insert("room".into(), rooms[n["at"].as_u64().unwrap() as usize].clone());
                o.insert("depth".into(), n["depth"].clone());
                o.insert("visibility".into(), n["visibility"].clone());
                o.insert("showMembers".into(), n["showMembers"].clone());
                o.insert("children".into(), lift(&n["children"], rooms));
                Value::Object(o)
            })
            .collect(),
    )
}

#[test]
fn house_org_tree_vectors() {
    let doc = vectors("house-org-tree.json");
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let got = match st["op"].as_str().unwrap() {
                "tree" => {
                    let mut args = args_of(st, &[("rooms", "rooms")]);
                    let options: Value = serde_json::from_str(st["options"].as_str().unwrap()).unwrap();
                    for k in ["viewerDeviceId", "spaceMembers", "founderId"] {
                        if let Some(v) = options.get(k) {
                            args.insert(k.into(), Value::String(v.to_string()));
                        }
                    }
                    match thrown(ask(&r, st, "buildOrgTree", args)) {
                        Value::String(t) => {
                            let rooms: Value = serde_json::from_str(st["rooms"].as_str().unwrap()).unwrap();
                            Value::String(lift(&serde_json::from_str(&t).unwrap(), &rooms).to_string())
                        }
                        other => other,
                    }
                }
                "visibility" => thrown(ask(&r, st, "effectiveOrgVisibility", args_of(st, &[("value", "value")]))),
                other => panic!("no op {other}"),
            };
            // The node's key order is the adapter's (`org-tree.ts`); the
            // test's map sorts keys, so an answer compares as its value.
            let value = |v: &Value| v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap());
            assert_eq!(value(&got), value(&st["ret"]), "{} · step {}: {}", sc["name"], st["op"], st);
            n += 1;
        }
    }
    assert!(n >= 70, "only {n} steps");
}
