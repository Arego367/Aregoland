//! One purge scope (cover 4458, piece 4458ad) against the purge vectors
//! (people-purge.json; writer `scripts/native-shared/vectors/people-purge.ts`):
//! for every purge the web ran — a person, a dead device the sweep found, a
//! sister's removal note — the core's plan names each store that must lose the
//! purged ids, and the recorded stores after the step hold none of them; a
//! live device and the last guardian keep everything.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

/// The keyed stores a step of the plan empties, by step.
fn store_of(op: &str) -> Option<&'static str> {
    Some(match op {
        "contact" => "aregoland_contacts",
        "status" => "aregoland_contact_status",
        "chat" => "aregoland_chats",
        "callsSeen" => "aregoland_calls_seen",
        "roster" => "aregoland_contact_device_rosters",
        "sharedProfile" => "aregoland_shared_contact_profiles",
        "deviceNames" => "aregoland_peer_device_names",
        "lastSeen" => "aregoland_device_last_seen",
        "kids" => "aregoland_child_guardian_settings",
        "categories" | "categoriesLocal" => "aregoland_contact_categories",
        _ => return None,
    })
}

fn holds(store: &Value, key: &str, id: &str) -> bool {
    let Some(t) = store.get(key).and_then(Value::as_str) else { return false };
    let v: Value = serde_json::from_str(t).unwrap_or(Value::Null);
    match v {
        Value::Object(o) => o.contains_key(id),
        Value::Array(a) => a.iter().any(|e| e.get("deviceId") == Some(&json!(id)) || e.get("id") == Some(&json!(id))),
        _ => false,
    }
}

#[test]
fn every_purge_clears_its_whole_scope() {
    let v = vectors("purge");
    let r = rig();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("purge {} step {i} {}", sc["name"], st["op"]);
            let after = &st["after"]["store"];
            let (mode, ids, kept): (&str, Vec<String>, Vec<&str>) = match st["op"].as_str().unwrap() {
                "purge" => {
                    let ret: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
                    ("person", serde_json::from_value(ret["deviceIds"].clone()).unwrap(), vec!["b8b8b8b8b8b8b8b8b8b8b8b8"])
                }
                "sweep" if sc["name"] == json!("sweep") => ("sweep", vec!["d4d4d4d4d4d4d4d4d4d4d4d4".into(), "e5e5e5e5e5e5e5e5e5e5e5e5".into()], vec!["b8b8b8b8b8b8b8b8b8b8b8b8", "f6f6f6f6f6f6f6f6f6f6f6f6"]),
                // The second guardian remains, so the dead one goes.
                "sweep" => ("sweep", vec!["f6f6f6f6f6f6f6f6f6f6f6f6".into()], vec![]),
                "sister" => ("sister", vec![st["id"].as_str().unwrap().to_string()], vec![]),
                _ => continue,
            };
            let plan = r.ask("purge", json!({ "q": "plan", "mode": mode, "ids": ids, "me": "a1a1a1a1a1a1a1a1a1a1a1a1" })).unwrap();
            // Every observable store of the step is in the plan's scope.
            let named: Vec<&str> = plan.as_array().unwrap().iter().filter_map(|s| store_of(s[0].as_str().unwrap())).collect();
            for key in ["aregoland_contact_status", "aregoland_chats", "aregoland_calls_seen", "aregoland_contact_device_rosters", "aregoland_shared_contact_profiles", "aregoland_peer_device_names", "aregoland_device_last_seen", "aregoland_child_guardian_settings", "aregoland_contact_categories"] {
                if !ids.is_empty() && after.get(key).is_some_and(|v| !v.is_null()) {
                    assert!(named.contains(&key), "{at}: the plan leaves {key}");
                }
            }
            for s in plan.as_array().unwrap() {
                let Some(key) = store_of(s[0].as_str().unwrap()) else { continue };
                for id in &ids {
                    if mode == "sister" && key == "aregoland_contacts" {
                        continue;
                    }
                    assert!(!holds(after, key, id), "{at}: {key} still holds {id}");
                }
            }
            // A live device and the last guardian keep everything.
            for id in kept {
                for key in ["aregoland_peer_device_names", "aregoland_device_last_seen", "aregoland_contact_device_rosters"] {
                    assert!(holds(after, key, id), "{at}: {key} lost {id}");
                }
            }
            checked += 1;
        }
    }
    assert!(checked >= 5, "too few purges: {checked}");
}
