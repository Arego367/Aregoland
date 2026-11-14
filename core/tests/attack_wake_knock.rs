//! Attacks on the wake face, part 1 (4454f, card 0's part `delivery`): a knock
//! for myself or for no device, a blocked sender behind an open or held room,
//! a flood past the cap, a tap on a hidden conversation or on several chats,
//! a group id that only looks like one, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
const P: &str = "cccccccccccccccccccccccc";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// A knock names a pair room only for another device's id.
#[test]
fn a_knock_needs_another_device() {
    let m = model();
    for (me, peer) in [(ME, json!(ME)), (ME, json!("Mallory")), (ME, json!(7)), (ME, json!(null)), ("", json!(P)), (ME, json!(format!("{P}:x")))] {
        assert_eq!(ask(&m, json!({ "q": "knockRoom", "me": me, "peer": peer })).unwrap(), Value::Null, "{me} {peer}");
    }
    assert_eq!(ask(&m, json!({ "q": "knockRoom", "me": P, "peer": ME })).unwrap(), json!(format!("{ME}:{P}")), "the pair room is the same from both ends");
}

/// A blocked sender is never heard — not through an open room, not through a held one, not as kept.
#[test]
fn blocked_beats_everything() {
    let m = model();
    for (held, connected, kept) in [(true, false, false), (false, true, false), (false, false, true), (true, true, true)] {
        let v = ask(&m, json!({ "q": "knockVerdict", "blocked": true, "held": held, "connected": connected, "kept": kept, "open": 0 })).unwrap();
        assert_eq!(v, json!("ignored"));
    }
}

/// A flood opens no more than the cap; a held or kept room is still answered past it.
#[test]
fn a_flood_stops_at_the_cap() {
    let m = model();
    let v = |held: bool, kept: bool, open: i64| ask(&m, json!({ "q": "knockVerdict", "blocked": false, "held": held, "connected": false, "kept": kept, "open": open })).unwrap();
    assert_eq!(v(false, false, 7), json!("opened"));
    assert_eq!(v(false, false, 8), json!("full"));
    assert_eq!(v(false, false, 1000), json!("full"));
    assert_eq!(v(true, false, 8), json!("held"));
    assert_eq!(v(false, true, 8), json!("refreshed"));
}

/// A room is kept for a chat, a known sender or a vouched co-member — a stranger's is not.
#[test]
fn only_a_known_room_is_kept() {
    let m = model();
    let k = |c: bool, u: bool, v: bool| ask(&m, json!({ "q": "knockKept", "chatRoom": c, "unknown": u, "vouched": v })).unwrap();
    assert_eq!(k(false, true, false), json!(false));
    assert_eq!((k(true, true, false), k(false, false, false), k(false, true, true)), (json!(true), json!(true), json!(true)));
}

/// A tap never leads into a hidden conversation, nor picks one of several.
#[test]
fn a_tap_opens_one_visible_chat_or_none() {
    let m = model();
    for (hidden, pick) in [(json!([false]), json!(0)), (json!([true]), Value::Null), (json!([false, false]), Value::Null), (json!([]), Value::Null)] {
        assert_eq!(ask(&m, json!({ "q": "wakePick", "hidden": hidden })).unwrap(), pick);
    }
}

/// Only the three group families are groups by id; a look-alike asks for its peer's rooms.
#[test]
fn a_group_is_known_by_its_family() {
    let m = model();
    for id in ["group-x", "fg-x", "gb-x"] {
        assert_eq!(ask(&m, json!({ "q": "wakeKeys", "id": id, "me": ME, "row": null })).unwrap(), json!({ "keys": [id] }));
    }
    for id in ["Group-x", "xgroup-", "g-x"] {
        assert_eq!(ask(&m, json!({ "q": "wakeKeys", "id": id, "me": ME, "row": null })).unwrap(), json!({ "needs": id }));
    }
    // Without an own id no peer room is named at all.
    assert_eq!(ask(&m, json!({ "q": "wakeKeys", "id": P, "me": "", "row": { "roomId": "r" } })).unwrap(), json!({ "keys": ["r"] }));
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "wakeKeys", "id": P, "me": ME, "row": "x" }),
        json!({ "q": "wakeKeys", "id": P, "me": ME, "row": null, "peerRooms": [1] }),
        json!({ "q": "wakePick", "hidden": [0] }),
        json!({ "q": "knockVerdict", "blocked": false, "held": false, "connected": false, "kept": false, "open": -1 }),
        json!({ "q": "knockVerdict", "blocked": "no", "held": false, "connected": false, "kept": false, "open": 0 }),
        json!({ "q": "knockKept", "chatRoom": true, "unknown": true }),
        json!({ "q": "knockRoom", "me": ME, "peer": P, "x": 1 }),
        json!({ "q": "knockNow" }),
        json!({ "q": "wakeAll" }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}

/// The part's other wake questions (the table's `wakeFor` / `wakeChannels`) still reach the table.
#[test]
fn the_tables_wake_questions_are_not_taken() {
    let m = model();
    for q in ["wakeFor", "wakeChannels"] {
        assert!(ask(&m, json!({ "q": q, "kind": "message", "revoke": false })).is_ok(), "{q}");
    }
}
