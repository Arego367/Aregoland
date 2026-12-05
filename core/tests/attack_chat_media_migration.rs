//! Attacks on the migration of inline chat media (4933i part 3, card App part
//! `chatmediamigration`): a marker that only looks set, keys that only look
//! like a history, a history that changed while the bytes were stored (a
//! message landed, one already moved elsewhere, one removed, the history no
//! longer a list), ids that collide or are no text, a medium the store
//! refused, a house whose channels are no lists, notes the run does not know,
//! and broken questions — the core answers the safe way or refuses, and never
//! panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "chatmediamigration": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn s(f: bool, id: Option<&str>) -> Value {
    json!({ "f": f, "id": id })
}

fn moved(id: Option<&str>, kept: bool) -> Value {
    json!({ "id": id, "kept": kept })
}

#[test]
fn only_a_missing_or_empty_marker_runs() {
    let m = core();
    assert_eq!(ask(&m, "due", json!({ "marker": null })).unwrap(), json!(true));
    assert_eq!(ask(&m, "due", json!({ "marker": "" })).unwrap(), json!(true));
    for set in ["x", "0", "false", " ", "null", "2026-10-21T12:00:00.000Z"] {
        assert_eq!(ask(&m, "due", json!({ "marker": set })).unwrap(), json!(false), "{set:?}");
    }
    for bad in [json!({}), json!({ "marker": 0 }), json!({ "marker": false }), json!({ "marker": [] })] {
        assert!(ask(&m, "due", bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn only_history_keys_are_histories() {
    let m = core();
    for (k, yes) in [
        ("aregoland_msg_c1", true),
        ("aregoland_msg_", true),
        ("aregoland_msgs_c1", false),
        ("x_aregoland_msg_c1", false),
        ("AREGOLAND_MSG_c1", false),
        ("aregoland_space_chats", false),
        ("aregoland_chat_media_migrated", false),
        ("", false),
    ] {
        assert_eq!(ask(&m, "history", json!({ "key": k })).unwrap(), json!(yes), "{k}");
    }
}

#[test]
fn only_messages_with_bytes_move() {
    let m = core();
    assert_eq!(ask(&m, "pick", json!({ "msgs": null })).unwrap(), json!([]));
    assert_eq!(ask(&m, "pick", json!({ "msgs": [] })).unwrap(), json!([]));
    assert_eq!(ask(&m, "pick", json!({ "msgs": [s(false, Some("a")), s(false, None)] })).unwrap(), json!([]));
    assert_eq!(ask(&m, "pick", json!({ "msgs": [s(false, Some("a")), s(true, None), s(true, Some("b"))] })).unwrap(), json!([1, 2]));
}

#[test]
fn a_message_that_landed_in_between_stays() {
    let m = core();
    // Moved m1 and m2; meanwhile m3 landed with bytes of its own.
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("m1"), false), moved(Some("m2"), false)], "fresh": [s(true, Some("m1")), s(false, Some("t")), s(true, Some("m3")), s(true, Some("m2"))] })).unwrap();
    assert_eq!(l, json!({ "refused": false, "write": [[0, 0], [3, 1]] }));
}

#[test]
fn a_message_already_moved_elsewhere_is_not_overwritten() {
    let m = core();
    // m1 lost its bytes in between (another path moved it) — our copy must not
    // lay a second medium over it.
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("m1"), false)], "fresh": [s(false, Some("m1"))] })).unwrap();
    assert_eq!(l, json!({ "refused": false, "write": [] }));
}

#[test]
fn a_removed_or_reordered_history_is_matched_by_id() {
    let m = core();
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), false), moved(Some("b"), false)], "fresh": [s(true, Some("b"))] })).unwrap();
    assert_eq!(l["write"], json!([[0, 1]]));
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), false)], "fresh": [] })).unwrap();
    assert_eq!(l["write"], json!([]));
}

#[test]
fn a_history_no_longer_a_list_is_not_written() {
    let m = core();
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), false)], "fresh": null })).unwrap();
    assert_eq!(l, json!({ "refused": false, "write": null }));
}

#[test]
fn an_id_less_message_stays_inline() {
    let m = core();
    let l = ask(&m, "lay", json!({ "moved": [moved(None, false)], "fresh": [s(true, None)] })).unwrap();
    assert_eq!(l["write"], json!([]));
    // An empty text is still a text id.
    let l = ask(&m, "lay", json!({ "moved": [moved(Some(""), false)], "fresh": [s(true, Some(""))] })).unwrap();
    assert_eq!(l["write"], json!([[0, 0]]));
}

#[test]
fn a_refused_medium_stays_and_keeps_the_marker_down() {
    let m = core();
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), true), moved(Some("b"), false)], "fresh": [s(true, Some("a")), s(true, Some("b"))] })).unwrap();
    assert_eq!(l, json!({ "refused": true, "write": [[1, 1]] }));
    // The same id stored first and refused second: the stored one is laid.
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), false), moved(Some("a"), true)], "fresh": [s(true, Some("a"))] })).unwrap();
    assert_eq!(l, json!({ "refused": true, "write": [[0, 0]] }));
    // Both stored: the later one wins, as in the web's Map.
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("a"), false), moved(Some("a"), false)], "fresh": [s(true, Some("a")), s(true, Some("a"))] })).unwrap();
    assert_eq!(l["write"], json!([[0, 1], [1, 1]]));
}

#[test]
fn ids_that_look_like_object_keys_are_plain_ids() {
    let m = core();
    let l = ask(&m, "lay", json!({ "moved": [moved(Some("__proto__"), false)], "fresh": [s(true, Some("__proto__")), s(true, Some("constructor"))] })).unwrap();
    assert_eq!(l["write"], json!([[0, 0]]));
}

#[test]
fn house_channels_move_only_with_bytes() {
    let m = core();
    let h = ask(&m, "house", json!({ "channels": [["a", [s(false, Some("t"))]], ["b", null], ["c", [s(true, None)]], ["d", []]] })).unwrap();
    assert_eq!(h, json!({ "move": ["c"], "write": true }));
    let h = ask(&m, "house", json!({ "channels": [] })).unwrap();
    assert_eq!(h, json!({ "move": [], "write": false }));
    assert_eq!(ask(&m, "channel", json!({ "kept": [false, true] })).unwrap(), json!(true));
    assert_eq!(ask(&m, "channel", json!({ "kept": [] })).unwrap(), json!(false));
}

#[test]
fn every_note_keeps_the_marker_down() {
    let m = core();
    assert_eq!(ask(&m, "end", json!({ "notes": [] })).unwrap(), json!(true));
    for n in ["refused", "unwritten", "broken"] {
        assert_eq!(ask(&m, "end", json!({ "notes": [n] })).unwrap(), json!(false), "{n}");
    }
    assert!(ask(&m, "end", json!({ "notes": ["done"] })).is_err());
    assert!(ask(&m, "end", json!({ "notes": [""] })).is_err());
    assert!(ask(&m, "end", json!({ "notes": [1] })).is_err());
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("nope", json!({})),
        ("history", json!({ "key": 1 })),
        ("pick", json!({})),
        ("pick", json!({ "msgs": {} })),
        ("pick", json!({ "msgs": [{ "f": 1, "id": null }] })),
        ("pick", json!({ "msgs": [{ "f": true }] })),
        ("pick", json!({ "msgs": [{ "f": true, "id": 5 }] })),
        ("pick", json!({ "msgs": [{ "f": true, "id": null, "fileData": "data:x" }] })),
        ("pick", json!({ "msgs": [null] })),
        ("lay", json!({ "moved": [], "fresh": "x" })),
        ("lay", json!({ "moved": [] })),
        ("lay", json!({ "moved": [{ "id": "a" }], "fresh": [] })),
        ("lay", json!({ "moved": null, "fresh": [] })),
        ("house", json!({ "channels": [["a"]] })),
        ("house", json!({ "channels": [[1, []]] })),
        ("house", json!({ "channels": {} })),
        ("channel", json!({ "kept": [1] })),
        ("end", json!({})),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "chatmediamigration": { "q": "due", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediamigration": { "q": "due", "a": "{" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediamigration": { "q": "due", "a": "{}", "x": 1 } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediamigration": { "a": "{}" } })).is_err());
}
