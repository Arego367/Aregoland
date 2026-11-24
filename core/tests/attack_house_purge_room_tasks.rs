//! Attacks on card 6's purge follow-ups and room-task rules (5202g,
//! `core/src/cards/house/room_flow.rs`): a purge that forgets a store or the
//! marker, a stub that still carries the task, a photo from a member who may
//! not create tasks, a container id that reads into another house, a due date
//! the browser would read otherwise, an own id taken from a profile without
//! its keys.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    let store = Arc::new(MemoryStore::default());
    let house = json!({ "id": "h", "founderId": "f", "members": [
        { "deviceId": "f", "role": "founder", "roles": ["founder"] }, { "deviceId": "a", "role": "admin", "roles": ["admin"] },
        { "deviceId": "m", "role": "member", "roles": ["member"] },
    ] });
    store.put(&LocalKey::known("aregoland_spaces").unwrap(), json!([house]).to_string().as_bytes()).unwrap();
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

#[test]
fn a_purge_clears_every_pot_and_keeps_the_marker_unless_told() {
    let m = model();
    let p = roles(&m, "purgeAfter", json!({}));
    assert_eq!(p["markDeleted"], json!(true));
    assert_eq!(p["after"].as_array().unwrap().len(), 11);
    assert_eq!(p["after"][8], json!("mlsRecords"));
    assert_eq!(roles(&m, "purgeAfter", json!({ "keepDeletedMarker": false }))["markDeleted"], json!(false));
    assert_eq!(roles(&m, "purgeAfter", json!({ "keepDeletedMarker": 0 }))["markDeleted"], json!(true), "only `false` itself drops the marker");
    let recs = roles(&m, "purgeMlsRecords", json!({ "records": [{ "spaceId": "h", "registrationId": 1 }, { "spaceId": "x", "registrationId": 2 }, {}], "spaceId": "h" }));
    assert_eq!(recs, json!([{ "spaceId": "h", "registrationId": 1 }]));
}

#[test]
fn a_stub_carries_nothing_of_the_task() {
    let m = model();
    let t = json!({ "id": "t", "title": "Geheim", "description": "d", "reminders": [1], "priority": "high", "color": "red", "proofAttachment": { "id": "p" }, "status": "open" });
    let stub = roles(&m, "roomTaskSentCopy", json!({ "task": t, "hide": true, "strip": true }));
    assert_eq!(stub, json!({ "id": "t", "title": "", "status": "open" }));
    let stripped = roles(&m, "roomTaskSentCopy", json!({ "task": t, "hide": false, "strip": true }));
    assert!(stripped.get("proofAttachment").is_none());
    assert_eq!(stripped["title"], json!("Geheim"));
}

#[test]
fn photos_only_from_the_creator_and_those_who_may_create() {
    let m = model();
    let senders = roles(&m, "roomTaskPhotoSenders", json!({ "spaceId": "h", "task": { "createdBy": "m", "assignedTo": [] } }));
    assert_eq!(senders, json!(["m", "f", "a"]));
    let senders = roles(&m, "roomTaskPhotoSenders", json!({ "spaceId": "h", "task": { "createdBy": "a", "assignedTo": ["m"] } }));
    assert_eq!(senders, json!(["a", "f"]), "the assignee is no sender by being assigned");
}

#[test]
fn a_container_id_never_reads_into_another_house() {
    let m = model();
    for id in ["room~h~t~x", "room~~t", "room~h~", "Room~h~t", "room~h"] {
        assert_eq!(roles(&m, "parseRoomTaskPhotoContainer", json!({ "id": id })), Value::Null, "{id}");
    }
    assert_eq!(roles(&m, "parseRoomTaskPhotoContainer", json!({ "id": 5 })), Value::Null);
}

#[test]
fn due_dates_as_the_browser_reads_them() {
    let m = model();
    let due = |a: &str, d: Value| roles(&m, "roomTaskDueDate", json!({ "anchor": a, "days": d }));
    assert_eq!(due("2026-02-30", json!(0)), json!("2026-03-02"));
    assert_eq!(due("2024-02-29", json!(365)), json!("2025-02-28"));
    assert_eq!(due("1999-12-31", json!(1)), json!("2000-01-01"));
    assert_eq!(due("2026-01-05", json!(-0.5)), json!("2026-01-04"), "floor, not truncate");
    assert_eq!(due("2026-01-05 ", json!(1)), Value::Null);
    assert_eq!(due("-000000-01-01", json!(1)), Value::Null);
    assert_eq!(due("2026-01-05", json!("1")), Value::Null, "the days must be a number");
}

#[test]
fn the_own_id_is_a_profiles_only_with_its_keys() {
    let m = model();
    let own = |b: Value, a: Value, d: Value| roles(&m, "houseOwnId", json!({ "bound": b, "active": a, "boundDevice": d, "pageId": "page" }));
    assert_eq!(own(json!("p"), Value::Null, json!("pd")), json!("pd"));
    assert_eq!(own(json!("p"), Value::Null, Value::Null), json!("page"));
    assert_eq!(own(json!("p"), json!("p"), json!("pd")), json!("page"), "the active identity is the page");
    assert_eq!(own(Value::Null, Value::Null, json!("pd")), json!("page"));
    assert_eq!(roles(&m, "roomTaskAttachmentCap", json!({})), json!(104857600));
}
