//! Attacks on the resend wake (4454ax, card 0's part `delivery`): answers
//! that only look like a knock that was not sent, a second look at the same
//! target while the first knock is still out, more knocks than the minute or
//! the absence allows, knocks before their grown gap (5579), stored counts that are broken, old or forged, a waker
//! that was dropped, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const MIN: i64 = 60_000;
const T0: i64 = 1_800_000_000_000;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn waker(m: &mut AppModel, kept: Option<&str>, now: i64) -> u64 {
    act(m, json!({ "op": "rwNew", "kept": kept, "now": now })).unwrap()["id"].as_u64().unwrap()
}

/// One full look at an absent target with a live item; the step's answer.
fn look(m: &mut AppModel, id: u64, t: &str, now: i64) -> Value {
    let first = act(m, json!({ "op": "rwTick", "id": id, "target": t, "now": now, "connected": false, "absent": true })).unwrap();
    if first["do"] != "live" {
        return first;
    }
    act(m, json!({ "op": "rwLive", "id": id, "target": t, "room": format!("me:{t}"), "now": now, "live": true, "nextDue": now })).unwrap()
}

fn knocked(m: &mut AppModel, id: u64, t: &str, nth: u64, answer: &str, now: i64) -> Value {
    act(m, json!({ "op": "rwKnocked", "id": id, "target": t, "nth": nth, "answer": answer, "after": now, "gap": 30_000, "nextDue": now })).unwrap()
}

fn last_save(v: &Value) -> Value {
    serde_json::from_str::<Value>(&v["saves"].as_array().unwrap().last().unwrap().to_string()).unwrap()
}

/// Only the exact „Netzfehler" gives the count back — a look-alike spends it.
#[test]
fn only_the_real_not_sent_gives_a_count_back() {
    for (answer, kept) in [("Netzfehler", false), ("netzfehler", true), ("Netzfehler ", true), ("403", true), ("", true)] {
        let mut m = model();
        let id = waker(&mut m, None, T0);
        assert_eq!(look(&mut m, id, "a", T0)["do"], "knock");
        let after = knocked(&mut m, id, "a", 1, answer, T0 + 10);
        let saves = after["saves"].as_array().unwrap();
        assert_eq!(saves.is_empty(), kept, "{answer:?}");
        if !kept {
            assert_eq!(last_save(&after), json!({}));
        }
    }
}

/// Two knocks at one target out at once: each failed one gives back ITS count, never the other's.
#[test]
fn two_knocks_in_flight_give_back_their_own_count() {
    let mut m = model();
    let id = waker(&mut m, None, T0);
    assert_eq!(look(&mut m, id, "a", T0)["nth"], 1);
    let second = look(&mut m, id, "a", T0 + MIN);
    assert_eq!(second["nth"], 2);
    // the second comes back first, unsent: back to the one knock before it, not to none
    let back = knocked(&mut m, id, "a", 2, "Netzfehler", T0 + MIN + 1);
    assert_eq!(last_save(&back)["a"]["count"], 1);
    // then the first, unsent too: its own count goes back to none
    assert_eq!(last_save(&knocked(&mut m, id, "a", 1, "Netzfehler", T0 + MIN + 2)), json!({}));
}

/// One knock a minute across all targets; twelve per absence; a capped absent target gets no look.
#[test]
fn the_minute_and_the_absence_hold() {
    let mut m = model();
    let id = waker(&mut m, None, T0);
    assert_eq!(look(&mut m, id, "a", T0)["do"], "knock");
    let b = look(&mut m, id, "b", T0 + 1000);
    assert_eq!(b["do"], "again");
    assert_eq!(b["ms"], MIN - 1000);
    // 5579: each further knock on its grown gap
    let mut at = T0;
    for i in 1..12 {
        at += gap_after(i);
        assert_eq!(look(&mut m, id, "a", at)["do"], "knock", "knock {}", i + 1);
    }
    assert_eq!(look(&mut m, id, "a", at + 24 * 60 * MIN)["do"], "stop", "thirteenth knock");
    let rows = json!([{ "room": "me:a", "target": "a", "busy": false, "absent": true }, { "room": "me:a2", "target": "a", "busy": false, "absent": false }, { "room": "x", "target": null, "busy": false, "absent": true }, { "room": "y", "target": "", "busy": false, "absent": true }]);
    assert_eq!(act(&mut m, json!({ "op": "rwConsider", "id": id, "rooms": rows })).unwrap(), json!([["a", "me:a2"]]));
    // the line came back: the count starts over
    act(&mut m, json!({ "op": "rwTick", "id": id, "target": "a", "now": at + 25 * 60 * MIN, "connected": true, "absent": false })).unwrap();
    assert_eq!(look(&mut m, id, "a", at + 25 * 60 * MIN + MIN)["nth"], 1);
}

/// 5579: the gap after the `n`-th knock — 1, 2, 4, 8, 16 minutes, then half an hour.
fn gap_after(n: i64) -> i64 {
    (MIN << (n - 1).min(16)).min(30 * MIN)
}

/// 5579: a dead phone is not knocked once a minute — the first knock goes at
/// once, every further one only after its grown gap; a page started anew
/// keeps the gap (the last knock is stored), a stored count without it counts
/// from `since`; the line back starts over with an immediate knock.
#[test]
fn the_gap_grows_and_survives_a_start() {
    let mut m = model();
    let id = waker(&mut m, None, T0);
    assert_eq!(look(&mut m, id, "a", T0)["nth"], 1, "the first knock is immediate");
    let mut at = T0;
    for n in 1..8 {
        let early = look(&mut m, id, "a", at + gap_after(n) - 1000);
        assert_eq!(early["do"], "again", "knock {} a second early", n + 1);
        assert_eq!(early["ms"], 1000);
        at += gap_after(n);
        assert_eq!(look(&mut m, id, "a", at)["nth"], n + 1);
    }
    assert_eq!(gap_after(7), 30 * MIN, "the gap stops at half an hour");
    // the knock's answer names the gap as the next look
    let next = knocked(&mut m, id, "a", 8, "200", at + 10);
    assert_eq!(next["ms"], 30 * MIN - 10);
    let kept = last_save(&look(&mut m, id, "a", at + 30 * MIN));
    assert_eq!(kept["a"]["last"], at + 30 * MIN);
    // a new page with the stored count: no knock before the gap ran out
    let id2 = waker(&mut m, Some(&kept.to_string()), at + 31 * MIN);
    assert_eq!(look(&mut m, id2, "a", at + 31 * MIN)["do"], "again", "a restart is no reason to knock");
    assert_eq!(look(&mut m, id2, "a", at + 60 * MIN)["nth"], 10);
    // a count stored before 5579 (no `last`) counts from `since`
    let old = json!({ "b": { "roomId": "me:b", "count": 3, "since": T0 } }).to_string();
    let id3 = waker(&mut m, Some(&old), T0 + MIN);
    assert_eq!(look(&mut m, id3, "b", T0 + 3 * MIN)["do"], "again");
    assert_eq!(look(&mut m, id3, "b", T0 + 4 * MIN)["nth"], 4);
    // the line back: the next absence starts with an immediate knock
    act(&mut m, json!({ "op": "rwTick", "id": id3, "target": "b", "now": T0 + 5 * MIN, "connected": true, "absent": false })).unwrap();
    assert_eq!(look(&mut m, id3, "b", T0 + 6 * MIN)["nth"], 1);
}

/// Broken, zero, old and forged stored counts are not taken; a capped one is.
#[test]
fn stored_counts_are_checked() {
    let mut m = model();
    let kept = json!({
        "s": { "roomId": "me:s", "count": "12", "since": T0 },
        "n": { "roomId": "me:n", "count": -3, "since": T0 },
        "o": { "roomId": "me:o", "count": 12, "since": T0 - 7 * 24 * 60 * MIN },
        "r": { "roomId": ["me:r"], "count": 12, "since": T0 },
        "c": { "roomId": "me:c", "count": 12, "since": T0 }
    })
    .to_string();
    let id = waker(&mut m, Some(&kept), T0);
    for (i, t) in ["s", "n", "o", "r"].into_iter().enumerate() {
        assert_eq!(look(&mut m, id, t, T0 + MIN * 2 * (i as i64 + 1))["do"], "knock", "{t} starts from zero");
    }
    assert_eq!(look(&mut m, id, "c", T0 + 10_000 * MIN)["do"], "stop", "a kept cap holds");
    assert!(act(&mut m, json!({ "op": "rwNew", "kept": "{not json", "now": T0 })).is_err());
    assert!(act(&mut m, json!({ "op": "rwNew", "kept": { "a": 1 }, "now": T0 })).is_err(), "kept is a text");
}

/// A dropped waker, an unknown one and unknown shapes are refused.
#[test]
fn unknown_wakers_and_shapes_are_refused() {
    let mut m = model();
    let id = waker(&mut m, None, T0);
    assert!(act(&mut m, json!({ "op": "rwTick", "id": id + 1, "target": "a", "now": T0, "connected": false, "absent": true })).is_err());
    assert!(act(&mut m, json!({ "op": "rwTick", "id": id, "target": "a", "now": T0, "connected": false, "absent": true, "extra": 1 })).is_err());
    assert!(act(&mut m, json!({ "op": "rwConsider", "id": id, "rooms": [{ "room": "me:a", "target": "a", "busy": false, "absent": true, "count": 0 }] })).is_err());
    assert!(act(&mut m, json!({ "op": "rwSweepDone", "id": id, "connected": [1] })).is_err());
    assert!(act(&mut m, json!({ "op": "rwElse", "id": id })).is_err());
    act(&mut m, json!({ "op": "rwDrop", "id": id })).unwrap();
    assert!(act(&mut m, json!({ "op": "rwTick", "id": id, "target": "a", "now": T0, "connected": false, "absent": true })).is_err());
    act(&mut m, json!({ "op": "rwDrop", "id": id })).unwrap();
}
