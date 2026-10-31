//! Attacks on the account card's guardian delivery part (3900l): what a
//! guardian sends and re-sends must not be bent by forged or foreign input —
//! junk planted in the marks, a device that is no longer the child's, a
//! refusal that only looks final, a broken time, a request's extra fields
//! trying to change the held package, a held level the guardian may not set,
//! another child's mirror, marks written during a run, malformed calls.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_383_200_000;
const G: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
const D2: &str = "bbbbbbbbbbbbbbbbbbbbbbbb";
const OTHER: &str = "cccccccccccccccccccccccc";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    let r = Rig { m: AppModel::new(cx), store };
    r.put(&keys::AREGOLAND_LINKED_CHILDREN, &json!([{ "childId": G, "displayName": "Kim", "groupId": G }, { "childId": D2, "displayName": "Kim", "groupId": G }]).to_string());
    r
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianDelivery": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianDelivery": a })).unwrap_or_else(|e| panic!("{a}: {e}"))["answer"].clone()
    }
    fn put(&self, k: &LocalKey, v: &str) {
        self.store.put(k, v.as_bytes()).unwrap();
    }
    fn payloads(&self) -> Value {
        self.ask(json!({ "q": "payloads", "group": G, "aliases": [G], "mirrorKeys": ["language", "fsk", "world", "rewards"] }))
    }
}

#[test]
fn junk_in_the_marks_never_counts() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_CHILD_RESEND_PENDING, &format!(r#"[5,null,"",{{"x":"{G}"}},["{G}"],"dev:","dev:{OTHER}"]"#));
    assert_eq!(r.ask(json!({ "q": "marks" })), json!(["dev:", format!("dev:{OTHER}")]));
    assert_eq!(r.ask(json!({ "q": "awaiting", "devices": [G, D2] })), json!([]));
    assert_eq!(r.act(json!({ "op": "mark", "entry": "" })), json!(false));
    // A new mark writes the cleaned list, never the junk.
    r.act(json!({ "op": "mark", "entry": G }));
    let stored = String::from_utf8(r.store.get(&keys::AREGOLAND_CHILD_RESEND_PENDING).unwrap().unwrap()).unwrap();
    assert_eq!(stored, format!(r#"["dev:","dev:{OTHER}","{G}"]"#));
}

#[test]
fn only_the_childs_devices_follow_its_group_mark() {
    let mut r = rig();
    r.act(json!({ "op": "mark", "entry": G }));
    assert_eq!(r.ask(json!({ "q": "awaiting", "devices": [G, D2, OTHER] })), json!([G, D2]));
    assert_eq!(r.ask(json!({ "q": "devicesOf", "group": G })), json!([G, D2]));
    assert_eq!(r.ask(json!({ "q": "devicesOf", "group": OTHER })), json!([]));
    assert_eq!(r.ask(json!({ "q": "groupOf", "device": OTHER })), json!(OTHER));
}

#[test]
fn a_refusal_that_only_looks_final_is_not() {
    let r = rig();
    for code in ["not_guardian", "invalid_signature", "child_self_verified", "guardian_not_confirmed", "device_not_verified", "child_not_found", "fsk_level_invalid"] {
        assert_eq!(r.ask(json!({ "q": "finalRefusal", "code": code })), json!(true), "{code}");
    }
    for code in ["NOT_GUARDIAN", "not_guardian ", "", "timestamp_expired", "client_outdated", "__proto__", "toString"] {
        assert_eq!(r.ask(json!({ "q": "finalRefusal", "code": code })), json!(false), "{code}");
    }
}

#[test]
fn a_broken_time_never_becomes_the_sending_time() {
    let r = rig();
    for at in ["gestern", "", "2026-13-01T00:00:00.000Z", "1e999", "2026-10-30T25:00:00Z"] {
        assert_eq!(r.ask(json!({ "q": "stamp", "at": at })), json!("2026-10-30T18:00:00.000Z"), "{at}");
    }
    assert_eq!(r.ask(json!({ "q": "stamp", "at": "2026-10-30T17:00:00.000Z" })), json!("2026-10-30T17:00:00.000Z"));
}

#[test]
fn extra_fields_cannot_change_the_held_package() {
    let r = rig();
    let out = r.ask(json!({
        "q": "forms", "guardianId": "g", "childId": G, "kategorie": "fsk", "aktion": "update", "payloadEncrypted": "p",
        "signature": "real", "timestamp": "t", "format": 1, "headSignature": "h", "devices": [G],
        "extra": { "signature": "forged", "child_id": OTHER, "fsk_level": 6 },
    }));
    let frame: Value = serde_json::from_str(out["frame"].as_str().unwrap()).unwrap();
    assert_eq!(frame["signature"], json!("real"));
    assert_eq!(frame["child_id"], json!(G));
    assert_eq!(frame["fsk_level"], json!(6));
    // Without a level, none in the package — `0` is a level, `null` is none.
    for (lvl, has) in [(json!(0), true), (Value::Null, false), (json!(""), false)] {
        let out = r.ask(json!({
            "q": "forms", "guardianId": "g", "childId": G, "kategorie": "fsk", "aktion": "update", "payloadEncrypted": "p",
            "signature": "s", "timestamp": "t", "format": 1, "headSignature": "h", "devices": [G], "extra": { "fsk_level": lvl },
        }));
        let frame: Value = serde_json::from_str(out["frame"].as_str().unwrap()).unwrap();
        assert_eq!(frame.get("fsk_level").is_some(), has, "{lvl}");
    }
}

#[test]
fn a_held_level_the_guardian_may_not_set_is_never_sent() {
    let r = rig();
    for (fsk, sent, unbuilt) in [
        (json!({ "level": 18, "ts": "2026-10-30T10:00:00.000Z" }), false, true),
        (json!({ "level": "6", "ts": "2026-10-30T10:00:00.000Z" }), false, true),
        (json!({ "level": 6 }), false, true),
        (json!({ "level": 12, "ts": "x" }), false, false),
        (json!({ "level": 6, "ts": "2026-10-30T10:00:00.000Z" }), true, false),
    ] {
        r.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &json!({ G: { "fsk": fsk } }).to_string());
        let p = r.payloads();
        let has = p["payloads"].as_array().unwrap().iter().any(|x| x["kategorie"] == json!("fsk"));
        assert_eq!(has, sent, "{fsk}");
        assert_eq!(p["unbuilt"].as_array().unwrap().contains(&json!("fsk")), unbuilt, "{fsk}");
    }
}

#[test]
fn another_childs_mirror_is_not_this_ones() {
    let r = rig();
    r.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &json!({ OTHER: { "language": "en", "world": "off" } }).to_string());
    assert_eq!(r.payloads()["payloads"], json!([]));
    // An unreadable set time is never sent as the time.
    r.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, &json!({ D2: { "language": "en", "_at": { "language": "kaputt" } } }).to_string());
    assert_eq!(r.payloads()["payloads"], json!([{ "kategorie": "language", "payload": "en" }]));
    for broken in ["kaputt", "5", "null", "[]"] {
        r.put(&keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS, broken);
        assert_eq!(r.payloads()["payloads"], json!([]), "{broken}");
    }
}

#[test]
fn marks_written_during_a_run_survive_it() {
    let mut r = rig();
    r.act(json!({ "op": "mark", "entry": G }));
    let pending = r.ask(json!({ "q": "marks" }));
    // While the run awaited, a new setting found no key for D2.
    r.act(json!({ "op": "mark", "entry": format!("dev:{D2}") }));
    r.act(json!({ "op": "settle", "pending": pending, "remaining": [] }));
    assert_eq!(r.ask(json!({ "q": "marks" })), json!([format!("dev:{D2}")]));
    r.act(json!({ "op": "settle", "pending": [format!("dev:{D2}")], "remaining": [] }));
    assert_eq!(r.store.get(&keys::AREGOLAND_CHILD_RESEND_PENDING).unwrap(), None);
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.m.query(Card::Account, json!({ "guardianDelivery": { "q": "awaiting", "devices": [G, 5] } })).is_err());
    assert!(r.m.query(Card::Account, json!({ "guardianDelivery": { "q": "payloads", "group": G, "aliases": [G] } })).is_err());
    assert!(r.m.query(Card::Account, json!({ "guardianDelivery": { "q": "finalRefusal", "code": 5 } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "guardianDelivery": { "op": "mark", "entry": G, "x": 1 } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "guardianDelivery": { "op": "settle", "pending": "all", "remaining": [] } })).is_err());
    assert_eq!(r.act(json!({ "op": "mark", "entry": G })), json!(true));
}
