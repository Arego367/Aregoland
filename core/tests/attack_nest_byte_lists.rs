//! Attacks on card 10's Nest byte lists (5200e,
//! `core/src/cards/cloud/nest_transport.rs`): an address of another scheme, a
//! refusal that is no `unauthorized`, a settings answer that claims plain
//! content in a form it should not, a sealed row without its meta or of
//! another area, a plain row with a hash of the wrong form, a second copy of a
//! content overriding the first, a folder entry of the wrong form, a sealed
//! folder row that did not open to its id, a removal of a path the plain list
//! never held, and a drop counted done when one half failed. Each asserts the
//! safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestTransport": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

const H1: &str = "1111111111111111111111111111111111111111111111111111111111111111";
const H2: &str = "2222222222222222222222222222222222222222222222222222222222222222";

#[test]
fn only_http_addresses_are_kept() {
    let u = |p: &str| q(json!({ "q": "endpointUrl", "protocol": p, "origin": "x://h", "pathname": "/a//" }));
    assert_eq!(u("https:"), json!("x://h/a"));
    for p in ["ftp:", "javascript:", "file:", "HTTP:", ""] {
        assert_eq!(u(p), Value::Null, "{p}");
    }
}

#[test]
fn only_unauthorized_is_the_refusal() {
    let s = |status: u32, ok: bool, error: Value| q(json!({ "q": "settingsState", "status": status, "ok": ok, "error": t(error) }));
    assert_eq!(s(401, false, json!("unauthorized")), "unauthorized");
    assert_eq!(s(401, false, json!("clock_skew")), "unreachable");
    assert_eq!(s(403, false, json!("unauthorized")), "unreachable");
    assert_eq!(s(200, true, Value::Null), "read");
}

#[test]
fn a_reseal_only_on_a_sealing_nest_with_plain_content_left() {
    let r = |s: Value| q(json!({ "q": "settingsRead", "s": t(s) }));
    assert_eq!(r(json!({ "legacyLeft": { "rows": 9 } }))["reseal"], false);
    assert_eq!(r(json!({ "rest": "1", "legacyLeft": { "rows": 9 } }))["reseal"], false);
    assert_eq!(r(json!({ "rest": 1, "legacyLeft": { "rows": 0, "objects": 5 } }))["reseal"], false);
    assert_eq!(r(json!({ "rest": 1, "legacyLeft": { "rows": null, "objects": 5 } }))["reseal"], true);
    assert_eq!(r(json!({ "rest": 1, "legacyLeft": { "files": null } }))["reseal"], true);
    assert_eq!(r(json!({ "rest": 1, "legacyLeft": {} }))["reseal"], false);
    assert_eq!(r(json!({ "rest": 1, "deviceId": "" }))["bind"], Value::Null);
    assert_eq!(r(Value::Null)["ok"], false);
}

#[test]
fn rows_count_only_in_their_form() {
    let row = |o: Value, sealed: bool, m: Value, area: Value| q(json!({ "q": "objectRow", "o": t(o), "sealed": sealed, "m": t(m), "area": t(area) }));
    assert_eq!(row(json!({ "addr": "a", "meta": "x" }), true, Value::Null, Value::Null), Value::Null);
    assert_eq!(row(json!({ "addr": "a" }), true, json!({ "hash": H1, "area": "videos" }), json!("photos")), Value::Null);
    assert_eq!(row(json!({ "hash": "AB".repeat(32) }), false, Value::Null, Value::Null), Value::Null);
    assert_eq!(row(json!({ "hash": H1, "area": "folders" }), false, Value::Null, Value::Null)["area"], "documents");
    assert_eq!(q(json!({ "q": "objectKind", "o": t(json!({ "addr": "a", "meta": 5 })) })), "plain");
}

#[test]
fn the_first_copy_wins_newest_first() {
    let lists = json!([[{ "hash": H1, "storedAt": "2026-01-01", "source": "n1" }], [{ "hash": H1, "storedAt": "2026-12-01", "source": "n2" }, { "hash": H2, "storedAt": "2026-06-01", "source": "n2" }]]);
    let got = q(json!({ "q": "objectsMerge", "lists": t(lists) }));
    assert_eq!(got.as_array().unwrap().len(), 2);
    assert_eq!((got[0]["hash"].clone(), got[1]["source"].clone()), (json!(H2), json!("n1")));
}

#[test]
fn folder_entries_of_the_wrong_form_stay_out() {
    assert_eq!(q(json!({ "q": "folderRawOk", "raw": t(json!({ "id": "i", "addr": 5, "meta": "m" })) })), false);
    assert_eq!(q(json!({ "q": "folderMetaOk", "m": t(json!({ "path": "a", "hash": "XY" })) })), false);
    assert_eq!(q(json!({ "q": "folderMetaOk", "m": t(json!({ "path": 5, "hash": H1 })) })), false);
    let e = q(json!({ "q": "folderEntries", "legacy": t(json!([{ "path": "a", "hash": H1 }])), "sealed": t(json!([{ "path": "a", "hash": H2, "ctHash": "short" }])) }));
    assert_eq!((e["entries"][0]["hash"].clone(), e["ct"].clone()), (json!(H2), json!([])));
}

#[test]
fn a_sealed_folder_row_counts_only_when_it_opened_to_its_id() {
    let rows = json!([{ "f": { "id": "x", "meta": "m", "count": 9 }, "m": { "id": "F1" }, "idOk": false }]);
    assert_eq!(q(json!({ "q": "folderList", "rows": t(rows) })), json!([]));
    assert_eq!(q(json!({ "q": "folderRow", "f": t(json!({ "id": "x", "meta": "" })) })), "skip");
}

#[test]
fn only_known_plain_paths_leave_the_plain_list() {
    let out = q(json!({ "q": "legacyOut", "remove": t(json!(["a", "b", "../c"])), "known": t(json!(["b"])) }));
    assert_eq!(out, json!(["b"]));
    assert_eq!(q(json!({ "q": "entryWaits", "known": false })), true);
}

#[test]
fn a_drop_or_upload_counts_only_when_whole() {
    assert_eq!(q(json!({ "q": "dropOk", "sealed": true, "legacy": false })), false);
    assert_eq!(q(json!({ "q": "folderArrived", "kind": "ok", "ctHash": t(Value::Null) })), false);
    assert_eq!(q(json!({ "q": "folderArrived", "kind": "full", "ctHash": t(json!(H1)) })), false);
    assert_eq!(q(json!({ "q": "folderArrived", "kind": "ok", "ctHash": t(json!(H1)) })), true);
}
