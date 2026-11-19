//! Attacks on the Menschen list order (4458ac): an unread row is never sunk
//! below a quiet one, a never-called row never rises above a called one, a
//! control packet's preview is always emptied — and only a message's.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn ask(q: Value) -> Value {
    rig().ask("listOrder", q).unwrap()
}

#[test]
fn unread_and_missed_rise_whatever_the_time() {
    let rows = json!([[0, 0, 9_999_999, 0, 0], [0, 1, 1, 0, 1], [1, 0, 2, 0, 2]]);
    assert_eq!(ask(json!({ "q": "sort", "mode": "activity", "rows": rows })), json!([2, 1, 0]));
}

#[test]
fn a_never_called_row_stays_below_and_equal_rows_keep_their_place() {
    let rows = json!([[0, 0, null, 0, 0], [0, 0, null, 5, 1], [0, 0, null, 0, 0], [0, 0, null, 9, 2]]);
    assert_eq!(ask(json!({ "q": "sort", "mode": "calls", "rows": rows })), json!([3, 1, 0, 2]));
    assert_eq!(ask(json!({ "q": "sort", "mode": "za", "rows": rows })), json!([3, 1, 0, 2]));
    assert_eq!(ask(json!({ "q": "sort", "mode": "whatever", "rows": rows })), Value::Null);
}

#[test]
fn only_a_messages_control_preview_is_emptied() {
    let out = ask(json!({ "q": "guard", "types": ["message", "call", "message", null], "control": [true, true, false, true] }));
    assert_eq!(out, json!([0]));
    assert_eq!(ask(json!({ "q": "rowName", "named": "Unbekannt", "unknown": "Unbekannt", "peer": "Ben" })), json!("Ben"));
    assert_eq!(ask(json!({ "q": "rowName", "named": "Anna", "unknown": "Unbekannt", "peer": "Ben" })), json!("Anna"));
}
