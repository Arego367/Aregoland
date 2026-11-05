//! Attacks on a room task's attachment record (4013d,
//! `core/src/cards/house/room_attachments.rs`): the record arrives inside a
//! task from any member, so it may point at another house's storage, climb
//! out of its folder, claim an active type, carry fields kilobytes long or
//! thousands of extra ones. None of it may be kept as a record of this house,
//! and no type it claims may render as anything but a whitelisted file.

use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const S: &str = "space-a";

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, op: &str, args: Value) -> Result<Value, CoreError> {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    m.query(Card::House, json!({ "roles": q })).map(|v| match v {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    })
}

fn ok() -> Value {
    json!({ "id": "att-1", "s3Key": format!("room-task-attachments/{S}/att-1"), "mimeType": "image/jpeg", "size": 10,
        "keyB64": "a2V5", "ivB64": "aXY=", "fileName": "f.jpg", "uploadedBy": "u", "uploadedAt": "t", "provider": "nest" })
}

fn with(k: &str, v: Value) -> Value {
    let mut r = ok();
    r[k] = v;
    r
}

fn kept(m: &AppModel, raw: Value, space: &str) -> Value {
    ask(m, "sanitizeIncomingRoomTaskAttachment", json!({ "raw": raw, "spaceId": space })).unwrap()
}

/// A storage key that leaves this house's folder is refused.
#[test]
fn a_forged_storage_key_is_refused() {
    let m = model();
    assert!(kept(&m, ok(), S).is_object());
    for key in [
        "room-task-attachments/space-b/att-1".to_string(),
        format!("room-task-attachments/{S}/../space-b"),
        format!("room-task-attachments/{S}/att-1/more"),
        format!("room-task-attachments/{S}/att%2F1"),
        format!("room-task-attachments/{S}/"),
        format!("/room-task-attachments/{S}/att-1"),
        format!("room-task-attachments//{S}/att-1"),
        format!("rооm-task-attachments/{S}/att-1"), // Cyrillic о
        format!("room-task-attachments/{S}/att-1\u{0}"),
        format!("room-task-attachments/{S}/att-1 "),
    ] {
        assert_eq!(kept(&m, with("s3Key", json!(key)), S), Value::Null, "{key}");
    }
    // A house id that itself holds a slash cannot be addressed at all.
    assert_eq!(kept(&m, with("s3Key", json!("room-task-attachments/a/b/att-1")), "a/b"), Value::Null);
    // No house, or a house that is no text.
    for space in [json!(""), json!(null), json!(5)] {
        let e = ask(&m, "sanitizeIncomingRoomTaskAttachment", json!({ "raw": ok(), "spaceId": space })).unwrap();
        assert_eq!(e, Value::Null, "{space}");
    }
}

/// A type that is not on the whitelist is refused, and never renders as itself.
#[test]
fn an_active_type_never_renders() {
    let m = model();
    for mime in ["image/svg+xml", "text/html", "application/javascript", "IMAGE/JPEG", "image/jpeg; charset=x", "image/jpeg\u{0}", " image/png", "image/*", ""] {
        assert_eq!(kept(&m, with("mimeType", json!(mime)), S), Value::Null, "{mime}");
        assert_eq!(ask(&m, "safeAttachmentMimeType", json!({ "mime": mime })).unwrap(), json!("application/octet-stream"), "{mime}");
        assert_eq!(ask(&m, "isImageAttachment", json!({ "attachment": { "mimeType": mime } })).unwrap(), json!(false), "{mime}");
    }
}

/// Over-long fields: the required ones refuse, the optional ones are emptied or dropped.
#[test]
fn over_long_fields_are_bounded() {
    let m = model();
    let big = "x".repeat(64 * 1024);
    for k in ["id", "s3Key", "mimeType", "keyB64", "ivB64"] {
        assert_eq!(kept(&m, with(k, json!(big)), S), Value::Null, "{k}");
    }
    let r = kept(&m, json!({ "id": "att-1", "s3Key": format!("room-task-attachments/{S}/att-1"), "mimeType": "image/png", "size": 1,
        "keyB64": "k", "ivB64": "i", "fileName": big, "uploadedBy": big, "uploadedAt": big, "provider": big, "folderId": big }), S);
    assert_eq!((r["fileName"].clone(), r["uploadedBy"].clone(), r["uploadedAt"].clone()), (json!(""), json!(""), json!("")));
    assert!(r.get("provider").is_none() && r.get("folderId").is_none(), "{r}");
    for size in [json!(0), json!(-1), json!("10"), json!(null), json!([10])] {
        assert_eq!(kept(&m, with("size", size.clone()), S), Value::Null, "{size}");
    }
}

/// Ten thousand extra fields: none travels on, in bounded time.
#[test]
fn extra_fields_do_not_travel() {
    let m = model();
    let mut r = ok();
    for i in 0..10_000 {
        r[format!("x{i}")] = json!("payload");
    }
    r["__proto__"] = json!({ "admin": true });
    let t = Instant::now();
    let out = kept(&m, r, S);
    assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
    let keys: Vec<&String> = out.as_object().unwrap().keys().collect();
    // The ten fields of the fixture (it carries no folder id).
    assert_eq!(keys.len(), 10, "{keys:?}");
    assert!(out.get("x0").is_none() && out.get("__proto__").is_none());
}

/// A cleaned record checked again — a thousand times — stays the same record.
#[test]
fn a_cleaned_record_is_a_fixed_point() {
    let m = model();
    let first = kept(&m, with("extra", json!("weg")), S);
    let mut r = first.clone();
    for _ in 0..1000 {
        r = kept(&m, r, S);
    }
    assert_eq!(r, first);
}

/// A task of this house that carries another house's record is refused whole.
#[test]
fn a_foreign_record_takes_its_task_down() {
    use aregoland_core::store::MemoryStore as M;
    let store = Arc::new(M::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_793_000_000_000) };
    let mut m = AppModel::new(cx);
    let spaces = json!([{ "id": S, "founderId": "f", "members": [{ "deviceId": "f", "role": "founder" }] }]).to_string();
    let key = aregoland_core::doors::LocalKey::known("aregoland_spaces").unwrap();
    aregoland_core::store::Store::put(&*store, &key, spaces.as_bytes()).unwrap();
    let task = |att: Value| json!({ "id": "t-1", "spaceId": S, "title": "x", "assignedTo": [], "status": "open", "createdBy": "f",
        "createdAt": "2026-11-05T00:00:00.000Z", "updatedAt": "2026-11-05T00:00:00.000Z", "proofAttachment": att });
    let apply = |m: &mut AppModel, raw: Value| {
        let mut q = Map::new();
        q.insert("op".into(), json!("applyIncomingRoomTask"));
        q.insert("clock".into(), json!("1793000000000"));
        q.insert("answers".into(), json!({}));
        q.insert("spaceId".into(), json!(json!(S).to_string()));
        q.insert("raw".into(), json!(raw.to_string()));
        q.insert("senderId".into(), json!("\"f\""));
        m.act(Card::House, json!({ "roles": q })).unwrap()
    };
    let foreign = with("s3Key", json!("room-task-attachments/space-b/att-1"));
    assert_eq!(apply(&mut m, task(foreign)), json!("false"));
    assert_eq!(apply(&mut m, task(ok())), json!("true"));
}
