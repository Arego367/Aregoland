//! Attacks on the live line's sender gate (4931d, `core/src/cards/app/rx_gate.rs`).
//! A blocked peer gets nothing in, whatever else is true of it (foreign); a
//! stranger's frames are acknowledged and dropped — never filed — except a
//! call frame, which the call gate judges (forged: a stranger naming its
//! frame a group frame by the envelope gets nothing past the co-member rule
//! without being one); a co-member's 1:1 message is dropped, its group
//! traffic passes by the inner type; the peer is the part of the pair room
//! that is not me, a room of others or without a peer passes untouched; a
//! lookup that throws never blocks; long texts read in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "rxgate": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn a_blocked_peer_gets_nothing_in() {
    let m = core();
    let all = json!({ "blocked": true, "unknownDrop": false, "vouched": true, "house": true });
    assert_eq!(ask(&m, "sender", json!({ "room": "ME:P", "me": "ME", "f": all })), json!({ "v": "blocked" }));
    assert_eq!(ask(&m, "sender", json!({ "room": "P:ME", "me": "ME", "f": {} })), json!({ "need": ["blocked", "unknownDrop"], "peer": "P" }));
}

#[test]
fn a_stranger_is_acknowledged_and_dropped_but_its_call_is_judged() {
    let m = core();
    let s = ask(&m, "sender", json!({ "room": "ME:P", "me": "ME", "f": { "blocked": false, "unknownDrop": true, "vouched": false, "house": false } }));
    assert_eq!(s, json!({ "v": "stranger" }));
    assert_eq!(ask(&m, "frame", json!({ "verdict": "stranger", "t": "group_msg", "text": "{\"_t\":\"group_msg\"}" })), json!("ack"), "a group frame of a stranger");
    assert_eq!(ask(&m, "frame", json!({ "verdict": "stranger", "t": "group_call_ring", "text": "{}" })), json!("ackRing"));
    assert_eq!(ask(&m, "frame", json!({ "verdict": "stranger", "t": "call", "text": "{}" })), json!("pass"), "the call gate judges a call frame");
}

#[test]
fn a_co_member_sends_only_what_members_send() {
    let m = core();
    assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": "msg", "text": "{\"_t\":\"msg\"}" })), json!("drop"));
    assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": "msg", "text": "{\"_t\":\"group_msg\"}" })), json!("pass"), "the inner type is group traffic");
    for t in ["pkt_ack", "calendar_rsvp", "poll_post", "absence_relay"] {
        assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": t, "text": "{}" })), json!("pass"), "{t}");
    }
    for t in ["shopping_list_post", "meal_suggestion_post", "Pkt_ack", "device_roster"] {
        assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": t, "text": "{}" })), json!("drop"), "{t}");
    }
    assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": ["pkt_ack"], "text": "{}" })), json!("drop"), "only a text names a frame");
}

#[test]
fn the_peer_is_the_other_part_and_errors_never_block() {
    let m = core();
    for room in ["group-abc", "ME:ME", "ME:", "X:Y:ME"] {
        let out = ask(&m, "sender", json!({ "room": room, "me": "ME", "f": {} }));
        if room == "X:Y:ME" {
            assert_eq!(out["peer"], json!("X"), "the first part that is not me");
        } else {
            assert_eq!(out, json!({ "v": "pass" }), "{room}");
        }
    }
    assert_eq!(ask(&m, "sender", json!({ "room": "ME:P", "me": "", "f": {} })), json!({ "v": "pass" }), "no identity for the room");
    assert_eq!(ask(&m, "sender", json!({ "room": "ME:P", "me": "ME", "f": { "blocked": false, "threw": true } })), json!({ "v": "pass" }));
}

#[test]
fn long_texts_read_in_bounded_time() {
    let m = core();
    let text = format!("{{\"_t\":\"msg\",\"x\":\"{}\"}}", "y".repeat(3_000_000));
    let t0 = Instant::now();
    assert_eq!(ask(&m, "frame", json!({ "verdict": "coMember", "t": "msg", "text": text })), json!("drop"));
    assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
}
