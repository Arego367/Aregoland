//! Attacks on card 10's piece readers (5200q, `core/src/cards/cloud/nest_upload.rs`):
//! ranges that are no ranges, a size the Nest does not say as a number, a
//! piece of the wrong length taken, an empty window counted as read, the
//! fingerprint skipped, a plain Nest that sends empty pieces forever, and a
//! copy outside the range. Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestUpload": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

#[test]
fn no_range_no_request() {
    for (o, l) in [(json!(-1), json!(1)), (json!(1.5), json!(1)), (json!(1), json!(-1)), (json!("1"), json!(1)), (json!(9007199254740992.0), json!(1)), (Value::Null, json!(1))] {
        assert_eq!(q(json!({ "q": "rangeOk", "offset": o.to_string(), "length": l.to_string() })), false, "{o} {l}");
    }
    assert_eq!(q(json!({ "q": "rangeOk", "offset": "0", "length": "0" })), true);
}

#[test]
fn a_size_must_be_a_non_negative_number() {
    for h in [json!("abc"), json!("-5"), json!("Infinity"), json!("1e999"), json!("NaN")] {
        assert_eq!(q(json!({ "q": "sizeHeader", "header": h.to_string() })), Value::Null, "{h}");
    }
}

#[test]
fn pieces_and_windows_of_the_wrong_form_end_the_read() {
    assert_eq!(q(json!({ "q": "pieceFits", "opened": true, "len": 10, "want": 11 })), false);
    assert_eq!(q(json!({ "q": "pieceFits", "opened": false, "len": 11, "want": 11 })), false);
    assert_eq!(q(json!({ "q": "windowGot", "got": true, "missing": false, "len": 0 })), false);
    assert_eq!(q(json!({ "q": "wholeOk", "got": "a", "want": "b" })), false);
    assert_eq!(q(json!({ "q": "legacyPiece", "len": 0, "offset": 5, "size": 10 })), false);
    assert_eq!(q(json!({ "q": "legacyRangeMore", "pieceLen": 0, "at": 5, "end": 10, "total": "\"99\"" })), false);
    assert_eq!(q(json!({ "q": "legacyRangeMore", "pieceLen": 5, "at": 5, "end": 10, "total": "\"x\"" })), true);
}

#[test]
fn a_copy_stays_inside_the_range() {
    // piece 1 starts at 1 MiB; a range [1 MiB - 10, 1 MiB + 20) takes its first 20 bytes at 10.
    let c = q(json!({ "q": "rangeCopy", "i": 1, "pieceLen": 1048576, "offset": 1048566, "end": 1048596 }));
    assert_eq!(c, json!({ "from": 0, "to": 20, "at": 10 }));
    assert_eq!(q(json!({ "q": "rangeCopy", "i": 3, "pieceLen": 10, "offset": 0, "end": 5 })), Value::Null);
    assert_eq!(q(json!({ "q": "windowAsk", "fetchedTo": 100, "stopAt": 150, "pieceBytes": 1000 })), json!(50));
}
