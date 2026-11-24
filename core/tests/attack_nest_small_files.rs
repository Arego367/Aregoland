//! Attacks on card 10's small Nest files (5200z): a stored window from
//! before 4889 — or one whose seal mark is forged as `"1"` or `true` — never
//! counts as held and is never opened; a carried rest body whose key is not
//! 32 bytes or whose hash is not 64 lower hex is never opened; a byte fetch
//! takes no hash of another form (no path, no upper case, no line break); an
//! answer that does not list this device prunes nobody's Nest choice; a piece
//! that does not fit its place is never sealed or opened.

use std::sync::Arc;

use aregoland_core::formats::nest_rest as rest;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::Cloud, json!({ "nestPieces": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

#[test]
fn a_window_without_the_seal_mark_is_never_held_or_opened() {
    let m = model();
    let rows = json!([
        { "key": "k0", "win": 0, "sealed": 1, "blob": true },
        { "key": "k1", "win": 1, "blob": true },
        { "key": "k2", "win": 2, "sealed": "1", "blob": true },
        { "key": "k3", "win": 3, "sealed": true, "blob": true },
        { "key": "k4", "win": 4, "sealed": 1, "blob": false },
    ]);
    let s = ask(&m, json!({ "q": "windowRows", "rows": rows }));
    assert_eq!(s["held"], json!([0, 4]), "a window from before 4889 counted as held");
    assert_eq!(s["legacy"], json!(["k1", "k2", "k3"]), "a forged seal mark was trusted");
    assert_eq!(s["open"], json!(["k0"]), "a row without a sealed blob was opened");
}

#[test]
fn a_carried_body_of_another_form_is_never_opened() {
    let m = model();
    let key = "A".repeat(43) + "=";
    let sha = "ab".repeat(32);
    let form = |k: Value, size: Value, h: Value| ask(&m, json!({ "q": "carriedRest", "rest": { "key": k, "size": size, "sha": h } }));
    assert!(form(json!(key), json!(10), json!(sha)).is_object());
    assert!(form(json!("A".repeat(42) + "=="), json!(10), json!(sha)).is_null(), "a 31-byte key was taken");
    assert!(form(json!("A".repeat(44)), json!(10), json!(sha)).is_null(), "a 33-byte key was taken");
    assert!(form(json!(key), json!(10), json!(sha.to_uppercase())).is_null(), "an upper-case hash was taken");
    assert!(form(json!(key), json!(10.5), json!(sha)).is_null(), "a size not whole was taken");
    assert!(ask(&m, json!({ "q": "carriedRest", "rest": null })).is_null(), "a null form opened as the contact's own body");
    assert_eq!(ask(&m, json!({ "q": "carriedRest" })), json!("plain"));
}

#[test]
fn a_byte_fetch_takes_only_a_content_hash() {
    let m = model();
    let h = "ab".repeat(32);
    assert_eq!(ask(&m, json!({ "q": "contentHash", "hash": h })), json!(true));
    for bad in [format!("{h}\n"), h.to_uppercase(), format!("../{}", &h[3..]), h[1..].to_string(), json!(5).to_string()] {
        assert_eq!(ask(&m, json!({ "q": "contentHash", "hash": bad })), json!(false), "{bad:?} was fetched");
    }
}

#[test]
fn a_waiting_file_without_medium_or_hash_goes_nowhere() {
    let m = model();
    assert!(ask(&m, json!({ "q": "transitUpload", "order": { "mediaId": 4, "hash": "x" } })).is_null());
    assert!(ask(&m, json!({ "q": "transitUpload", "order": { "mediaId": "m", "hash": 4 } })).is_null());
    assert!(ask(&m, json!({ "q": "transitUpload" })).is_null());
    assert_eq!(ask(&m, json!({ "q": "transitUpload", "order": { "mediaId": "m", "hash": "x", "fileMime": 3 } }))["mime"], json!("application/octet-stream"));
}

#[test]
fn an_answer_that_does_not_list_this_device_prunes_nobody() {
    let mut m = model();
    let record = json!({ "deviceId": "dev-b", "placements": {}, "updatedAt": "2026-11-24T10:00:00.000Z" }).to_string();
    m.act(Card::Cloud, json!({ "nestPlacements": { "op": "merge", "self": "dev-a", "record": record } })).unwrap();
    for answer in [json!("unanswered"), json!("missing"), Value::Null, json!(true)] {
        let r = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "prune", "self": "dev-a", "answer": answer, "allowed": [] } })).unwrap();
        assert_eq!(r, json!(false), "{answer} pruned a sibling's choice");
    }
    let r = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "prune", "self": "dev-a", "allowed": [] } })).unwrap();
    assert_eq!(r, json!(false), "a prune without an answer dropped something");
    let r = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "prune", "self": "dev-a", "answer": "listed", "allowed": [] } })).unwrap();
    assert_eq!(r, json!(true), "a listed answer did not prune the unlinked device");
}

#[test]
fn a_piece_that_does_not_fit_is_never_taken() {
    let piece = rest::REST_PIECE;
    assert!(rest::piece_fits(piece, false) && rest::piece_fits(1, true) && rest::piece_fits(0, true));
    assert!(!rest::piece_fits(piece + 1, true), "an over-long last piece was taken");
    assert!(!rest::piece_fits(piece - 1, false), "a short piece before the end was taken");
    assert!(!rest::sealed_piece_fits(rest::REST_TAG - 1), "a piece without its tag was taken");
    assert!(!rest::sealed_piece_fits(piece + rest::REST_TAG + 1), "an over-long sealed piece was taken");
    assert!(rest::sealed_piece_fits(rest::REST_TAG) && rest::sealed_piece_fits(piece + rest::REST_TAG));
}
