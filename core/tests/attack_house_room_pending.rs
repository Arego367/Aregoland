//! Attacks on the pending queues per pair line (4013e,
//! `core/src/cards/house/room_pending.rs`): packets arrive over a line from a
//! peer who may not (or no longer) be a member, name another house, or come
//! without a sender; queues are replayed, crossed between lines and houses,
//! and grown to thousands of entries. No packet may be taken in from a
//! non-member, no queue may lose an item of another line, house or group,
//! and nothing may hang.

mod people_rig;

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const S: &str = "space-a";
const S2: &str = "space-b";
const F: &str = "f1f1f1f1f1f1f1f1f1f1f1f1";
const L: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const X: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const R1: &str = "line-1";
const R2: &str = "line-2";
const T0: i64 = 1_793_000_000_000;

/// One op; the web answers: I am `me` in every house, no entry has a deadline.
fn call(m: &mut AppModel, op: &str, args: Value, write: bool, me: Option<&str>) -> Result<Value, CoreError> {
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
            let a = match n["fn"].as_str().unwrap() {
                "hausDevice" => me.map_or(Value::Null, |d| json!(d)),
                "triesUntil" => Value::Null,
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
        { "id": S, "founderId": F, "members": [{ "deviceId": F, "role": "founder" }, { "deviceId": L, "role": "Lehrer" }] },
        { "id": S2, "founderId": X, "members": [{ "deviceId": X, "role": "founder" }, { "deviceId": F, "role": "guest" }] },
    ]);
    r.raw("aregoland_spaces", &json!(h.to_string()));
    r
}

fn task(id: &str, space: &str, by: &str) -> Value {
    json!({ "id": id, "spaceId": space, "title": "T", "assignedTo": [], "status": "open", "createdBy": by,
        "createdAt": "2026-10-29T00:00:00.000Z", "updatedAt": "2026-10-29T00:00:01.000Z" })
}

fn upsert(r: &mut Rig, space: &str, t: Value, sender: Value, me: Option<&str>) -> Value {
    call(&mut r.m, "handleRoomTaskUpsert", json!({ "msg": { "_t": "room_task_upsert", "spaceId": space, "task": t }, "sender": sender }), true, me).unwrap()
}

/// A packet from a non-member, without a sender, or to a house I am not in, is refused.
#[test]
fn a_forged_sender_is_refused() {
    let mut r = setup();
    assert_eq!(upsert(&mut r, S, task("t-x", S, X), json!(X), Some(L)), json!(false), "a stranger");
    assert_eq!(upsert(&mut r, S, task("t-n", S, F), Value::Null, Some(L)), json!(false), "no sender");
    assert_eq!(upsert(&mut r, S, task("t-e", S, F), json!(""), Some(L)), json!(false), "an empty sender");
    assert_eq!(upsert(&mut r, S, task("t-m", S, F), json!(F), None), json!(false), "I have no device here");
    assert_eq!(upsert(&mut r, S, task("t-o", S, F), json!(F), Some(X)), json!(false), "I am no member");
    // The founder of S2 sends into S2, where I (L) am no member.
    assert_eq!(upsert(&mut r, S2, task("t-b", S2, X), json!(X), Some(L)), json!(false), "another house");
    for bad in [json!(null), json!("x"), json!([]), json!({ "spaceId": 5 })] {
        let out = call(&mut r.m, "handleRoomTaskUpsert", json!({ "msg": bad, "sender": F }), true, Some(L)).unwrap();
        assert_eq!(out, json!(false), "{bad}");
    }
    assert_eq!(upsert(&mut r, S, task("t-ok", S, F), json!(F), Some(L)), json!(true));
    let tasks: Value = serde_json::from_str(&r.committed(&format!("aregoland_room_tasks_{S}")).unwrap()).unwrap();
    assert_eq!(tasks.as_array().unwrap().len(), 1);
}

/// The same item queued a hundred times is one entry; a removal reaches only its line and its house.
#[test]
fn queues_stay_apart() {
    let mut r = setup();
    let up = |space: &str, id: &str| json!({ "kind": "room_task_upsert", "spaceId": space, "taskId": id, "msg": { "_t": "room_task_upsert", "spaceId": space, "task": task(id, space, F) } });
    for _ in 0..100 {
        assert_eq!(call(&mut r.m, "addRoomTaskPending", json!({ "roomId": R1, "item": up(S, "t-1") }), true, None).unwrap(), json!(true));
    }
    call(&mut r.m, "addRoomTaskPending", json!({ "roomId": R1, "item": up(S2, "t-1") }), true, None).unwrap();
    call(&mut r.m, "addRoomTaskPending", json!({ "roomId": R2, "item": up(S, "t-1") }), true, None).unwrap();
    let rm = json!({ "kind": "room_task_remove", "spaceId": S, "taskId": "t-1", "msg": { "_t": "room_task_remove", "spaceId": S, "taskId": "t-1" } });
    call(&mut r.m, "addRoomTaskPending", json!({ "roomId": R1, "item": rm }), true, None).unwrap();
    let q1 = call(&mut r.m, "loadRoomTaskPending", json!({ "roomId": R1 }), false, None).unwrap();
    let q2 = call(&mut r.m, "loadRoomTaskPending", json!({ "roomId": R2 }), false, None).unwrap();
    let kinds: Vec<(Value, Value)> = q1.as_array().unwrap().iter().map(|q| (q["kind"].clone(), q["spaceId"].clone())).collect();
    assert_eq!(kinds, vec![(json!("room_task_upsert"), json!(S2)), (json!("room_task_remove"), json!(S))]);
    assert_eq!(q2.as_array().unwrap().len(), 1);
    // A removal sent with another message keeps the queued one.
    call(&mut r.m, "removeRoomTaskPending", json!({ "roomId": R2, "kind": "room_task_upsert", "key": format!("{S}:t-1"), "msg": { "forged": true } }), true, None).unwrap();
    assert_eq!(call(&mut r.m, "loadRoomTaskPending", json!({ "roomId": R2 }), false, None).unwrap().as_array().unwrap().len(), 1);
}

/// A group clear and a fresher event reach only their group (4348: the
/// queue is the web's list from the pot; the core answers the list to lay).
#[test]
fn group_events_stay_in_their_group() {
    let mut r = setup();
    let item = |key: &str, evt: Value| json!({ "key": key, "evt": evt });
    let mut q = json!([]);
    let add = |r: &mut Rig, q: &mut Value, evt: Value, key: &str| {
        *q = call(&mut r.m, "groupEventsParked", json!({ "queue": q.clone(), "peer": L, "evt": evt.clone(), "item": item(key, evt) }), false, None).unwrap();
    };
    add(&mut r, &mut q, json!({ "action": "meta_updated", "groupId": "g-1" }), "meta:g-1");
    add(&mut r, &mut q, json!({ "action": "meta_updated", "groupId": "g-2" }), "meta:g-2");
    for _ in 0..50 {
        add(&mut r, &mut q, json!({ "action": "left", "groupId": "g-1" }), "left:g-1");
    }
    // Announcing g-1 supersedes g-1's history, never g-2's.
    add(&mut r, &mut q, json!({ "action": "group_announce", "groupId": "g-1", "members": [] }), "announce:g-1");
    let keys: Vec<&str> = q.as_array().unwrap().iter().map(|e| e["key"].as_str().unwrap()).collect();
    assert_eq!(keys, vec!["meta:g-2", "announce:g-1"]);
    let kept = call(&mut r.m, "groupEventsWithoutGroup", json!({ "queue": q, "groupId": "g-1" }), false, None).unwrap();
    assert_eq!(kept.as_array().unwrap().len(), 1);
    assert_eq!(kept[0]["key"], json!("meta:g-2"));
    // The rules write no store: nothing of the queue lies under a key.
    assert!(r.seen(&format!("aregoland_group_event_pending_{R1}")).is_none());
}

/// Five thousand queued items and an announcement naming ten thousand members stay bounded.
#[test]
fn over_long_queues_are_bounded() {
    let mut r = setup();
    let items: Vec<Value> = (0..5000).map(|i| json!({ "kind": "room_task_upsert", "spaceId": S, "taskId": format!("t-{i}"), "msg": { "n": i } })).collect();
    r.raw(&format!("aregoland_room_tasks_pending_{R1}"), &json!(Value::Array(items).to_string()));
    let t = Instant::now();
    let item = json!({ "kind": "room_task_remove", "spaceId": S, "taskId": "t-4999", "msg": {} });
    assert_eq!(call(&mut r.m, "addRoomTaskPending", json!({ "roomId": R1, "item": item }), true, None).unwrap(), json!(true));
    assert_eq!(call(&mut r.m, "loadRoomTaskPending", json!({ "roomId": R1 }), false, None).unwrap().as_array().unwrap().len(), 5000);
    let events: Vec<Value> = (0..5000).map(|i| json!({ "key": format!("member_removed:g:m{i}"), "evt": { "action": "member_removed", "groupId": "g", "memberDeviceId": format!("m{i}") } })).collect();
    let members: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("m{i}") })).collect();
    let evt = json!({ "action": "group_announce", "groupId": "g", "members": members });
    let q2 = call(&mut r.m, "groupEventsParked", json!({ "queue": events, "peer": L, "evt": evt, "item": { "key": "announce:g", "evt": { "action": "group_announce", "groupId": "g" } } }), false, None).unwrap();
    assert_eq!(q2.as_array().unwrap().last().unwrap()["key"], json!("announce:g"));
    let state = call(&mut r.m, "groupEventsState", json!({ "groupId": "g", "action": "group_announce", "now": T0, "queues": [[], q2] }), false, None).unwrap();
    assert_eq!(state, json!("trying"));
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}
