//! Attacks on the account card's guardian lock part (3900a): what a child
//! device keeps about what its guardian set must not be bent by forged,
//! replayed or foreign input — a category that is none, an older package
//! replayed over a newer one, junk planted in the store, a guardian value
//! after 12, a malformed call across the border.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_793_361_600_000;
const DAY: i64 = 24 * 60 * 60 * 1000;
const G1: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
const G2: &str = "bbbbbbbbbbbbbbbbbbbbbbbb";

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

fn child() -> Value {
    json!({ "child": true, "self": false, "locked": true, "quietSet": false, "hidden": false, "fskParent": true })
}

fn twelve() -> Value {
    json!({ "child": true, "self": true, "locked": false, "quietSet": true, "hidden": true, "fskParent": false })
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianLock": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn try_ask(&self, q: Value) -> bool {
        self.m.query(Card::Account, json!({ "guardianLock": q })).is_ok()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianLock": a })).unwrap_or_else(|e| panic!("{a}: {e}"))["answer"].clone()
    }
    fn try_act(&mut self, a: Value) -> bool {
        self.m.act(Card::Account, json!({ "guardianLock": a })).is_ok()
    }
    fn raw(&self, k: &LocalKey) -> Option<String> {
        self.store.get(k).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, k: &LocalKey, v: &str) {
        self.store.put(k, v.as_bytes()).unwrap();
    }
    fn keep(&mut self, k: &str, g: &str, ts: &str, facts: &Value) {
        let frame = json!({ "type": "child_settings_update", "kategorie": k, "guardian_id": g, "timestamp": ts }).to_string();
        self.act(json!({ "op": "keep", "kategorie": k, "guardianId": g, "timestamp": ts, "frame": frame, "self": facts["self"] }));
    }
    fn kept(&mut self) -> Vec<Value> {
        let texts = self.act(json!({ "op": "unreadable", "ask": "replay" }));
        texts.as_array().unwrap().iter().map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()).collect()
    }
}

#[test]
fn a_forged_category_leaves_no_memo() {
    let mut r = rig();
    for k in ["__proto__", "constructor", "prototype", "toString", "nope", "", "LANGUAGE", "language "] {
        r.act(json!({ "op": "record", "kategorie": k, "guardianId": G1 }));
        assert!(!r.ask(json!({ "q": "locked", "kategorie": k, "facts": child() })).as_bool().unwrap(), "{k}");
    }
    assert_eq!(r.raw(&keys::AREGOLAND_GUARDIAN_LOCKS), None, "no category, no memo written");
}

#[test]
fn a_planted_memo_names_no_setter_for_an_adult_or_from_twelve() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_GUARDIAN_LOCKS, &format!(r#"{{"language":{{"guardianId":"{G2}","at":"x"}},"__proto__":{{"guardianId":"{G2}"}}}}"#));
    let adult = json!({ "child": false, "self": true, "locked": false, "quietSet": false, "hidden": false, "fskParent": false });
    assert_eq!(r.ask(json!({ "q": "setter", "kategorie": "language", "guardians": [G1], "facts": adult })), Value::Null);
    assert_eq!(r.ask(json!({ "q": "setter", "kategorie": "language", "guardians": [G1], "facts": twelve() })), Value::Null);
    assert!(!r.ask(json!({ "q": "locked", "kategorie": "__proto__", "facts": child() })).as_bool().unwrap());
    // A record under a category stays where the planted one stood; the planted key goes nowhere new.
    r.act(json!({ "op": "record", "kategorie": "language", "guardianId": G1 }));
    let stored = r.raw(&keys::AREGOLAND_GUARDIAN_LOCKS).unwrap();
    assert!(stored.starts_with(&format!(r#"{{"language":{{"guardianId":"{G1}""#)), "{stored}");
}

#[test]
fn from_twelve_nothing_is_locked_and_nothing_kept_but_rewards() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_CHILD_WORLD_MODE, "off");
    for k in ["world", "fsk", "quiet_hours", "visible_spaces", "allow_links", "room_likes", "language"] {
        r.act(json!({ "op": "record", "kategorie": k, "guardianId": G1 }));
        assert!(!r.ask(json!({ "q": "locked", "kategorie": k, "facts": twelve() })).as_bool().unwrap(), "{k}");
    }
    assert!(r.ask(json!({ "q": "locked", "kategorie": "rewards", "facts": twelve() })).as_bool().unwrap());
    for g in ["roomLikes", "callVotes", "strangers", "spaceSearch"] {
        assert_eq!(r.ask(json!({ "q": "gate", "gate": g, "child": true, "self": true })), json!(false), "{g}");
    }
    assert_eq!(r.ask(json!({ "q": "gate", "gate": "worldMode", "child": true, "self": true })), json!("on"));
    r.keep("world", G1, "2026-10-30T11:00:00.000Z", &twelve());
    r.keep("rewards", G1, "2026-10-30T11:00:00.000Z", &twelve());
    let kept = r.kept();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["kategorie"], json!("rewards"));
}

#[test]
fn an_older_package_never_replaces_a_newer_one() {
    let mut r = rig();
    r.keep("world", G1, "2026-10-30T11:00:00.000Z", &child());
    r.now.store(T0 + 1000, Ordering::SeqCst);
    r.keep("world", G1, "2026-10-30T10:59:59.999Z", &child());
    let kept = r.kept();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["timestamp"], json!("2026-10-30T11:00:00.000Z"));
    let stored = r.raw(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE).unwrap();
    assert!(stored.contains(&format!(r#""receivedAt":{T0}"#)), "the replay did not renew the deadline: {stored}");
    // Another guardian's package is its own entry, it does not displace this one.
    r.keep("world", G2, "2026-10-30T09:00:00.000Z", &child());
    assert_eq!(r.kept().len(), 2);
}

#[test]
fn a_package_without_category_or_guardian_is_not_kept() {
    let mut r = rig();
    r.keep("", G1, "2026-10-30T11:00:00.000Z", &child());
    r.keep("world", "", "2026-10-30T11:00:00.000Z", &child());
    assert_eq!(r.raw(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE), None);
}

#[test]
fn planted_entries_are_never_replayed_and_expired_ones_go() {
    let mut r = rig();
    let alive = T0 - DAY;
    let dead = T0 - 31 * DAY;
    r.put(
        &keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE,
        &format!(
            r#"[{{"kategorie":"world","guardianId":5,"timestamp":"t","receivedAt":{alive},"frame":{{"x":1}}}},{{"kategorie":"world","guardianId":"{G1}","timestamp":"t","receivedAt":"{alive}","frame":{{}}}},{{"kategorie":"calls","guardianId":"{G1}","timestamp":"t","receivedAt":{alive},"frame":"evil"}},{{"kategorie":"fsk","guardianId":"{G1}","timestamp":"t","receivedAt":{dead},"frame":{{"old":1}}}},{{"kategorie":"language","guardianId":"{G1}","timestamp":"t","receivedAt":{alive},"frame":{{"ok":1}}}}]"#
        ),
    );
    let kept = r.kept();
    assert_eq!(kept, vec![json!({ "ok": 1 })], "only the well-formed live entry");
    // The expired one cost a rewrite that keeps only the entries.
    let stored = r.raw(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE).unwrap();
    assert!(!stored.contains("evil") && !stored.contains(r#""old""#), "{stored}");
    // Past every deadline the list is gone.
    r.now.store(T0 + 31 * DAY, Ordering::SeqCst);
    assert!(r.kept().is_empty());
    assert_eq!(r.raw(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE), None);
}

#[test]
fn foreign_approved_entries_never_count() {
    let mut r = rig();
    r.put(&keys::AREGOLAND_GUARDIAN_APPROVED, &format!(r#"["{G1}",5,null,{{"id":"{G2}"}},["{G2}"]]"#));
    assert_eq!(r.ask(json!({ "q": "approved" })), json!([G1]));
    assert_eq!(r.ask(json!({ "q": "isApproved", "id": G2 })), json!(false));
    assert_eq!(r.ask(json!({ "q": "isApproved", "id": "5" })), json!(false));
    r.act(json!({ "op": "approve", "id": "" }));
    assert_eq!(r.ask(json!({ "q": "approved" })), json!([G1]));
}

#[test]
fn a_stored_call_limit_binds_only_a_child() {
    let r = rig();
    r.put(&keys::AREGOLAND_CHILD_SETTINGS, r#"{"max_call_participants":2,"calls_enabled":false}"#);
    r.put(&keys::AREGOLAND_IDENTITY, r#"{"deviceId":"0123456789abcdef01234567"}"#);
    assert_eq!(r.ask(json!({ "q": "maxCall" })), Value::Null);
    assert_eq!(r.ask(json!({ "q": "gate", "gate": "roomLikes", "child": false, "self": false })), json!(false));
    // 4703: the calls gate is gone — asking for it is refused at the border.
    assert!(!r.try_ask(json!({ "q": "gate", "gate": "callsBlocked", "child": true, "self": false })));
    r.put(&keys::AREGOLAND_IDENTITY, r#"{"deviceId":"0123456789abcdef01234567","is_child":true}"#);
    assert_eq!(r.ask(json!({ "q": "maxCall" })), json!(2));
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(!r.try_ask(json!({ "q": "gate", "gate": "everything", "child": true, "self": false })));
    assert!(!r.try_ask(json!({ "q": "gate", "gate": "roomLikes", "child": "yes", "self": false })));
    assert!(!r.try_ask(json!({ "q": "locked", "kategorie": "world" })));
    assert!(!r.try_ask(json!({ "q": "locked", "kategorie": "world", "facts": { "child": true } })));
    assert!(!r.try_ask(json!({ "q": "locked", "kategorie": "world", "facts": child(), "extra": 1 })));
    assert!(!r.try_act(json!({ "op": "keep", "kategorie": "world", "guardianId": G1, "timestamp": "t", "frame": "{not json", "self": false })));
    assert!(!r.try_act(json!({ "op": "unreadable", "ask": "all" })));
    assert!(!r.try_act(json!({ "op": "record", "kategorie": 5 })));
    assert_eq!(r.raw(&keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE), None);
    assert_eq!(r.raw(&keys::AREGOLAND_GUARDIAN_LOCKS), None);
}
