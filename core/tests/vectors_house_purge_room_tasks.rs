//! Card 6's purge follow-ups and room-task rules (5202g,
//! `core/src/cards/house/room_flow.rs`) against the web app's vectors
//! (house-purge-room-tasks.json; writer
//! `scripts/native-shared/vectors/house-purge-room-tasks.ts`, written before
//! the five files ran them on the core). Replayed here: whether a purge left
//! the deleted marker, who may send a task's photos, who got the full task and
//! what every send carried, the photo container and its reading, the due
//! dates, the own id a house sees, and the attachment cap.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-5202g";
const T0: &str = "2026-10-01T09:00:00.000Z";

fn house(id: &str) -> Value {
    json!({ "id": id, "name": id, "founderId": "@F", "createdAt": T0, "channels": [], "rooms": [], "members": [
        { "deviceId": "@F", "role": "founder", "roles": ["founder"], "joinedAt": T0 },
        { "deviceId": "@A", "role": "admin", "roles": ["admin"], "joinedAt": T0 },
        { "deviceId": "@B", "role": "member", "roles": ["member"], "joinedAt": T0 },
        { "deviceId": "@C", "role": "member", "roles": ["member", "admin"], "joinedAt": T0 },
    ] })
}

fn model() -> AppModel {
    let store = Arc::new(MemoryStore::default());
    store.put(&LocalKey::known("aregoland_spaces").unwrap(), json!([house(S), house("space-5202g-other")]).to_string().as_bytes()).unwrap();
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

fn text(st: &Value, k: &str) -> Option<Value> {
    st.get(k).and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap())
}

fn task(t: &Value) -> Value {
    let mut o = json!({ "id": "task-1", "spaceId": S, "roomId": "room-1", "title": "Rasen mähen", "description": "Hinten", "reminders": [{ "at": 1 }], "priority": "high", "color": "red",
        "status": "open", "createdAt": T0, "updatedAt": T0 });
    for (k, v) in t.as_object().unwrap() {
        o[k] = v.clone();
    }
    o["createdBy"] = json!(format!("@{}", t["createdBy"].as_str().unwrap()));
    o["assignedTo"] = json!(t["assignedTo"].as_array().unwrap().iter().map(|x| json!(format!("@{}", x.as_str().unwrap()))).collect::<Vec<_>>());
    o
}

#[test]
fn house_purge_room_tasks_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-purge-room-tasks.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = model();
    let cap = roles(&m, "roomTaskAttachmentCap", json!({}));
    let mut n = 0;
    let (mut bound, mut active, mut device): (Value, Value, Value) = (Value::Null, Value::Null, Value::Null);
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let want = &rec["ret"];
            match st["op"].as_str().unwrap() {
                "purge" => {
                    let space = text(st, "space").unwrap_or(json!(S));
                    let mut a = json!({});
                    if let Some(k) = text(st, "keepDeletedMarker") {
                        a["keepDeletedMarker"] = k;
                    }
                    let plan = roles(&m, "purgeAfter", a);
                    let marker = rec["stores"]["aregoland_deleted_spaces"].as_str().is_some_and(|t| t.contains(S));
                    // An empty house id purges nothing (the web returns at once).
                    let expect = space != json!("") && plan["markDeleted"] == json!(true);
                    assert_eq!(marker, expect, "{st}");
                    n += 1;
                }
                "senders" => {
                    assert_eq!(&roles(&m, "roomTaskPhotoSenders", json!({ "spaceId": S, "task": task(&text(st, "task").unwrap()) })), want, "{st}");
                    n += 1;
                }
                "full" => {
                    assert_eq!(&roles(&m, "roomTaskFullRecipients", json!({ "spaceId": S, "task": task(&text(st, "task").unwrap()) })), want, "{st}");
                    n += 1;
                }
                "fanOut" => {
                    let t = task(&text(st, "task").unwrap());
                    let sends = roles(&m, "roomTaskFanOut", json!({ "spaceId": S, "task": t }));
                    let got: Vec<Value> = sends.as_array().unwrap().iter().map(|s| {
                        let hide = s["hide"] == json!(true);
                        let strip = s["strip"] == json!(true);
                        let copy = if hide || strip { roles(&m, "roomTaskSentCopy", json!({ "task": t, "hide": hide, "strip": strip })) } else { t.clone() };
                        json!({ "to": s["to"], "task": copy })
                    }).collect();
                    assert_eq!(json!(got), rec["sends"], "{st}");
                    n += 1;
                }
                "container" => {
                    assert_eq!(&roles(&m, "roomTaskPhotoContainer", json!({ "spaceId": text(st, "space").unwrap(), "taskId": text(st, "task").unwrap() })), want, "{st}");
                    n += 1;
                }
                "parse" => {
                    assert_eq!(&roles(&m, "parseRoomTaskPhotoContainer", json!({ "id": text(st, "id").unwrap() })), want, "{st}");
                    n += 1;
                }
                "due" => {
                    let days = text(st, "days").unwrap();
                    let days = if days == json!("Infinity") { Value::Null } else { days };
                    assert_eq!(&roles(&m, "roomTaskDueDate", json!({ "anchor": text(st, "anchor").unwrap(), "days": days })), want, "{st}");
                    n += 1;
                }
                "bind" => {
                    let profile = text(st, "profile").is_some();
                    let keys = text(st, "keys") != Some(json!(false));
                    bound = if profile || text(st, "active").is_some() { json!("profile-P") } else { Value::Null };
                    active = if text(st, "active").is_some() { json!("profile-P") } else { Value::Null };
                    device = if profile && keys { json!("@P") } else if text(st, "active").is_some() { device.clone() } else { Value::Null };
                }
                "ownId" => {
                    let here = text(st, "space").unwrap() == json!(S);
                    let id = roles(&m, "houseOwnId", json!({
                        "bound": if here { bound.clone() } else { Value::Null }, "active": active, "boundDevice": if here { device.clone() } else { Value::Null }, "pageId": "@F",
                    }));
                    assert_eq!(want["aggregator"], id, "{st}");
                    assert_eq!(want["tasks"], id, "{st}");
                    n += 1;
                }
                "encrypt" => {
                    let size = text(st, "size").unwrap().as_f64().unwrap();
                    if size > cap.as_f64().unwrap() {
                        assert_eq!(want["limit"], cap, "{st}");
                    } else {
                        assert_eq!(want, "encrypted", "{st}");
                    }
                    n += 1;
                }
                _ => {}
            }
        }
    }
    assert_eq!(n, 74);
}
