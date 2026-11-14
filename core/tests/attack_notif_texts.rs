//! Attacks on the merge of the pushed notification texts (4454bd, card 0's
//! part `delivery`): a text that drops the name out of a line, one that is
//! only invisible space, an overlong one counted the wrong way, keys and
//! shapes nobody asked for.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn merge(m: &AppModel, pushed: Value) -> Result<Value, ()> {
    let defaults = json!([["a", "Neue Nachricht"], ["b", "Verpasster Anruf von %1$s"]]);
    match m.query(Card::App, json!({ "delivery": { "q": "ntTexts", "defaults": defaults, "pushed": pushed } })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// A line that carries a name keeps it; a pushed text cannot drop it.
#[test]
fn the_placeholder_stays_in_the_line() {
    let m = model();
    assert_eq!(merge(&m, json!(json!({ "b": "Missed call" }).to_string())).unwrap()["b"], "Verpasster Anruf von %1$s");
    assert_eq!(merge(&m, json!(json!({ "b": "Missed call from %1$s" }).to_string())).unwrap()["b"], "Missed call from %1$s");
    assert_eq!(merge(&m, json!(json!({ "b": "Missed call from %1$" }).to_string())).unwrap()["b"], "Verpasster Anruf von %1$s");
}

/// Only invisible space is no text; the limit counts as JavaScript counts.
#[test]
fn blank_and_overlong_keep_the_german() {
    let m = model();
    assert_eq!(merge(&m, json!(json!({ "a": "\u{feff}\u{3000}\u{2029}" }).to_string())).unwrap()["a"], "Neue Nachricht");
    assert_eq!(merge(&m, json!(json!({ "a": "\u{85}" }).to_string())).unwrap()["a"], "\u{85}", "NEL is no space to JavaScript");
    assert_eq!(merge(&m, json!(json!({ "a": "😀".repeat(151) }).to_string())).unwrap()["a"], "Neue Nachricht", "302 UTF-16 units");
    assert_eq!(merge(&m, json!(json!({ "a": "ü".repeat(300) }).to_string())).unwrap()["a"], "ü".repeat(300), "300 units, 600 bytes");
}

/// Unknown keys never appear; the table's order and keys stay.
#[test]
fn only_known_keys_in_the_table_order() {
    let m = model();
    let out = merge(&m, json!(json!({ "z": "fremd", "__proto__": "x", "a": "New" }).to_string())).unwrap();
    assert_eq!(out, json!({ "a": "New", "b": "Verpasster Anruf von %1$s" }));
    assert_eq!(merge(&m, Value::Null).unwrap(), json!({ "a": "Neue Nachricht", "b": "Verpasster Anruf von %1$s" }));
    assert_eq!(merge(&m, json!("nicht json")).unwrap()["a"], "Neue Nachricht");
}

/// Shapes the face does not know are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(merge(&m, json!({ "a": "x" })).is_err(), "pushed is its text");
    assert!(m.query(Card::App, json!({ "delivery": { "q": "ntTexts", "defaults": [["a"]], "pushed": null } })).is_err());
    assert!(m.query(Card::App, json!({ "delivery": { "q": "ntTexts", "defaults": [], "pushed": null, "x": 1 } })).is_err());
}
