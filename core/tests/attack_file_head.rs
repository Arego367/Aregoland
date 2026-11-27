//! Attacks on the file head announcement and the buffered chunk slots (4931ah,
//! `core/src/cards/app/file_rx.rs`). A head without a text id is never
//! announced, fields that are no text never reach the chat bubble; a chunk
//! index names a slot only inside the count and only in its canonical text —
//! never `"length"`, a padded or hexadecimal text, a huge or negative number.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "filerx": { "q": q, "a": a.to_string() } })).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn heads_without_a_text_id_or_with_odd_fields() {
    let m = model();
    for id in [json!(""), json!(5), json!(null), json!(["f"])] {
        assert_eq!(ask(&m, "head", json!({ "head": { "chunkId": id } }))["v"], json!("none"), "{id}");
    }
    let h = ask(&m, "head", json!({ "head": { "chunkId": "f", "fileName": { "x": 1 }, "groupId": 3, "size": "9" } }));
    assert_eq!(serde_json::from_str::<Value>(h["info"].as_str().unwrap()).unwrap(), json!({ "chunkId": "f" }));
}

#[test]
fn slots_only_inside_the_count_and_canonical() {
    let m = model();
    let slot = |idx: Value| ask(&m, "slot", json!({ "idx": idx, "length": 3 }))["slot"].clone();
    for idx in [json!("length"), json!(" 1"), json!("01"), json!("0x1"), json!(3), json!(-1), json!(4_294_967_296u64), json!(1.5), json!(true)] {
        assert_eq!(slot(idx.clone()), Value::Null, "{idx}");
    }
    assert_eq!(slot(json!(2)), json!(2));
    assert_eq!(slot(json!("2")), json!(2));
}
