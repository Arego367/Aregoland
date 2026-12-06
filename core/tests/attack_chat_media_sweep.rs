//! Attacks on the orphan sweep of chat media (4933i part 4, card App part
//! `chatmediasweep`): a marker that only looks recent, keys that only look
//! like a history, a pending-decrypt buffer posing as the house chats, broken
//! or `null` texts that must stop the sweep instead of reading as "nothing
//! referenced", media ids that are no text, an orphan map that is broken or
//! carries odd values, the grace at its edge, ids named like members of
//! `Object.prototype`, and malformed questions — the core answers the safe
//! way or refuses, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000;
const DAY: i64 = 24 * 60 * 60 * 1000;
const GRACE: i64 = 30 * DAY;

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "chatmediasweep": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

/// `collect` over the keys and a text per key `reads` names (missing ones
/// read nothing).
fn collect(m: &AppModel, store: &[(&str, &str)]) -> Value {
    let keys: Vec<&str> = store.iter().map(|(k, _)| *k).collect();
    let reads = ask(m, "reads", json!({ "keys": keys })).unwrap();
    let texts: Vec<Value> = reads.as_array().unwrap().iter().map(|k| store.iter().find(|(s, _)| *s == k.as_str().unwrap()).map_or(Value::Null, |(_, t)| json!(t))).collect();
    ask(m, "collect", json!({ "keys": keys, "texts": texts })).unwrap()
}

fn ids(scan: &Value) -> Value {
    serde_json::from_str(scan["ids"].as_str().unwrap()).unwrap()
}

fn decide(m: &AppModel, seen: Value, named: &[&str], direct: &[&str]) -> (Value, String) {
    let d = ask(m, "decide", json!({ "now": NOW, "seen": seen, "ids": json!(named).to_string(), "listed": [["direct", direct]] })).unwrap();
    let doomed: Value = serde_json::from_str(d["doomed"].as_str().unwrap()).unwrap();
    assert_eq!(d["writes"][0][0], json!("aregoland_chat_media_swept"), "the marker goes first");
    assert_eq!(d["writes"][1][0], json!("aregoland_chat_media_orphans"));
    (doomed, d["writes"][1][1].as_str().unwrap().to_string())
}

#[test]
fn at_most_once_a_day() {
    let m = core();
    let due = |last: Value, now: i64| ask(&m, "due", json!({ "last": last, "now": now })).unwrap();
    assert_eq!(due(Value::Null, NOW), json!(true));
    assert_eq!(due(json!(NOW), NOW), json!(false));
    assert_eq!(due(json!(NOW - DAY + 1), NOW), json!(false));
    assert_eq!(due(json!(NOW - DAY), NOW), json!(true));
    // A marker from the future holds the sweep back until it passed by a day.
    assert_eq!(due(json!(NOW + 365 * DAY), NOW), json!(false));
    for bad in [json!({ "now": NOW }), json!({ "last": "x", "now": NOW }), json!({ "last": 1, "now": "1" })] {
        assert!(ask(&m, "due", bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn only_history_keys_and_the_three_fixed_ones_are_read() {
    let m = core();
    let reads = ask(&m, "reads", json!({ "keys": ["x_aregoland_msg_a", "aregoland_msg_b", "AREGOLAND_MSG_c", "aregoland_msgs_d", "aregoland_msg_"] })).unwrap();
    assert_eq!(reads, json!(["aregoland_msg_b", "aregoland_msg_", "aregoland_delivery_queue", "aregoland_space_chats", "aregoland_space_chat_pending_decrypt"]));
}

#[test]
fn a_broken_text_stops_the_sweep() {
    let m = core();
    // "Nothing read" must never look like "nothing referenced".
    for store in [
        vec![("aregoland_msg_a", "[{\"mediaId\":\"a\"")],
        vec![("aregoland_msg_a", "")],
        vec![("aregoland_msg_a", "[]"), ("aregoland_delivery_queue", "[{")],
        vec![("aregoland_space_chats", "{")],
        vec![("aregoland_space_chats", "{}"), ("aregoland_space_chat_pending_decrypt", "{\"a\":[")],
    ] {
        assert_eq!(collect(&m, &store)["throws"], json!("SyntaxError"), "{store:?}");
    }
    for store in [vec![("aregoland_space_chats", "null")], vec![("aregoland_space_chats", "{}"), ("aregoland_space_chat_pending_decrypt", "null")]] {
        assert_eq!(collect(&m, &store)["throws"], json!("TypeError"), "{store:?}");
    }
    // The first broken one in reading order names the error.
    assert_eq!(collect(&m, &[("aregoland_msg_a", "{"), ("aregoland_space_chats", "null")])["throws"], json!("SyntaxError"));
}

#[test]
fn the_buffer_is_no_source() {
    let m = core();
    let scan = collect(&m, &[("aregoland_space_chat_pending_decrypt", "{\"ch\":[{\"mediaId\":\"p\"}]}")]);
    assert_eq!(scan["origins"], json!([]));
    assert_eq!(ids(&scan), json!(["p"]));
    let scan = collect(&m, &[("aregoland_space_chats", "{}"), ("aregoland_msg_x", "null")]);
    assert_eq!(scan["origins"], json!(["direct", "space"]));
    // An empty house chats text is no source; a listed history reading nothing is.
    let scan = collect(&m, &[("aregoland_space_chats", "")]);
    assert_eq!(scan["origins"], json!([]));
}

#[test]
fn every_place_that_names_a_medium_is_read() {
    let m = core();
    let scan = collect(
        &m,
        &[
            ("aregoland_msg_a", r#"[{"mediaId":"h"},null,5,{"mediaId":""},{"mediaId":7},{"mediaId":"h"}]"#),
            ("aregoland_delivery_queue", r#"[{"family":"file","order":{"mediaId":"q"}},{"family":"text","order":{"mediaId":"t"}},{"family":"file","order":"x"}]"#),
            ("aregoland_space_chats", r#"{"ch":[{"mediaId":"s"}],"x":{"mediaId":"no"}}"#),
            ("aregoland_space_chat_pending_decrypt", r#"[[{"mediaId":"p"}]]"#),
        ],
    );
    assert_eq!(ids(&scan), json!(["h", "q", "s", "p"]));
}

#[test]
fn a_named_medium_never_falls() {
    let m = core();
    let (doomed, map) = decide(&m, json!(format!("{{\"a\":{}}}", NOW - 100 * DAY)), &["a"], &["a", "b"]);
    assert_eq!(doomed, json!([]));
    assert_eq!(map, format!("{{\"b\":{NOW}}}"));
}

#[test]
fn an_orphan_falls_only_after_the_grace() {
    let m = core();
    let seen = json!(format!("{{\"a\":{},\"b\":{},\"c\":{}}}", NOW - GRACE + 1, NOW - GRACE, NOW + DAY));
    let (doomed, map) = decide(&m, seen, &[], &["a", "b", "c", "d"]);
    assert_eq!(doomed, json!(["b"]));
    assert_eq!(map, format!("{{\"a\":{},\"c\":{},\"d\":{NOW}}}", NOW - GRACE + 1, NOW + DAY));
}

#[test]
fn a_broken_orphan_map_starts_the_grace_again() {
    let m = core();
    for seen in [json!("{\"a\":1"), json!(""), json!("[1]"), json!("null"), json!("5"), Value::Null] {
        let (doomed, map) = decide(&m, seen.clone(), &[], &["a"]);
        assert_eq!(doomed, json!([]), "{seen}");
        assert_eq!(map, format!("{{\"a\":{NOW}}}"), "{seen}");
    }
}

#[test]
fn odd_orphan_values_count_as_javascript_counts_them() {
    let m = core();
    // `now - []` is `now`: past the grace at once; `now - {}` is NaN: never.
    let (doomed, map) = decide(&m, json!(r#"{"e":[],"o":{},"n":null,"t":"x","z":false}"#), &[], &["e", "o", "n", "t", "z"]);
    assert_eq!(doomed, json!(["e", "z"]));
    assert_eq!(map, format!("{{\"o\":{{}},\"n\":{NOW},\"t\":\"x\"}}"));
}

#[test]
fn prototype_names_are_not_read_from_the_prototype() {
    let m = core();
    let (doomed, map) = decide(&m, Value::Null, &[], &["constructor", "__proto__", "toString", "x"]);
    assert_eq!(doomed, json!([]));
    assert_eq!(map, format!("{{\"x\":{NOW}}}"));
    let (doomed, map) = decide(&m, json!(format!("{{\"__proto__\":{},\"toString\":1}}", NOW - 1)), &[], &["__proto__", "toString"]);
    assert_eq!(doomed, json!(["toString"]));
    assert_eq!(map, "{}");
}

#[test]
fn index_ids_are_written_first() {
    let m = core();
    let (_, map) = decide(&m, Value::Null, &[], &["b", "10", "2", "01", "4294967295"]);
    assert_eq!(map, format!("{{\"2\":{NOW},\"10\":{NOW},\"b\":{NOW},\"01\":{NOW},\"4294967295\":{NOW}}}"));
}

#[test]
fn a_lone_surrogate_id_comes_back_as_it_went() {
    let m = core();
    let scan = collect(&m, &[("aregoland_msg_a", r#"[{"mediaId":"\ud800"}]"#)]);
    assert_eq!(scan["ids"], json!(r#"["\ud800"]"#));
    // Named, so it stays — the id text is handed back as it came.
    let a = format!(r#"{{"now":{NOW},"seen":null,"ids":{},"listed":[["direct",["\ud800","\udc00"]]]}}"#, json!(scan["ids"]));
    let d = m.query(Card::App, json!({ "chatmediasweep": { "q": "decide", "a": a } })).unwrap();
    assert_eq!(d["doomed"], json!("[]"));
    assert_eq!(d["writes"][1][1], json!(format!(r#"{{"\udc00":{NOW}}}"#)));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("nope", json!({})),
        ("reads", json!({ "keys": "x" })),
        ("reads", json!({ "keys": [1] })),
        ("collect", json!({ "keys": [], "texts": [] })),
        ("collect", json!({ "keys": [], "texts": [null, null, 5] })),
        ("decide", json!({ "now": 1.5, "seen": null, "ids": "[]", "listed": [] })),
        ("decide", json!({ "now": NOW, "seen": 5, "ids": "[]", "listed": [] })),
        ("decide", json!({ "now": NOW, "seen": null, "ids": [], "listed": [] })),
        ("decide", json!({ "now": NOW, "seen": null, "ids": "[1]", "listed": [] })),
        ("decide", json!({ "now": NOW, "seen": null, "ids": "[]", "listed": [["house", []]] })),
        ("decide", json!({ "now": NOW, "seen": null, "ids": "[]", "listed": [["direct", [1]]] })),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "chatmediasweep": { "q": "due", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "chatmediasweep": { "q": "due", "a": "{" } })).is_err());
}
