//! Attacks on a house's task templates and the room-task aggregator (4013f,
//! `core/src/cards/house/room_templates.rs`): templates arrive in the house
//! sync from any member, so their fields may be forged, typed wrong or huge;
//! applying one may be repeated; the aggregator reads every house's tasks and
//! must show only mine — and my children's only where we share a house.

mod people_rig;

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const S: &str = "space-a";
const S2: &str = "space-b";
const F: &str = "f1f1f1f1f1f1f1f1f1f1f1f1";
const K: &str = "e5e5e5e5e5e5e5e5e5e5e5e5";
const X: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const T0: i64 = 1_793_000_000_000;

/// One op; the web answers: ids `id-<n>`, the anchor's day unchanged, no child of mine, my id as it is.
fn call(m: &mut AppModel, op: &str, args: Value, write: bool) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = Map::new();
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(T0.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return Ok(match v {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need.as_array().unwrap() {
            let arg = |i: usize| serde_json::from_str::<Value>(n["args"][i].as_str().unwrap_or("null")).unwrap();
            let a = match n["fn"].as_str().unwrap() {
                "uuid" => json!(format!("id-{}", arg(0))),
                "dueDate" => arg(0),
                "isMyChild" => json!(false),
                "myIdIn" => arg(1),
                "collate" => {
                    let texts: Vec<String> = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
                    let mut sorted = texts.clone();
                    sorted.sort();
                    json!(texts.iter().map(|t| sorted.iter().position(|x| x == t).unwrap()).collect::<Vec<_>>())
                }
                other => panic!("asked {other}"),
            };
            answers.insert(n["key"].as_str().unwrap().into(), a);
        }
    }
    panic!("{op}: still asking");
}

fn setup() -> Rig {
    let r = rig();
    r.now.store(T0, Ordering::SeqCst);
    let h = json!([
        { "id": S, "template": "family", "founderId": F, "members": [{ "deviceId": F, "role": "founder" }, { "deviceId": K, "role": "Kind" }] },
        { "id": S2, "founderId": X, "members": [{ "deviceId": X, "role": "founder" }, { "deviceId": K, "role": "guest" }] },
    ]);
    r.raw("aregoland_spaces", &json!(h.to_string()));
    r
}

/// A synced template's forged fields are cleaned: no extra field travels, no wrong type stays.
#[test]
fn a_forged_template_is_cleaned() {
    let mut r = setup();
    let forged = json!([{ "id": { "x": 1 }, "spaceId": S2, "name": ["a", "b"], "description": 5, "isAdmin": true,
        "items": [{ "title": { "evil": 1 }, "description": "   ", "relativeDueDays": "9", "defaultAssigneeRole": 7, "defaultRewardPoints": 1e308, "script": "x" }],
        "createdAt": null, "createdBy": null }]);
    call(&mut r.m, "replaceTemplates", json!({ "spaceId": S, "templates": forged }), true).unwrap();
    let t = &call(&mut r.m, "loadTemplatesForSpace", json!({ "spaceId": S }), false).unwrap()[0];
    let keys: Vec<&String> = t.as_object().unwrap().keys().collect();
    assert!(!keys.iter().any(|k| *k == "isAdmin"), "{t}");
    assert_eq!((t["id"].clone(), t["name"].clone(), t.get("description").cloned()), (json!("[object Object]"), json!("a,b"), None));
    let item = &t["items"][0];
    assert_eq!(item["title"], json!("[object Object]"));
    assert!(item.get("script").is_none() && item.get("description").is_none() && item.get("relativeDueDays").is_none() && item.get("defaultAssigneeRole").is_none(), "{item}");
    // The forged house id stays a text, it does not move the template to another house.
    assert_eq!(t["spaceId"], json!(S2));
    assert!(call(&mut r.m, "loadTemplatesForSpace", json!({ "spaceId": S2 }), false).unwrap().as_array().unwrap().is_empty());
}

/// Applying a template twice makes its tasks twice — each with its own drawn id, none overwritten.
#[test]
fn a_repeated_apply_adds_never_overwrites() {
    let mut r = setup();
    let tpl = json!([{ "id": "w", "items": [{ "title": "Müll", "defaultAssigneeRole": "Kind", "defaultRewardPoints": 3 }] }]);
    r.raw(&format!("aregoland_room_task_templates_{S}"), &json!(tpl.to_string()));
    for _ in 0..2 {
        let out = call(&mut r.m, "instantiateTemplate", json!({ "spaceId": S, "templateId": "w", "options": { "anchorDate": "2026-10-21", "createdBy": F }, "child": false }), true).unwrap();
        assert_eq!(out["count"], json!(1));
    }
    let tasks: Value = serde_json::from_str(&r.committed(&format!("aregoland_room_tasks_{S}")).unwrap()).unwrap();
    assert_eq!(tasks.as_array().unwrap().len(), 2);
    assert_eq!(tasks[0]["assignedTo"], json!([K]));
    assert_eq!(tasks[0]["rewardPoints"], json!(3));
    // A role nobody holds and an override naming a stranger assign exactly that.
    let out = call(&mut r.m, "instantiateTemplate", json!({ "spaceId": S, "templateId": "w", "options": { "anchorDate": "2026-10-21", "createdBy": F, "assigneeOverrides": { "0": [X, X] } }, "child": false }), true).unwrap();
    assert_eq!(out["tasks"][0]["assignedTo"], json!([X]));
}

/// The aggregator shows only my open tasks, and my child's only where we share a house.
#[test]
fn foreign_houses_stay_out() {
    let mut r = setup();
    let task = |id: &str, sp: &str, who: &str| json!({ "id": id, "spaceId": sp, "title": id, "assignedTo": [who], "status": "open", "createdAt": "2026-10-21T00:00:00.000Z" });
    r.raw(&format!("aregoland_room_tasks_{S}"), &json!(json!([task("a", S, K), task("b", S, F)]).to_string()));
    r.raw(&format!("aregoland_room_tasks_{S2}"), &json!(json!([task("c", S2, K)]).to_string()));
    // A house I am not in, holding a task assigned to me.
    r.raw("aregoland_room_tasks_space-x", &json!(json!([task("x", "space-x", F)]).to_string()));
    let mine = call(&mut r.m, "loadMyAssignedRoomTasks", json!({ "myId": F }), false).unwrap();
    let ids: Vec<&str> = mine.as_array().unwrap().iter().map(|e| e["task"]["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["b"]);
    // My child K is in S (with me) and in S2 (without me): only S's task shows.
    let kids = call(&mut r.m, "loadChildrenAssignedRoomTasks", json!({ "myId": F, "children": [{ "childId": K }] }), false).unwrap();
    let ids: Vec<&str> = kids[0]["items"].as_array().unwrap().iter().map(|e| e["task"]["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["a"]);
    // A "child" that is me shows nothing.
    let me = call(&mut r.m, "loadChildrenAssignedRoomTasks", json!({ "myId": F, "children": [{ "childId": F }] }), false).unwrap();
    assert_eq!(me, json!([]));
}

/// Five thousand templates, two thousand items and twenty thousand tasks stay bounded.
#[test]
fn over_long_input_is_bounded() {
    let mut r = setup();
    let many: Vec<Value> = (0..5000).map(|i| json!({ "id": format!("t-{i}"), "spaceId": S, "name": "x".repeat(200), "items": [{ "title": "i" }] })).collect();
    let t = Instant::now();
    call(&mut r.m, "replaceTemplates", json!({ "spaceId": S, "templates": many }), true).unwrap();
    assert_eq!(call(&mut r.m, "loadTemplatesForSpace", json!({ "spaceId": S }), false).unwrap().as_array().unwrap().len(), 5000);
    let items: Vec<Value> = (0..2000).map(|i| json!({ "title": format!("i-{i}"), "relativeDueDays": i })).collect();
    r.raw(&format!("aregoland_room_task_templates_{S2}"), &json!(json!([{ "id": "big", "items": items }]).to_string()));
    let out = call(&mut r.m, "instantiateTemplate", json!({ "spaceId": S2, "templateId": "big", "options": { "anchorDate": "2026-10-21", "createdBy": X }, "child": false }), true).unwrap();
    assert_eq!(out["count"], json!(2000));
    let tasks: Vec<Value> = (0..20_000).map(|i| json!({ "id": format!("k-{i}"), "assignedTo": [K], "status": "open", "dueDate": format!("2026-{:02}-{:02}", i % 12 + 1, i % 28 + 1), "createdAt": "2026-01-01T00:00:00.000Z" })).collect();
    r.raw(&format!("aregoland_room_tasks_{S}"), &json!(Value::Array(tasks).to_string()));
    let mine = call(&mut r.m, "loadMyAssignedRoomTasks", json!({ "myId": K }), false).unwrap();
    assert_eq!(mine.as_array().unwrap().len(), 20_000);
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}
