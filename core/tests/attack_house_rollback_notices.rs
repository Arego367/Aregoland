//! The stub-house rollback and the access notices under attack (4012h):
//! forged, replayed, foreign and over-long input — only a real stub (implicit
//! `true`, at most one member) goes, never a house that only looks like one;
//! a store with a broken entry is left whole and the run is tried again; the
//! marker holds a second run back; a notice speaks only about this device's
//! own member entry and only of a real change.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

const SPACES: &str = "aregoland_spaces";
const MARK: &str = "aregoland_group_to_space_rollback_v1_done";

fn rollback(r: &mut Rig) -> Value {
    let v = r.m.act(Card::House, json!({ "roles": { "op": "runGroupToSpaceRollbackOnce", "clock": "1000", "answers": {} } })).unwrap();
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

fn seed(r: &mut Rig, key: &str, v: Option<Value>) {
    r.common(&json!({ "op": "raw", "key": key, "value": v.map(|x| json!(x.to_string())).unwrap_or(Value::Null) }));
}

fn ids(r: &Rig) -> Vec<String> {
    let all: Value = serde_json::from_str(&r.committed(SPACES).unwrap()).unwrap();
    all.as_array().unwrap().iter().map(|h| h["id"].as_str().unwrap_or("?").to_string()).collect()
}

/// The notices for `me`, with every room question answered by `can`.
fn notices(old: Value, new: Value, me: &str, can: &dyn Fn(&Value) -> bool) -> Value {
    let r = rig();
    let mut answers = serde_json::Map::new();
    for _ in 0..1000 {
        let q = json!({ "roles": { "q": "computeAccessChangeNotices", "oldSpace": old.to_string(), "newSpace": new.to_string(), "myId": json!(me).to_string(), "clock": "0", "answers": answers } });
        let v = r.m.query(Card::House, q).unwrap();
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return serde_json::from_str(v.as_str().unwrap()).unwrap() };
        for n in need.as_array().unwrap() {
            let room: Value = serde_json::from_str(n["args"][1].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().into(), json!(can(&room)));
        }
    }
    panic!("still asking");
}

#[test]
fn only_a_real_stub_goes() {
    let mut r = rig();
    seed(&mut r, SPACES, Some(json!([
        { "id": "stub", "isImplicit": true, "members": [{ "deviceId": "me" }] },
        { "id": "looks-implicit", "isImplicit": "true" },
        { "id": "one", "isImplicit": 1, "members": [] },
        { "id": "two-members", "isImplicit": true, "members": [{ "deviceId": "a" }, { "deviceId": "b" }] },
        { "id": "plain" },
    ])));
    let out = rollback(&mut r);
    assert_eq!(out["removed"], json!(1));
    assert_eq!(ids(&r), ["looks-implicit", "one", "two-members", "plain"], "a forged look-alike is never taken for a stub");
}

#[test]
fn a_broken_store_is_left_whole_and_the_marker_holds_a_replay() {
    let mut r = rig();
    seed(&mut r, SPACES, Some(json!([{ "id": "stub", "isImplicit": true }, null])));
    assert_eq!(rollback(&mut r)["failed"], json!(true));
    assert!(r.committed(MARK).is_none(), "no marker: the next start tries again");
    assert!(r.committed(SPACES).unwrap().contains("stub"), "nothing removed from a store it could not read whole");
    seed(&mut r, SPACES, Some(json!([{ "id": "stub", "isImplicit": true }])));
    rollback(&mut r);
    seed(&mut r, SPACES, Some(json!([{ "id": "new-stub", "isImplicit": true }])));
    assert_eq!(rollback(&mut r)["changed"], json!(false), "a replay after the marker changes nothing");
    assert_eq!(ids(&r), ["new-stub"]);
}

#[test]
fn notices_speak_only_of_my_own_entry() {
    let m = |id: &str, roles: Value| json!({ "deviceId": id, "roles": roles });
    // Somebody else gains a role: nothing for me.
    let old = json!({ "members": [m("me", json!(["guest"])), m("other", json!(["guest"]))] });
    let new = json!({ "members": [m("me", json!(["guest"])), m("other", json!(["guest", "admin"]))] });
    assert_eq!(notices(old.clone(), new.clone(), "me", &|_| false), json!([]));
    // A foreign device naming my id in its device list does not make its roles mine —
    // unless it is my own member entry; here my own entry stands first.
    let forged = json!({ "members": [m("me", json!(["guest"])), json!({ "deviceId": "x", "roles": ["admin"], "memberDevices": { "devices": [{ "deviceId": "me" }] } })] });
    assert_eq!(notices(old, forged, "me", &|_| false), json!([]));
    // A first sync says nothing; no device says nothing.
    assert_eq!(notices(Value::Null, new.clone(), "me", &|_| true), json!([]));
    assert_eq!(notices(json!({}), new, "", &|_| true), json!([]));
}

#[test]
fn over_long_input_is_carried_and_counted() {
    let mut r = rig();
    let houses: Vec<Value> = (0..10_000).map(|i| if i % 2 == 0 { json!({ "id": format!("s{i}"), "isImplicit": true }) } else { json!({ "id": format!("h{i}") }) }).collect();
    seed(&mut r, SPACES, Some(Value::Array(houses)));
    let out = rollback(&mut r);
    assert_eq!((out["removed"].clone(), out["kept"].clone()), (json!(5_000), json!(0)));
    assert_eq!(ids(&r).len(), 5_000);
    // 200 rooms, one batch of questions; a 64 KiB role name gained: one notice, the name carried whole.
    let long = "R".repeat(64 * 1024);
    let rooms: Vec<Value> = (0..200).map(|i| json!({ "id": format!("r{i}"), "name": format!("Raum {i}"), "visibleRoles": ["Helfer"] })).collect();
    let old = json!({ "members": [{ "deviceId": "me", "roles": ["guest"] }], "rooms": rooms });
    let new = json!({ "members": [{ "deviceId": "me", "roles": ["guest", long] }], "rooms": rooms });
    let got = notices(old, new, "me", &|_| false);
    assert_eq!(got.as_array().map(Vec::len), Some(1), "no room changed: only the role, once");
    assert_eq!(got[0]["values"]["role"].as_str().map(str::len), Some(64 * 1024));
}
