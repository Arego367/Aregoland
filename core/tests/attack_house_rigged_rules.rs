//! Attacks on card 6's rigged house rules (5202az): a cluster answer that
//! leaves this device out, a node that only says it is online, a room node
//! that would get the whole page, a bundle with a swapped signature, a
//! farewell that claims a role of another row.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn ask(op: &str, args: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut answers = Map::new();
    for _ in 0..10 {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q })).unwrap();
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return serde_json::from_str(out.as_str().unwrap()).unwrap();
        };
        for n in need {
            let b: Value = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().into(), json!(json!({ "v": b["v"], "olm": b["olm"] }).to_string()));
        }
    }
    panic!("still asking");
}

#[test]
fn a_cluster_without_me_counts_for_nothing() {
    let snap = json!({ "self": "not-listed", "devices": [{ "deviceId": "me" }, { "deviceId": "s" }] });
    assert_eq!(ask("ownClusterIds", json!({ "snapshot": snap, "memberId": "me" })), Value::Null);
    let snap = json!({ "self": "listed", "devices": [{ "deviceId": "me" }, { "deviceId": "" }, {}, { "deviceId": "s" }] });
    assert_eq!(ask("ownClusterIds", json!({ "snapshot": snap, "memberId": "me" })), json!(["s"]));
}

#[test]
fn only_a_granted_node_that_is_really_online_keeps_the_lists() {
    let kept = |nodes: Value| ask("houseListsKeptBy", json!({ "readers": ["n1"], "nodes": nodes, "asked": true }));
    assert_eq!(kept(json!([{ "id": "n1", "is_online": "true" }])), json!(false), "online only as text");
    assert_eq!(kept(json!([{ "id": "n1", "is_online": 1 }])), json!(false));
    assert_eq!(kept(json!([{ "id": "n2", "is_online": true }])), json!(false), "an online node without the grant");
    assert_eq!(kept(json!([{ "id": "n1", "is_online": true }])), json!(true));
    assert_eq!(ask("houseListsKeptBy", json!({ "readers": [], "asked": false })), json!(false), "no reader: nothing is asked");
}

#[test]
fn a_room_node_never_gets_the_whole_page() {
    let key = json!({ "kty": "EC" }).to_string();
    let nodes = json!([
        { "id": "room", "status": "active", "scoped_rooms": ["r"], "public_key": key },
        { "id": "gone", "status": "revoked", "scoped_rooms": [], "public_key": key },
        { "id": "bad", "status": "active", "scoped_rooms": [], "public_key": "{" },
        { "id": "ok", "status": "active", "scoped_rooms": [], "public_key": key },
    ]);
    let got = ask("siteHouseWideNodes", json!({ "nodes": nodes }));
    assert_eq!(got.as_array().unwrap().iter().map(|n| n["nodeId"].clone()).collect::<Vec<_>>(), vec![json!("ok")]);
}

#[test]
fn a_swapped_signature_is_news() {
    let b = |sig: &str| json!({ "v": 2, "olm": { "k": 1 }, "accountSig": sig });
    assert_eq!(ask("bundleIsNew", json!({ "known": b("a"), "verified": b("b") })), json!(true));
    assert_eq!(ask("bundleIsNew", json!({ "known": b("a"), "verified": b("a") })), json!(false));
    assert_eq!(ask("bundleIsNew", json!({ "known": { "v": 1, "olm": { "k": 1 }, "accountSig": "a" }, "verified": b("a") })), json!(true), "an old v1 record is always news");
}

#[test]
fn a_farewell_takes_only_the_own_row() {
    let members = json!([{ "deviceId": "x", "role": "admin" }, { "deviceId": "me" }]);
    assert_eq!(ask("farewellRoleOf", json!({ "members": members, "myDeviceId": "me" })), json!("guest"));
    assert_eq!(ask("farewellRoleOf", json!({ "members": [{ "deviceId": "x", "role": "admin" }], "myDeviceId": "" })), json!("guest"), "no own id: no row");
}
