//! Attacks on the account card's guardian mirror part (3900s): what a
//! guardian set at a child arrives from outside — a sister device's sync, the
//! child's report — and must not be bent by it: a stamp in the future that
//! would win every later comparison, an older or equal state replayed, a
//! report with a level outside the catalogue or a payload of the wrong shape,
//! a selection taken back that survives under another of the child's ids,
//! junk in the stores, a house list that claims a guardian where none is,
//! malformed calls.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_534_400_000; // 2026-11-01T12:00:00Z
const LEVELS: [u32; 5] = [0, 6, 12, 16, 18];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

fn iso(min: i64) -> String {
    let ms = NOW + min * 60_000;
    let s = ms / 1000;
    let (h, m) = ((s / 3600) % 24, (s / 60) % 60);
    // Only minutes around noon of 2026-11-01 are used.
    format!("2026-11-01T{h:02}:{m:02}:{:02}.000Z", s % 60)
}

fn who(child: &str) -> Value {
    json!({ "child": child, "aliases": [child, format!("{child}-2")], "group": child })
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianMirror": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianMirror": q })).map_err(|e| e.to_string())
    }
    fn adopt(&mut self, key: &str, value: Value, at: &str) -> bool {
        self.act(json!({ "op": "adopt", "who": who("KID"), "key": key, "value": value.to_string(), "at": at })).unwrap() == json!(true)
    }
    fn report(&mut self, kind: &str, payload: &str, at: &str) -> bool {
        !self.act(json!({ "op": "reported", "who": who("KID"), "kind": kind, "payload": payload, "at": at, "levels": LEVELS })).unwrap().is_null()
    }
    fn settings(&self) -> Value {
        self.store.get(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS).unwrap().map_or(json!({}), |b| serde_json::from_slice(&b).unwrap())
    }
    fn spaces(&self) -> Value {
        self.store.get(&keys::AREGOLAND_CHILD_VISIBLE_SPACES).unwrap().map_or(json!({}), |b| serde_json::from_slice(&b).unwrap())
    }
}

#[test]
fn a_stamp_in_the_future_never_takes_the_mirror() {
    let mut r = rig();
    assert!(r.adopt("fsk", json!({ "level": 6, "ts": iso(0) }), &iso(0)));
    // A clock set a day ahead would win every later comparison: refused.
    assert!(!r.adopt("fsk", json!({ "level": 18, "ts": iso(0) }), "2026-11-02T12:00:00.000Z"));
    assert!(!r.report("fsk", r#"{"level":18,"ts":"2026-11-01T12:00:00.000Z"}"#, "2026-11-02T12:00:00.000Z"));
    assert_eq!(r.settings()["KID"]["fsk"]["level"], json!(6));
    // A future stamp already stored (from before 2949) does not block a real change.
    r.store.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, json!({ "KID": { "world": "off", "_at": { "world": "2030-01-01T00:00:00.000Z" } } }).to_string().as_bytes()).unwrap();
    assert!(r.adopt("world", json!("on"), &iso(1)));
    assert_eq!(r.settings()["KID"]["world"], json!("on"));
}

#[test]
fn an_older_or_equal_state_replayed_changes_nothing() {
    let mut r = rig();
    assert!(r.adopt("strangers", json!(false), &iso(2)));
    assert!(!r.adopt("strangers", json!(true), &iso(2)), "the same stamp again");
    assert!(!r.adopt("strangers", json!(true), &iso(1)), "an older one");
    assert!(!r.adopt("strangers", json!(true), "gestern"), "an unreadable one");
    assert!(!r.adopt("strangers", json!(true), ""), "none");
    assert_eq!(r.settings()["KID"]["strangers"], json!(false));
    // The layers by the same rule.
    assert_eq!(r.act(json!({ "op": "adoptSpaces", "who": who("KID"), "ids": ["S1"], "at": iso(3) })).unwrap(), json!(true));
    assert_eq!(r.act(json!({ "op": "adoptSpaces", "who": who("KID"), "ids": ["EVIL"], "at": iso(3) })).unwrap(), json!(false));
    assert_eq!(r.spaces()["KID"], json!(["S1"]));
}

#[test]
fn a_report_of_the_wrong_shape_is_left_out() {
    let mut r = rig();
    for (kind, payload) in [
        ("fsk", r#"{"level":13,"ts":"2026-11-01T12:00:00.000Z"}"#),
        ("fsk", r#"{"level":"18","ts":"2026-11-01T12:00:00.000Z"}"#),
        ("fsk", r#"{"level":18,"ts":"bald"}"#),
        ("fsk", r#"[18]"#),
        ("world", "everything"),
        ("strangers", "yes"),
        ("notifications", "[true]"),
        ("quiet_hours", "\"22:00\""),
        ("language", ""),
        ("calls", "true"),
        ("rewards", r#"{"enabled":true}"#),
        ("visible_spaces", r#"{"S1":true}"#),
        ("__proto__", "{}"),
    ] {
        assert!(!r.report(kind, payload, &iso(1)), "{kind} {payload}");
    }
    assert_eq!(r.settings(), json!({}), "nothing stored, not even a stamp");
    // The extra members of an FSK report never reach the mirror.
    assert!(r.report("fsk", r#"{"level":12,"ts":"2026-11-01T12:00:00.000Z","guardian":"me","admin":true}"#, &iso(2)));
    assert_eq!(r.settings()["KID"]["fsk"], json!({ "level": 12, "ts": "2026-11-01T12:00:00.000Z" }));
    // Only texts make it into a reported selection.
    assert!(r.report("visible_spaces", r#"["S1",{"id":"S2"},7,null,"S3"]"#, &iso(3)));
    assert_eq!(r.spaces()["KID"], json!(["S1", "S3"]));
}

#[test]
fn a_selection_taken_back_survives_under_no_id_of_the_child() {
    let mut r = rig();
    r.store.put(&keys::AREGOLAND_CHILD_VISIBLE_SPACES, json!({ "KID": ["S1"], "KID-2": ["S1", "S2"], "OTHER": ["X"] }).to_string().as_bytes()).unwrap();
    assert_eq!(r.act(json!({ "op": "writeSpaces", "who": who("KID"), "ids": null, "at": iso(1) })).unwrap(), json!(true));
    assert_eq!(r.spaces(), json!({ "OTHER": ["X"] }), "every id of the child, nobody else's");
    // The pot carries the taking back, so a sister device that missed it comes down from it.
    let state: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "spacesState", "who": [who("KID"), who("OTHER")] })).unwrap().as_str().unwrap()).unwrap();
    assert!(state.contains(&json!({ "childId": "KID", "ids": null, "at": iso(1) })));
}

#[test]
fn junk_in_the_stores_and_the_house_list_does_not_bend_the_rules() {
    let mut r = rig();
    for junk in ["kaputt", "[1,2]", "null", "5", r#"{"KID":"x"}"#, r#"{"KID":{"_at":"2030-01-01","world":"off"}}"#, r#"{"KID":{"_at":{"world":5},"world":"off"}}"#] {
        r.store.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, junk.as_bytes()).unwrap();
        assert!(r.adopt("world", json!("on"), &iso(1)), "{junk}: a stamp that is no text counts as none");
        assert!(r.ask(json!({ "q": "settingState" })).is_ok());
    }
    // A house only counts as shared with a guardian through a text device id.
    let houses = json!([
        { "id": "H1", "members": [{ "deviceId": ["G"] }, { "deviceId": { "id": "G" } }, { "memberDevices": { "devices": [{ "deviceId": 5 }] } }] },
        { "id": "H2", "members": [{ "deviceId": "G" }] },
    ]);
    let hidden = r.ask(json!({ "q": "hidden", "list": [], "spaces": houses, "guardians": ["G"] })).unwrap();
    assert_eq!(hidden, json!([{ "id": "H2", "name": "" }]), "H1 stays the child's: no guardian is really in it");
    let filter: Value = serde_json::from_str(r.ask(json!({ "q": "scopeFilter", "list": [], "spaces": houses, "guardians": ["G"] })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(filter, json!(["H1"]));
    // A member list that is not a list throws, as it did in the web.
    assert!(r.ask(json!({ "q": "hidden", "list": [], "spaces": [{ "id": "H3", "members": 5 }], "guardians": ["G"] })).is_err());
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "adopt", "who": { "child": "KID" }, "key": "world", "value": "\"on\"", "at": iso(1) })).is_err());
    assert!(r.act(json!({ "op": "adopt", "who": who("KID"), "key": "world", "value": "{kaputt", "at": iso(1) })).is_err());
    assert!(r.act(json!({ "op": "write", "who": who("KID"), "patch": "[1]", "at": iso(1) })).is_err());
    assert!(r.act(json!({ "op": "reported", "who": who("KID"), "kind": "fsk", "payload": "{}", "at": iso(1), "levels": ["x"] })).is_err());
    assert!(r.ask(json!({ "q": "merge", "own": [], "offered": [], "held": "x", "next": [] })).is_err());
    assert_eq!(r.act(json!({ "op": "writeSpaces", "who": who("KID"), "ids": "S1", "at": iso(1) })).unwrap(), json!(false));
    assert_eq!(r.act(json!({ "op": "write", "who": who(""), "patch": "{\"world\":\"on\"}", "at": iso(1) })).unwrap()["ok"], json!(false));
    assert_eq!(r.settings(), json!({}));
}
