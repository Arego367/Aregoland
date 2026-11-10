//! Attacks on the account card's device notes (4455b). What an attacker
//! controls: the registry's answer about this device (unsigned — the server
//! could lie, or a clock could be set), a contact's shared device list (it can
//! name any device, mine too), the proven attestations of ANOTHER contact,
//! the shape of a question or an action, and the stored lists.
//!
//! * The unlisted hint never comes from one burst of answers, nor from a clock
//!   jump; a clock run back drops the evidence.
//! * A contact's list never names my own device or a sibling it does not
//!   prove; another contact's proof does not count for it.
//! * The cert hint stays silent for a software or unknown key type and counts
//!   a cert of another key as missing.
//! * Questions and actions with unknown members or variants are refused.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_794_042_000_000;
const HOUR: i64 = 3_600_000;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "deviceNotes": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "deviceNotes": a })).map_err(|e| e.to_string())
    }
    fn put(&self, k: &LocalKey, v: &Value) {
        self.store.put(k, v.to_string().as_bytes()).unwrap();
    }
    fn tick(&self, ms: i64) {
        self.now.fetch_add(ms, Ordering::SeqCst);
    }
    fn missing(&mut self) -> bool {
        self.act(json!({ "op": "registry", "state": "missing" })).unwrap();
        self.ask(json!({ "q": "unlisted" })).unwrap() == json!(true)
    }
    fn profile(&self, device: &str, attested: Value) -> Value {
        let out = self.ask(json!({ "q": "profile", "device": device, "attested": attested })).unwrap();
        out.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
    }
}

#[test]
fn a_burst_of_answers_never_shows_the_hint() {
    let mut r = rig();
    for _ in 0..500 {
        assert!(!r.missing(), "a burst counts once");
        r.tick(60_000);
    }
}

#[test]
fn a_clock_jump_never_fills_the_day() {
    let mut r = rig();
    assert!(!r.missing());
    r.tick(HOUR);
    assert!(!r.missing());
    // Years ahead: counted as half a day only.
    r.tick(10 * 365 * 24 * HOUR);
    assert!(!r.missing(), "three answers, but only half a day and an hour of span");
}

#[test]
fn a_clock_run_back_drops_the_evidence() {
    let mut r = rig();
    for _ in 0..5 {
        r.missing();
        r.tick(12 * HOUR);
    }
    assert!(r.missing(), "a real day of absence shows the hint");
    r.tick(-13 * HOUR);
    assert!(!r.missing(), "the clock ran back: dropped");
    assert_eq!(r.store.get(&keys::AREGOLAND_DEVICE_UNLISTED).unwrap(), None);
}

#[test]
fn forged_evidence_with_texts_counts_as_none() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_DEVICE_UNLISTED, &json!({ "lastAt": T0.to_string(), "count": "9", "spanMs": "999999999" }));
    assert_eq!(r.ask(json!({ "q": "unlisted" })).unwrap(), json!(false));
    r.put(&keys::AREGOLAND_DEVICE_UNLISTED, &json!({ "lastAt": T0, "count": 1e308, "spanMs": 1e308 }));
    assert_eq!(r.ask(json!({ "q": "unlisted" })).unwrap(), json!(true), "finite numbers are read as they are — the hint only, never a lock");
    assert_eq!(r.act(json!({ "op": "registry", "state": "listed" })).unwrap(), json!({ "changed": true }));
    assert_eq!(r.ask(json!({ "q": "unlisted" })).unwrap(), json!(false));
}

#[test]
fn a_contact_list_never_names_my_device_or_an_unproven_sibling() {
    let r = rig();
    r.put(&keys::AREGOLAND_ACCOUNT_DEVICES, &json!({ "MINE": { "deviceId": "MINE" } }));
    r.put(&keys::AREGOLAND_CONTACT_DEVICE_ROSTERS, &json!({
        "EVE": { "devices": [{ "deviceId": "EVE", "name": "Eve", "profileAt": "2026-11-01T08:00:00.000Z" }, { "deviceId": "MINE", "name": "Eves Name für dein Handy", "profileAt": "2026-11-05T08:00:00.000Z" }, { "deviceId": "SIB", "name": "behauptet", "profileAt": "2026-11-05T08:00:00.000Z" }] },
        "BOB": { "devices": [{ "deviceId": "BOB", "name": "Bob", "profileAt": "2026-11-01T08:00:00.000Z" }] },
    }));
    assert_eq!(r.profile("MINE", json!({})), Value::Null, "my own device is not Eve's to name");
    assert_eq!(r.profile("SIB", json!({})), Value::Null, "a claimed sibling is not taken");
    assert_eq!(r.profile("SIB", json!({ "BOB": ["SIB"] })), Value::Null, "Bob's proof does not count for Eve's list");
    assert_eq!(r.profile("SIB", json!({ "EVE": ["SIB"] }))["name"], json!("behauptet"), "proven by Eve's own attestation: taken");
    assert_eq!(r.profile("EVE", json!({}))["name"], json!("Eve"));
}

#[test]
fn the_cert_hint_stays_silent_where_nothing_is_lost() {
    let r = rig();
    r.put(&keys::AREGOLAND_ACCOUNT_DEVICES, &json!({ "ME": { "deviceId": "ME" }, "TWO": { "deviceId": "TWO" } }));
    let hint = |key_type: Value, children: u32| r.ask(json!({ "q": "certHint", "device": "ME", "keyType": key_type, "child": false, "children": children, "contacts": 0, "inGroup": [] })).unwrap();
    assert_eq!(hint(json!("jwk"), 1), json!("none"), "a software key certifies itself");
    assert_eq!(hint(json!("WebAuthn"), 1), json!("none"), "only the exact touch type");
    assert_eq!(hint(Value::Null, 1), json!("none"));
    assert_eq!(hint(json!("webauthn"), 1), json!("guardian"));
    // A device outside the account's roster in `inGroup` does not count.
    let out = r.ask(json!({ "q": "certHint", "device": "ME", "keyType": "webauthn", "child": false, "children": 0, "contacts": 0, "inGroup": ["STRANGER"] })).unwrap();
    assert_eq!(out, json!("none"), "only the account's own devices count for the group case");
}

#[test]
fn malformed_questions_and_actions_are_refused() {
    let mut r = rig();
    assert!(r.ask(json!({ "q": "unlisted", "extra": 1 })).is_err());
    assert!(r.ask(json!({ "q": "profile", "device": "X", "attested": { "K": "notalist" } })).is_err());
    assert!(r.ask(json!({ "q": "profile", "device": "X", "attested": { "K": [5] } })).is_err());
    assert!(r.ask(json!({ "q": "certHint", "device": "ME" })).is_err());
    assert!(r.act(json!({ "op": "note", "list": "everything", "device": "D" })).is_err());
    assert!(r.act(json!({ "op": "dismiss", "list": "removed" })).is_err());
    assert!(r.act(json!({ "op": "registry", "state": "lock" })).is_err(), "no state locks");
    assert!(r.act(json!({ "op": "wipe" })).is_err());
    assert_eq!(r.store.get(&keys::AREGOLAND_REMOVED_DEVICES).unwrap(), None, "nothing written by a refusal");
}

#[test]
fn a_note_without_a_device_writes_nothing() {
    let mut r = rig();
    assert_eq!(r.act(json!({ "op": "note", "list": "removed", "device": "", "name": "x", "lock": true })).unwrap(), json!({ "note": null, "stored": false }));
    assert_eq!(r.store.get(&keys::AREGOLAND_REMOVED_DEVICES).unwrap(), None);
}
