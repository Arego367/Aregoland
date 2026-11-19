//! Attacks on the founder's intake of node frames (4457ag): what a frame or
//! a house's member list must never get past.
//!
//! * A member who is not the founder never takes the founder's reports —
//!   also when the founder's entry falsely lists that member's own id, or an
//!   earlier member's entry lists this device first.
//! * A frame without a house id or a node id (or with ids that are no texts)
//!   counts for nothing.
//! * A payload for another house, or of another kind or op, is never a
//!   report or a site request.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::House, json!({ "intake": { "q": op, "input": input.to_string() } })).unwrap()
}

#[test]
fn a_member_never_takes_the_founders_reports() {
    let m = rig();
    let founder = |members: Value| ask(&m, "founder", json!({ "space": { "founderId": "F", "members": members }, "me": "ME" }));
    assert_eq!(founder(json!([{ "deviceId": "F" }, { "deviceId": "ME" }])), json!(false));
    assert_eq!(founder(json!([{ "deviceId": "ME" }, { "deviceId": "F", "memberDevices": { "devices": [{ "deviceId": "ME" }] } }])), json!(false));
    assert_eq!(founder(json!([{ "deviceId": "X", "memberDevices": { "devices": [{ "deviceId": "ME" }] } }, { "deviceId": "F", "memberDevices": { "devices": [{ "deviceId": "ME" }] } }])), json!(false));
    assert_eq!(founder(json!([{ "deviceId": "F", "memberDevices": { "devices": [{ "deviceId": "ME" }] } }])), json!(true));
    assert_eq!(ask(&m, "founder", json!({ "space": { "founderId": "", "members": [{ "deviceId": "" }] }, "me": "" })), json!(false));
}

#[test]
fn a_frame_without_both_ids_counts_for_nothing() {
    let m = rig();
    for f in [json!({}), json!({ "space_id": "s" }), json!({ "node_id": "n" }), json!({ "space_id": "", "node_id": "n" }), json!({ "space_id": 5, "node_id": "n" }), json!({ "space_id": "s", "node_id": ["n"] })] {
        assert_eq!(ask(&m, "frame", json!({ "frame": f })), Value::Null, "{f}");
    }
    assert_eq!(ask(&m, "frame", json!({ "frame": { "space_id": "s", "node_id": "n" } })), json!({ "spaceId": "s", "nodeId": "n" }));
}

#[test]
fn only_this_houses_report_or_site_request_counts() {
    let m = rig();
    let what = |p: Value| ask(&m, "payload", json!({ "payload": p, "spaceId": "s" }));
    assert_eq!(what(json!({ "kind": "public-report", "op": "report", "space_id": "s" })), json!("report"));
    assert_eq!(what(json!({ "kind": "public-site", "op": "request", "space_id": "s" })), json!("site"));
    for p in [json!({ "kind": "public-report", "op": "report", "space_id": "t" }), json!({ "kind": "public-report", "op": "delete", "space_id": "s" }), json!({ "kind": "wish", "op": "report", "space_id": "s" }), json!({ "kind": "public-site", "op": "answer", "space_id": "s" }), json!({ "kind": "public-report", "op": "report" }), json!(null), json!("public-report")] {
        assert_eq!(what(p.clone()), Value::Null, "{p}");
    }
}
