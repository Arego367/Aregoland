//! Attacks on the gossip gates of a house channel (4929d, card App part
//! `gossip`). A member replays a real signed message under a fresh id to make
//! every peer pass it on again; a frame with a negative hop count tries to
//! lift the hop cap; a flood of frames tries to make this device an amplifier;
//! forged requester ids try to escape the backfill cooldown and to fill its
//! memory; one frame of many messages tries to queue unbounded work. None of
//! that may hold.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, op: &str, a: Value) -> Value {
    m.act(Card::App, json!({ "gossip": { "op": op, "a": a.to_string() } })).unwrap()
}

fn gate(m: &mut AppModel, kind: &str) -> Value {
    act(m, "gateNew", json!({ "kind": kind }))
}

const NOW: i64 = 1_792_584_000_000;

#[test]
fn a_replay_under_a_fresh_id_is_not_passed_on_again() {
    let mut m = rig();
    let g = gate(&mut m, "forward");
    assert_eq!(act(&mut m, "fwdNext", json!({ "g": g, "msg": { "id": "a", "sig": "SIG" }, "hop": 0, "now": NOW })), 1);
    assert_eq!(act(&mut m, "fwdNext", json!({ "g": g, "msg": { "id": "fresh", "sig": "SIG" }, "hop": 0, "now": NOW })), Value::Null);
}

#[test]
fn a_hop_count_from_outside_never_lifts_the_cap() {
    let mut m = rig();
    let g = gate(&mut m, "forward");
    for (i, hop) in [json!(-1000), json!(3), json!(2.5), json!("0"), json!(null), json!(1e308)].into_iter().enumerate() {
        assert_eq!(act(&mut m, "fwdNext", json!({ "g": g, "msg": { "id": format!("m{i}") }, "hop": hop, "now": NOW })), Value::Null, "{hop}");
    }
}

#[test]
fn a_flood_is_passed_on_at_the_bucket_rate_only() {
    let mut m = rig();
    let g = gate(&mut m, "forward");
    let passed = (0..1000).filter(|i| !act(&mut m, "fwdNext", json!({ "g": g, "msg": { "id": format!("f{i}") }, "hop": 0, "now": NOW })).is_null()).count();
    assert_eq!(passed, 60, "the burst, no more");
    // Ten seconds later: sixty more, never the whole flood.
    let later = (0..1000).filter(|i| !act(&mut m, "fwdNext", json!({ "g": g, "msg": { "id": format!("l{i}") }, "hop": 0, "now": NOW + 10_000 })).is_null()).count();
    assert_eq!(later, 60);
}

#[test]
fn forged_requesters_neither_escape_nor_overflow_the_throttle() {
    let mut m = rig();
    let g = gate(&mut m, "throttle");
    let took = (0..2000).filter(|i| act(&mut m, "thrAcquire", json!({ "g": g, "id": format!("x{i}"), "now": NOW })) == json!(true)).count();
    assert_eq!(took, 8, "at most eight builds at once, whatever the ids");
    for _ in 0..8 {
        act(&mut m, "thrRelease", json!({ "g": g }));
    }
    for i in 0..2000 {
        act(&mut m, "thrAcquire", json!({ "g": g, "id": format!("y{i}"), "now": NOW + i }));
        act(&mut m, "thrRelease", json!({ "g": g }));
    }
    let s = m.query(Card::App, json!({ "gossip": { "q": "gateState", "a": json!({ "g": g }).to_string() } })).unwrap();
    assert_eq!(s["trackedPeers"], 512, "the memory stays capped");
}

#[test]
fn a_bomb_of_messages_is_refused_whole_while_work_is_queued() {
    let mut m = rig();
    let g = gate(&mut m, "receive");
    assert_eq!(act(&mut m, "rxAdmit", json!({ "g": g, "sizes": [1] })), true);
    let bomb: Vec<u32> = vec![0; 1600];
    assert_eq!(act(&mut m, "rxAdmit", json!({ "g": g, "sizes": bomb })), false, "1600 tiny messages behind queued work");
    assert_eq!(act(&mut m, "rxAdmit", json!({ "g": g, "sizes": [16 * 1024 * 1024] })), false, "16 MiB behind queued work");
    let s = m.query(Card::App, json!({ "gossip": { "q": "gateState", "a": json!({ "g": g }).to_string() } })).unwrap();
    assert_eq!(s, json!({ "pending": 1, "pendingBytes": 1 }), "nothing of a refused batch is booked");
}
