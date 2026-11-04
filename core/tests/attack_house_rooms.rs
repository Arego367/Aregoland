//! Attacks on a house's rooms (4013a, `core/src/cards/house/sync/rooms.rs`):
//! the rooms list comes from other members' syncs, so a forged one can carry
//! a cycle, a self loop, a parent in another house, a duplicate id, or a chain
//! thousands deep. None of them may hang a walk, give a hidden room's sight
//! to someone, or let a room hang under a parent of another house.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, op: &str, args: Value) -> Result<Value, CoreError> {
    let mut q = serde_json::Map::new();
    q.insert("q".into(), json!(op));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    m.query(Card::House, json!({ "sync": q }))
}

fn val(r: Result<Value, CoreError>) -> Value {
    match r.unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

/// A forged cycle ends every walk, and neither member of it may take the
/// other as its parent.
#[test]
fn a_cycle_ends_every_walk() {
    let m = model();
    let rooms = json!([
        { "id": "a", "spaceId": "s", "parentRoomId": "c", "memberIds": ["x"] },
        { "id": "b", "spaceId": "s", "parentRoomId": "a", "memberIds": ["x"] },
        { "id": "c", "spaceId": "s", "parentRoomId": "b", "memberIds": ["x"] },
    ]);
    assert_eq!(val(ask(&m, "getRoomAncestors", json!({ "rooms": rooms, "roomId": "a" }))), json!([2, 1]));
    assert_eq!(val(ask(&m, "getRoomDescendants", json!({ "rooms": rooms, "roomId": "a" }))), json!([1, 2]));
    assert_eq!(val(ask(&m, "validateRoomParent", json!({ "rooms": rooms, "spaceId": "s", "roomId": "a", "parentRoomId": "b" }))), json!("cycle"));
    assert_eq!(val(ask(&m, "validateRoomParent", json!({ "rooms": rooms, "spaceId": "s", "roomId": "a", "parentRoomId": "a" }))), json!("self_parent"));
    assert_eq!(val(ask(&m, "getRoomPrivacyMaskIntersection", json!({ "rooms": rooms, "roomId": "b" }))), json!(["x"]));
}

/// A parent of another house is refused, even with the same id as one here.
#[test]
fn a_foreign_parent_is_refused() {
    let m = model();
    let rooms = json!([
        { "id": "p", "spaceId": "fremd", "memberIds": ["x"] },
        { "id": "p", "spaceId": "s", "memberIds": ["x"] },
    ]);
    // The first room of that id decides — the foreign one.
    assert_eq!(val(ask(&m, "validateRoomParent", json!({ "rooms": rooms, "spaceId": "s", "roomId": "neu", "parentRoomId": "p" }))), json!("cross_space"));
    assert_eq!(val(ask(&m, "validateRoomParent", json!({ "rooms": rooms, "spaceId": "s", "roomId": "neu", "parentRoomId": "weg" }))), json!("unknown_parent"));
}

/// A member a parent leaves out does not see the sub-room, even when the
/// sub-room's own mask lists it; a role opens only its own level.
#[test]
fn a_parent_mask_cannot_be_bypassed() {
    let m = model();
    let rooms = json!([
        { "id": "top", "spaceId": "s", "memberIds": ["a"] },
        { "id": "sub", "spaceId": "s", "parentRoomId": "top", "memberIds": ["a", "intruder"], "visibleRoles": ["guest"] },
    ]);
    let members = json!([{ "deviceId": "a" }, { "deviceId": "intruder", "roles": ["guest"] }]);
    for (at, dev, want) in [(1, "intruder", false), (1, "a", true), (0, "intruder", false)] {
        let got = ask(&m, "canAccessRoom", json!({ "rooms": rooms, "at": at, "deviceId": dev, "members": members })).unwrap();
        assert_eq!(got, json!(want), "{at} {dev}");
    }
    // A copy of the room that names the intruder its moderator: only the copy says so.
    let forged = json!({ "id": "sub", "moderatorId": "intruder" });
    assert_eq!(ask(&m, "canAccessRoom", json!({ "rooms": rooms, "room": forged, "deviceId": "intruder", "members": members })).unwrap(), json!(true));
    let plain = json!({ "id": "sub" });
    assert_eq!(ask(&m, "canAccessRoom", json!({ "rooms": rooms, "room": plain, "deviceId": "intruder", "members": members })).unwrap(), json!(false));
}

/// A chain thousands deep is walked without recursion, in bounded time.
#[test]
fn an_over_long_chain_is_walked_in_bounded_time() {
    let m = model();
    let n = 20_000;
    let mut rooms = Vec::with_capacity(n);
    for i in 0..n {
        let mut r = json!({ "id": format!("r{i}"), "spaceId": "s", "memberIds": ["x"] });
        if i > 0 {
            r["parentRoomId"] = json!(format!("r{}", i - 1));
        }
        rooms.push(r);
    }
    let rooms = Value::Array(rooms);
    let t = Instant::now();
    let up = val(ask(&m, "getRoomAncestors", json!({ "rooms": rooms, "roomId": format!("r{}", n - 1) })));
    assert_eq!(up.as_array().unwrap().len(), n - 1);
    let down = val(ask(&m, "getRoomDescendants", json!({ "rooms": rooms, "roomId": "r0" })));
    assert_eq!(down.as_array().unwrap().len(), n - 1);
    let mask = val(ask(&m, "getRoomPrivacyMaskIntersection", json!({ "rooms": rooms, "roomId": format!("r{}", n - 1) })));
    assert_eq!(mask, json!(["x"]));
    assert_eq!(val(ask(&m, "validateRoomParent", json!({ "rooms": rooms, "spaceId": "s", "roomId": "r0", "parentRoomId": format!("r{}", n - 1) }))), json!("cycle"));
    let took = t.elapsed();
    assert!(took < Duration::from_secs(10), "took {took:?}");
}

/// Input the web could not read is refused as the TypeError it threw, never
/// half-read.
#[test]
fn unreadable_input_is_refused() {
    let m = model();
    for rooms in [json!(null), json!("r-a"), json!(5), json!({}), json!([null])] {
        let e = ask(&m, "getRoomAncestors", json!({ "rooms": rooms, "roomId": "k" }));
        assert!(matches!(e, Err(CoreError::Refused("people-type-error"))), "{rooms}: {e:?}");
    }
    let e = ask(&m, "memberRoomIdsOf", json!({ "members": 5, "myDeviceId": "me" }));
    assert!(matches!(e, Err(CoreError::Refused("people-type-error"))), "{e:?}");
}
