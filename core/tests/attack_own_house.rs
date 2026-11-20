//! Attacks on card 6's own-house mirror (4459i,
//! `core/src/cards/house/sync/mirror.rs`): a save storm echoing a received
//! state, a leave of another member or from before a re-join, an older leave
//! over a newer one, a cleared house brought back, a leave kept forever, a
//! death of another house. Each asserts the safe outcome.

mod house_sync_rig;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

fn q(op: &str, args: Value) -> Value {
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    match ask(&rig(), &json!({}), op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

const ME: &str = "AC-PHON-1";
const LEFT_AT: f64 = 1_792_569_600_000.0; // 2026-10-21T08:00:00Z

fn leave(member: &str) -> Value {
    json!({ "space_id": "s", "member_id": member, "device_id": member, "left_at": LEFT_AT })
}

#[test]
fn a_save_storm_is_braked() {
    let mut echoes = json!({});
    let mut sent = 0;
    let mut stopped = 0;
    for i in 0..6 {
        let houses = json!([{ "id": "s", "from": ME, "hash": format!("h{i}"), "row": null }]);
        let plan = q("ownScan", json!({ "meta": {}, "now": 10_000 + i, "houses": houses, "dead": [], "deleted": [], "received": { "s": 10_000 }, "echoes": echoes }));
        sent += plan["sends"].as_array().unwrap().len();
        stopped += plan["stopped"].as_array().unwrap().len();
        echoes = plan["echoes"].clone();
    }
    assert_eq!(sent, 3, "three echoes go, then the house waits");
    assert_eq!(stopped, 1, "the stop is noted once");
    let quiet = q("ownScan", json!({ "meta": {}, "now": 40_001, "houses": [{ "id": "s", "from": ME, "hash": "h9", "row": null }], "dead": [], "deleted": [], "received": { "s": 10_000 }, "echoes": echoes }));
    assert_eq!(quiet["sends"].as_array().unwrap().len(), 1, "after the window it goes again");
}

#[test]
fn a_leave_is_kept_thirty_days_then_goes() {
    let meta = json!({ "s": { "updatedAt": "u", "from": ME, "hash": "left:1", "left": leave(ME) } });
    let day = 24.0 * 3_600_000.0;
    let keep = q("ownScan", json!({ "meta": meta, "now": LEFT_AT + 30.0 * day, "houses": [], "dead": [], "deleted": [], "received": {}, "echoes": {} }));
    assert!(keep["meta"].get("s").is_some());
    let gone = q("ownScan", json!({ "meta": meta, "now": LEFT_AT + 30.0 * day + 1.0, "houses": [], "dead": [], "deleted": [], "received": {}, "echoes": {} }));
    assert!(gone["meta"].get("s").is_none());
}

#[test]
fn only_my_current_membership_leaves() {
    let item = |l: Value| json!({ "id": "s", "from": ME, "hash": "left:x", "updatedAt": "u", "left": l });
    let row = json!({ "deviceId": ME, "joinedAt": "2026-10-01T10:00:00.000Z" });
    assert_eq!(q("ownLeftPlan", json!({ "item": item(leave("AC-OTHER")), "known": null, "row": row, "held": true }))["do"], json!("refuse"), "another member's leave");
    let rejoined = json!({ "deviceId": ME, "joinedAt": "2026-10-21T09:00:00.000Z" });
    assert_eq!(q("ownLeftPlan", json!({ "item": item(leave(ME)), "known": null, "row": rejoined, "held": true }))["do"], json!("refuse"), "a leave from before a re-join");
    assert_eq!(q("ownLeftPlan", json!({ "item": item(leave(ME)), "known": null, "row": row, "held": true }))["do"], json!("verify"));
    let newer = json!({ "left": { "left_at": LEFT_AT + 1.0 } });
    assert_eq!(q("ownLeftPlan", json!({ "item": item(leave(ME)), "known": newer, "row": row, "held": true }))["do"], json!("refuse"), "an older leave over a newer one");
}

#[test]
fn a_left_or_cleared_house_stays_away() {
    let item = json!({ "id": "s", "from": ME, "hash": "h2", "updatedAt": "u" });
    let known = json!({ "hash": "h1", "left": leave(ME) });
    let old_row = json!({ "deviceId": ME, "joinedAt": "2026-10-01T10:00:00.000Z" });
    assert_eq!(q("ownStatePlan", json!({ "item": item, "known": known, "row": old_row, "deleted": false }))["do"], json!("refuse"));
    let new_row = json!({ "deviceId": ME, "joinedAt": "2026-10-21T10:00:00.000Z" });
    assert_eq!(q("ownStatePlan", json!({ "item": item, "known": known, "row": new_row, "deleted": true }))["do"], json!("again"), "only a re-join lifts the guard");
    assert_eq!(q("ownStatePlan", json!({ "item": item, "known": null, "row": null, "deleted": true }))["do"], json!("refuse"));
    let death = json!({ "id": "s", "from": ME, "hash": "ended:1", "ended": { "space_id": "other" } });
    assert_eq!(q("ownEndedPlan", json!({ "item": death, "dead": false, "held": true })), json!(false), "a death of another house");
}
