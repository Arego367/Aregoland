//! Attacks on the org tree (4459b, `buildOrgTree` in
//! `core/src/cards/house/sync/rooms.rs`): who sees which room of a house's
//! organisation chart and whose member list — a stranger, a guest posing with
//! a look-alike role, a device claiming to be carried by a member, a room that
//! names itself its own parent, a hidden parent with an open child. Each
//! asserts the safe outcome.

mod house_sync_rig;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

const FOUNDER: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ADMIN: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const TEACHER: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const GUEST: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const STRANGER: &str = "9999999999999999999999ff";

fn members() -> Value {
    json!([
        { "deviceId": FOUNDER, "role": "founder", "roles": ["founder"] },
        { "deviceId": ADMIN, "role": "admin", "roles": ["admin"] },
        { "deviceId": TEACHER, "role": "Lehrer", "roles": ["Lehrer"] },
        // A guest who named himself like the admin in his role list only.
        { "deviceId": GUEST, "role": "guest", "roles": ["admin"] },
    ])
}

fn tree(rooms: &Value, viewer: &str, members: &Value) -> Value {
    let mut m = Map::new();
    m.insert("rooms".into(), Value::String(rooms.to_string()));
    m.insert("viewerDeviceId".into(), Value::String(json!(viewer).to_string()));
    m.insert("spaceMembers".into(), Value::String(members.to_string()));
    m.insert("founderId".into(), Value::String(json!(FOUNDER).to_string()));
    match ask(&rig(), &json!({}), "buildOrgTree", m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{v}"),
    }
}

/// Every place the tree names, depth first.
fn places(nodes: &Value) -> Vec<u64> {
    let mut out = Vec::new();
    for n in nodes.as_array().unwrap() {
        out.push(n["at"].as_u64().unwrap());
        out.extend(places(&n["children"]));
    }
    out
}

fn school() -> Value {
    json!([
        { "id": "open", "memberIds": [TEACHER, GUEST] },
        { "id": "staff", "orgVisibility": "none", "memberIds": [TEACHER] },
        { "id": "staff-sub", "parentRoomId": "staff", "memberIds": [TEACHER, GUEST] },
        { "id": "class", "orgVisibility": "room_members", "memberIds": [TEACHER] },
        { "id": "class-sub", "parentRoomId": "class", "orgVisibility": "room_members", "memberIds": [TEACHER, GUEST] },
    ])
}

/// A stranger sees nothing of the house — not even the open rooms.
#[test]
fn stranger_sees_nothing() {
    assert_eq!(places(&tree(&school(), STRANGER, &members())), Vec::<u64>::new());
    assert_eq!(places(&tree(&school(), "", &members())), Vec::<u64>::new());
}

/// A hidden room hides its subtree, even when the child itself would let the
/// viewer in; a child under a room-only parent the viewer may not enter stays
/// hidden too (the masks are cut along every parent).
#[test]
fn hidden_parent_hides_child() {
    let got = places(&tree(&school(), GUEST, &members()));
    assert_eq!(got, vec![0], "guest saw {got:?}");
}

/// `admin` in a guest's role list is no admin: only the `role` field makes
/// one (the web's `viewerRole === 'admin'`). The real admin sees all.
#[test]
fn role_list_is_no_admin() {
    assert!(!places(&tree(&school(), GUEST, &members())).contains(&1));
    assert_eq!(places(&tree(&school(), ADMIN, &members())), vec![0, 1, 2, 3, 4]);
}

/// A device seen as a member's sibling only through that member's checked
/// device list — a stranger's own list naming a member's device gains nothing.
#[test]
fn sibling_only_through_member_list() {
    let mut list = members().as_array().unwrap().clone();
    list[2] = json!({ "deviceId": TEACHER, "role": "Lehrer", "memberDevices": { "devices": [{ "deviceId": STRANGER }] } });
    let sib = tree(&school(), STRANGER, &Value::Array(list));
    assert_eq!(places(&sib), vec![0, 3, 4], "the carried device sees as its member");
    // The stranger lists the teacher as his device — he stays a stranger.
    let mut list = members().as_array().unwrap().clone();
    list.push(json!({ "deviceId": "x", "memberDevices": { "devices": [{ "deviceId": TEACHER }] } }));
    let got = tree(&school(), STRANGER, &Value::Array(list));
    assert_eq!(places(&got), Vec::<u64>::new());
}

/// The member list of a shown room stays closed to a member who may not
/// enter it.
#[test]
fn member_list_only_for_who_enters() {
    let rooms = json!([{ "id": "open", "memberIds": [TEACHER] }]);
    let got = tree(&rooms, GUEST, &members());
    assert_eq!(got[0]["showMembers"], json!(false));
    let got = tree(&rooms, TEACHER, &members());
    assert_eq!(got[0]["showMembers"], json!(true));
}

/// Broken trees end: a self parent, a loop of two; a chain fifty deep is walked whole (the answer nests two JSON levels a room, past serde_json's reading limit of 128 further down).
#[test]
fn broken_trees_end() {
    let rooms = json!([{ "id": "y", "parentRoomId": "y" }, { "id": "a", "parentRoomId": "b" }, { "id": "b", "parentRoomId": "a" }]);
    assert_eq!(places(&tree(&rooms, FOUNDER, &members())), Vec::<u64>::new());
    let mut chain = vec![json!({ "id": "r0" })];
    for i in 1..50 {
        chain.push(json!({ "id": format!("r{i}"), "parentRoomId": format!("r{}", i - 1) }));
    }
    assert_eq!(places(&tree(&Value::Array(chain), FOUNDER, &members())).len(), 50);
}

/// A legacy `all` is no opening to strangers.
#[test]
fn legacy_all_is_members_only() {
    let rooms = json!([{ "id": "old", "orgVisibility": "all" }]);
    assert_eq!(places(&tree(&rooms, STRANGER, &members())), Vec::<u64>::new());
    assert_eq!(places(&tree(&rooms, GUEST, &members())), vec![0]);
}
