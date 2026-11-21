//! Attacks on a house's version order (4929b, card App part `gossip`). One
//! member sends `version: 1e15` to make every honest sync "stale" for good; a
//! guest claims the founder's role to win the tie; a change time from the
//! year 9999 tries to win every later tie; a poisoned counter already in the
//! store tries to stay; a frame of a megabyte tries to land in the store. None
//! of that may hold.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys::AREGOLAND_SPACE_VERSIONS;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// 2026-10-21T00:00:00.000Z
const NOW: i64 = 1_792_540_800_000;

fn rig() -> (AppModel, Arc<MemoryStore>, Arc<AtomicI64>) {
    let s = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    (AppModel::new(Context { store: s.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) }), s, now)
}

fn ask(m: &mut AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "gossip": { "q": q, "a": a.to_string() } })).unwrap()
}

fn act(m: &mut AppModel, op: &str, a: Value) -> Value {
    m.act(Card::App, json!({ "gossip": { "op": op, "a": a.to_string() } })).unwrap()
}

fn meta(t: &Value) -> Value {
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

#[test]
fn a_huge_version_moves_the_stored_counter_by_the_bound_only() {
    let (mut m, _, _) = rig();
    let local = json!({ "version": 5, "lastChangedBy": "F", "lastChangedRole": "founder", "lastChangedAt": "2026-10-01T00:00:00.000Z" });
    let poison = meta(&ask(&mut m, "sanitize", json!({ "raw": { "version": 1e15, "lastChangedBy": "X", "lastChangedRole": "founder", "lastChangedAt": "9999-01-01T00:00:00.000Z" } })));
    let guest = meta(&ask(&mut m, "bounded", json!({ "l": local, "i": poison, "s": { "deviceId": "G", "role": "guest", "privileged": false } })));
    assert_eq!(guest["version"], 6, "a member moves the counter by one");
    assert_eq!(guest["lastChangedRole"], "guest", "the role is the sender's, never the wire's");
    assert_eq!(guest["lastChangedBy"], "G");
    assert_eq!(guest["lastChangedAt"], "2026-10-21T00:00:00.000Z", "a change time from the future is capped at now");
    let admin = meta(&ask(&mut m, "bounded", json!({ "l": local, "i": poison, "s": { "deviceId": "A", "role": "admin", "privileged": true } })));
    assert_eq!(admin["version"], 69, "a privileged jump is bounded as well");
    // The founder's next honest change is accepted after the attempt.
    let next = json!({ "version": 7, "lastChangedBy": "F", "lastChangedRole": "founder", "lastChangedAt": "2026-10-21T00:00:01.000Z" });
    assert_eq!(ask(&mut m, "resolve", json!({ "l": guest, "i": next })), "accept");
}

#[test]
fn a_malformed_version_is_no_meta() {
    let (mut m, _, _) = rig();
    for raw in [json!({ "version": "9" }), json!({ "version": -1 }), json!({ "version": 1.5 }), json!({ "version": 1e300 }), json!({ "version": 9_007_199_254_740_992u64 }), json!(null), json!([5]), json!("x")] {
        assert_eq!(ask(&mut m, "sanitize", json!({ "raw": raw })), Value::Null, "{raw}");
    }
}

#[test]
fn a_megabyte_on_the_wire_is_cut_before_it_is_stored() {
    let (mut m, _, _) = rig();
    let big = "x".repeat(1 << 20);
    let s = meta(&ask(&mut m, "sanitize", json!({ "raw": { "version": 1, "lastChangedBy": big, "lastChangedRole": big, "lastChangedAt": big } })));
    assert_eq!(s["lastChangedBy"].as_str().unwrap().len(), 200);
    assert_eq!(s["lastChangedRole"].as_str().unwrap().len(), 100);
    assert_eq!(s["lastChangedAt"].as_str().unwrap().len(), 40);
}

#[test]
fn a_poisoned_stored_counter_is_dropped_on_read() {
    let (mut m, store, _) = rig();
    store.put(&AREGOLAND_SPACE_VERSIONS, br#"{"h":{"version":1000000000,"lastChangedBy":"X","lastChangedRole":"founder","lastChangedAt":"9999"},"k":{"version":4}}"#).unwrap();
    let honest = json!({ "version": 1, "lastChangedBy": "M", "lastChangedRole": "member", "lastChangedAt": "2026-10-21T00:00:00.000Z" });
    assert_eq!(act(&mut m, "versionAccept", json!({ "s": "h", "i": honest })), true, "the house starts from 0 again");
    let kept = String::from_utf8(store.get(&AREGOLAND_SPACE_VERSIONS).unwrap().unwrap()).unwrap();
    assert_eq!(kept, r#"{"k":{"version":4}}"#, "the repaired object is written back, the honest entry kept");
}

#[test]
fn a_guest_does_not_win_the_tie_against_the_founder() {
    let (mut m, _, _) = rig();
    let at = "2026-10-21T00:00:00.000Z";
    let founder = json!({ "version": 3, "lastChangedBy": "F", "lastChangedRole": "founder", "lastChangedAt": at });
    let guest = json!({ "version": 3, "lastChangedBy": "G", "lastChangedRole": "guest", "lastChangedAt": "2026-10-22T00:00:00.000Z" });
    assert_eq!(ask(&mut m, "resolve", json!({ "l": founder, "i": guest })), "reject", "a later time does not beat a higher role");
}
