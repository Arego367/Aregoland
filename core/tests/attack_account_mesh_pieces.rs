//! Attacks on the own-device mesh's pieces through card 2's face (part `sync`,
//! 3996k): pieces that claim another total, repeat with other content, carry
//! fractional, negative or huge numbers, come from another link, flood the
//! buffer, arrive after the frame went stale or after a teardown, or are long
//! or deeply nested texts. None may finish a frame it does not belong to,
//! grow the buffer past its bounds, or panic.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<AtomicI64>) {
    let now = Arc::new(AtomicI64::new(1_000_000));
    let n = now.clone();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    (m, now)
}

fn piece(id: &str, i: Value, n: Value, d: &str) -> String {
    json!({ "__dsc": id, "i": i, "n": n, "d": d }).to_string()
}

fn take(m: &mut AppModel, room: &str, data: &str) -> Value {
    m.act(Card::Account, json!({ "sync": { "op": "piece", "room": room, "data": data } })).unwrap()
}

fn whole(v: &Value) -> Option<&str> {
    v.get("frame").and_then(Value::as_str)
}

#[test]
fn another_total_or_a_repeat_never_changes_a_frame() {
    let (mut m, _) = rig();
    take(&mut m, "r", &piece("f", json!(0), json!(3), "a"));
    assert_eq!(take(&mut m, "r", &piece("f", json!(1), json!(2), "X")), json!({ "dropped": true }), "another total");
    take(&mut m, "r", &piece("f", json!(1), json!(3), "b"));
    take(&mut m, "r", &piece("f", json!(1), json!(3), "FORGED"));
    let done = take(&mut m, "r", &piece("f", json!(2), json!(3), "c"));
    assert_eq!(whole(&done), Some("abc"), "the first copy of a piece counts, a forged repeat not");
    assert_eq!(take(&mut m, "r", &piece("f", json!(2), json!(3), "c")), json!({ "held": true }), "a finished frame is not finished twice");
}

#[test]
fn bent_numbers_are_dropped() {
    let (mut m, _) = rig();
    for (i, n) in [(json!(0.5), json!(2)), (json!(0), json!(1.5)), (json!(0), json!(0)), (json!(-1), json!(2)), (json!(2), json!(2)), (json!(0), json!(4001)), (json!(0), json!(1e300)), (json!(1e300), json!(4000)), (json!(-0.0), json!(-5))] {
        assert_eq!(take(&mut m, "r", &piece("b", i.clone(), n.clone(), "X")), json!({ "dropped": true }), "i {i} n {n}");
    }
    for bent in [r#"{"__dsc":"b","i":"0","n":1,"d":"X"}"#, r#"{"__dsc":5,"i":0,"n":1,"d":"X"}"#, r#"{"__dsc":"b","i":0,"n":1,"d":5}"#, r#"{"__dsc":"b","i":null,"n":1,"d":"X"}"#] {
        assert_eq!(take(&mut m, "r", bent), Value::Null, "{bent}: no piece, it goes up as it came");
    }
    // Over the range the buffer holds nothing: a piece 0 of 2 still starts fresh.
    take(&mut m, "r", &piece("b", json!(0), json!(2), "a"));
    assert_eq!(whole(&take(&mut m, "r", &piece("b", json!(1), json!(2), "b"))), Some("ab"));
}

#[test]
fn a_piece_from_another_link_never_finishes_a_frame() {
    let (mut m, _) = rig();
    take(&mut m, "dsrtc:a", &piece("same", json!(0), json!(2), "mine-"));
    assert_eq!(take(&mut m, "dsrtc:b", &piece("same", json!(1), json!(2), "theirs")), json!({ "held": true }));
    assert_eq!(whole(&take(&mut m, "dsrtc:a", &piece("same", json!(1), json!(2), "end"))), Some("mine-end"));
    // The Nest's mesh meets the same peer in another room: its own buffer.
    take(&mut m, "nest:a", &piece("n", json!(0), json!(2), "x"));
    m.act(Card::Account, json!({ "sync": { "op": "dropPieces", "room": "dsrtc:a" } })).unwrap();
    assert_eq!(whole(&take(&mut m, "nest:a", &piece("n", json!(1), json!(2), "y"))), Some("xy"), "a teardown of one room leaves the other");
}

#[test]
fn a_flood_keeps_at_most_32_unfinished_frames() {
    let (mut m, _) = rig();
    take(&mut m, "r", &piece("first", json!(0), json!(2), "a"));
    for k in 0..10_000 {
        take(&mut m, "r", &piece(&format!("flood{k}"), json!(0), json!(4000), "x"));
    }
    assert_eq!(take(&mut m, "r", &piece("first", json!(1), json!(2), "b")), json!({ "held": true }), "the oldest went: its last piece starts a new frame");
    // 32 frames kept: the newest 31 floods plus the restarted one.
    assert_eq!(take(&mut m, "r", &piece("flood9999", json!(1), json!(4000), "y")), json!({ "held": true }));
}

#[test]
fn stale_and_torn_down_frames_are_gone() {
    let (mut m, now) = rig();
    take(&mut m, "r", &piece("s", json!(0), json!(2), "a"));
    now.fetch_add(60_001, Ordering::SeqCst);
    assert_eq!(take(&mut m, "r", &piece("s", json!(1), json!(2), "b")), json!({ "held": true }), "past 60 s it is a new frame");
    take(&mut m, "r", &piece("t", json!(0), json!(2), "a"));
    m.act(Card::Account, json!({ "sync": { "op": "dropPieces", "room": "r" } })).unwrap();
    assert_eq!(take(&mut m, "r", &piece("t", json!(1), json!(2), "b")), json!({ "held": true }));
    m.act(Card::Account, json!({ "sync": { "op": "dropPieces", "room": "never-seen" } })).unwrap();
}

#[test]
fn long_and_nested_texts_never_panic() {
    let (mut m, _) = rig();
    let long = piece("l", json!(0), json!(1), &"y".repeat(48_300));
    assert_eq!(take(&mut m, "r", &long), Value::Null, "an over-long text is never read as a piece");
    let nested = format!("{}\"__dsc\"{}", "[".repeat(40_000), "]".repeat(8_000));
    assert_eq!(take(&mut m, "r", &nested), Value::Null);
    for bent in ["", "\"__dsc\"", "{\"__dsc\":", "null", "{\"__dsc\":\"x\",\"i\":0,\"n\":1,\"d\":\"\\ud800\"}"] {
        let _ = take(&mut m, "r", bent);
    }
    let huge = "z".repeat(16 << 20);
    assert_eq!(take(&mut m, "r", &huge), Value::Null);
}

#[test]
fn split_pieces_join_back_to_the_frame() {
    let (mut m, _) = rig();
    let ask = |m: &AppModel, raw: &str| m.query(Card::Account, json!({ "sync": { "q": "pieces", "raw": raw, "id": "id-1" } })).unwrap();
    assert_eq!(ask(&m, &"a".repeat(48_000)), Value::Null);
    let raw = format!("{}{}", "q".repeat(47_999), "ÄÖÜ€".repeat(30_000));
    let ps = ask(&m, &raw);
    let ps = ps.as_array().unwrap();
    assert_eq!(ps.len(), 4);
    let mut out = None;
    for p in ps.iter().rev() {
        let v = take(&mut m, "r", p.as_str().unwrap());
        if let Some(f) = whole(&v) {
            out = Some(f.to_string());
        }
    }
    assert_eq!(out.as_deref(), Some(raw.as_str()));
}
