//! Attacks on card 10's folder round (5200i, `core/src/cards/cloud/folder_sync.rs`):
//! a proof asked for a file whose hash the Nest does not list, a stale state
//! hash used for a changed file, an agreed state taken for a file that
//! changed meanwhile or with another hash, and an entry kept that is not here
//! under „Behalten". Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(name: &str, input: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "folderSync": { "q": name, "input": input.to_string() } })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

#[test]
fn a_proof_only_for_the_hash_the_nest_lists() {
    let got = q("proofCandidates", json!({ "local": [{ "path": "a", "size": 1, "mtime": 1, "hash": "H" }], "state": [], "nest": [{ "path": "a", "hash": "X" }, { "path": "b", "hash": "H" }] }));
    assert_eq!(got, json!([]));
    let stale = q("proofCandidates", json!({ "local": [{ "path": "a", "size": 1, "mtime": 2 }], "state": [{ "path": "a", "hash": "H", "size": 1, "mtime": 1 }], "nest": [{ "path": "a", "hash": "H" }] }));
    assert_eq!(stale, json!([]));
}

#[test]
fn the_agreed_state_holds_only_what_both_sides_hold() {
    let base = json!({ "after": [{ "path": "a", "hash": "H" }, { "path": "b", "hash": "N" }, { "path": "c", "hash": "C" }], "now": [{ "path": "a", "size": 5, "mtime": 6 }, { "path": "b", "size": 1, "mtime": 1 }], "local": [{ "path": "a", "hash": "H" }, { "path": "b", "hash": "OLD" }], "state": [], "download": [], "mode": "keep" });
    assert_eq!(q("agreedState", base.clone()), json!([{ "path": "a", "hash": "H", "size": 5, "mtime": 6 }]));
    let mut only = base;
    only["mode"] = json!("nestOnly");
    let got = q("agreedState", only);
    assert_eq!(got.as_array().unwrap().len(), 2); // c (not here) is kept under „Nur im Nest", b (another hash) never
    assert_eq!(got[1]["path"], "c");
}

#[test]
fn unknown_extensions_go_as_bytes() {
    for p in ["a.exe", "a", "a.JPG.", "a.svg"] {
        assert_eq!(q("mimeOf", json!({ "path": p })), json!("application/octet-stream"), "{p}");
    }
    assert_eq!(q("mimeOf", json!({ "path": "x/Y.MoV" })), json!("video/quicktime"));
}
