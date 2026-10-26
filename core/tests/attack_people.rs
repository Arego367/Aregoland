//! Attacks on card 4's record readers and writers (3882a). A contact record
//! arrives from other people's devices (pairing payloads, the own-devices
//! distributor, a cloud restore that writes the raw key), a block label from
//! a stranger's request, the stored texts from whatever wrote them last. What
//! they may change is a permission or an identity: an account anchor stands
//! only with its certificate, the own device and the own account never become
//! a contact, a device id or the AL-ID never becomes a name, a bound anchor is
//! never swapped for another (unless the bound one is retired), a tombstone
//! is never undone by an older entry, an unblock is never undone by a block
//! without a newer time, a label stays a short display text, the mirror queue
//! and the sweep's memory stay bounded, and no stored text — however deep,
//! long or broken — makes the core panic or answer something that is no list.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::js::iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const DAY: i64 = 86_400_000;
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const SIS: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const C1: &str = "c3c3c3c3c3c3";

/// A store that refuses every write while `full` and has no shelf.
#[derive(Default)]
struct Refusing {
    inner: MemoryStore,
    full: AtomicBool,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Refusing>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Refusing::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn contact(id: &str, extra: Value) -> String {
    let mut v = json!({ "deviceId": id, "displayName": "Anna", "publicKeyJwk": { "kty": "EC" }, "addedAt": iso(T0) });
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v.to_string()
}

impl Rig {
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::People, json!({ part: a }))
    }
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::People, json!({ part: q }))
    }
    fn raw(&self, key: &LocalKey, v: &[u8]) {
        self.store.inner.put(key, v).unwrap();
    }
    fn stored(&self, key: &LocalKey) -> Option<String> {
        self.store.inner.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    /// `saveContact` with the retired keys `retired` (JSON text each).
    fn save(&mut self, c: &str, tomb: i64, retired: &[&str]) -> Value {
        let base = json!({ "op": "save", "contact": c, "me": ME, "own": [ME, SIS], "tomb": tomb });
        let r = self.act("contacts", base.clone()).unwrap();
        if r.get("need").is_some() {
            let mut again = base;
            again["retired"] = json!(retired);
            return self.act("contacts", again).unwrap();
        }
        r
    }
    fn list(&self) -> Vec<Value> {
        let r = self.ask("contacts", json!({ "q": "list", "me": ME })).unwrap();
        serde_json::from_str(r["list"].as_str().unwrap()).unwrap()
    }
}

#[test]
fn an_anchor_without_its_certificate_never_stands() {
    let mut r = rig();
    // Saved by a pairing payload that sets the field freely (S17) …
    assert_eq!(r.save(&contact(C1, json!({ "accountKeyJwk": { "x": "evil" } })), 0, &[])["stored"], json!(true));
    assert!(r.list()[0].get("accountKeyJwk").is_none());
    assert!(!r.stored(&keys::AREGOLAND_CONTACTS).unwrap().contains("evil"));
    // … laid raw into the store by a cloud restore (1559ag) …
    let raw = format!("[{}]", contact(C1, json!({ "accountKeyJwk": { "x": "raw" }, "accountKeyCert": "" })));
    r.raw(&keys::AREGOLAND_CONTACTS, raw.as_bytes());
    assert!(r.list().iter().all(|c| c.get("accountKeyJwk").is_none()));
    // … or binding without a certificate.
    let b = r.act("contacts", json!({ "op": "bindKey", "id": C1, "jwk": "{\"x\":\"k\"}", "cert": "", "me": ME })).unwrap();
    assert_eq!(b, json!(false));
    assert!(r.list()[0].get("accountKeyJwk").is_none());
}

#[test]
fn a_bound_anchor_is_never_swapped_unless_retired() {
    let mut r = rig();
    let k1 = r#"{"x":"k1"}"#;
    let k2 = r#"{"x":"k2"}"#;
    r.save(&contact(C1, json!({ "accountKeyJwk": { "x": "k1" }, "accountKeyCert": "c1" })), 0, &[]);
    // A newer entry with another key and its own certificate: the bound pair stays.
    let newer = contact(C1, json!({ "accountKeyJwk": { "x": "k2" }, "accountKeyCert": "c2", "addedAt": iso(T0 + DAY), "displayName": "Neu" }));
    assert_eq!(r.save(&newer, 0, &[])["stored"], json!(true));
    let c = &r.list()[0];
    assert_eq!((c["accountKeyJwk"]["x"].clone(), c["accountKeyCert"].clone(), c["displayName"].clone()), (json!("k1"), json!("c1"), json!("Neu")));
    // Both retired: still the bound one.
    let newer = contact(C1, json!({ "accountKeyJwk": { "x": "k2" }, "accountKeyCert": "c2", "addedAt": iso(T0 + 2 * DAY) }));
    r.save(&newer, 0, &[k1, k2]);
    assert_eq!(r.list()[0]["accountKeyJwk"]["x"], json!("k1"));
    // Only the bound one retired: re-bound to the new pair (1843).
    let newer = contact(C1, json!({ "accountKeyJwk": { "x": "k2" }, "accountKeyCert": "c2", "addedAt": iso(T0 + 3 * DAY) }));
    r.save(&newer, 0, &[k1]);
    let c = &r.list()[0];
    assert_eq!((c["accountKeyJwk"]["x"].clone(), c["accountKeyCert"].clone()), (json!("k2"), json!("c2")));
}

#[test]
fn the_own_device_and_account_never_become_contacts() {
    let mut r = rig();
    for id in [ME, SIS] {
        let a = r.save(&contact(id, json!({})), 0, &[]);
        assert_eq!(a["stored"], json!(false), "{id}");
    }
    assert!(r.stored(&keys::AREGOLAND_CONTACTS).is_none());
    // A stored own entry is never listed, and the next write drops it.
    r.raw(&keys::AREGOLAND_CONTACTS, format!("[{}]", contact(ME, json!({}))).as_bytes());
    assert!(r.list().is_empty());
    r.save(&contact(C1, json!({})), 0, &[]);
    assert!(!r.stored(&keys::AREGOLAND_CONTACTS).unwrap().contains(ME));
}

#[test]
fn a_device_id_or_the_al_id_never_is_a_name() {
    let mut r = rig();
    for (n, name) in ["c3c3c3c3c3c3", " ABCDEF012345 ", "abcdefabcdefabcdefabcdef", "AC-12-ab-34", "\u{feff}AC-0001-02\u{2003}", "AL-77"].iter().enumerate() {
        let id = format!("{:012x}", 0xd00 + n);
        r.save(&contact(&id, json!({ "displayName": name, "alId": "AL-77" })), 0, &[]);
        let names: Vec<Value> = r.list().iter().filter(|c| c["deviceId"] == json!(id)).map(|c| c["displayName"].clone()).collect();
        assert_eq!(names, vec![json!("")], "{name:?}");
        // Nor through the later name update.
        assert_eq!(r.act("contacts", json!({ "op": "updateName", "id": id, "name": json!(name).to_string(), "me": ME })).unwrap(), json!(false));
    }
    // A stored one is healed on reading.
    r.raw(&keys::AREGOLAND_CONTACTS, format!("[{}]", contact(C1, json!({ "displayName": C1 }))).as_bytes());
    let a = r.ask("contacts", json!({ "q": "list", "me": ME })).unwrap();
    assert_eq!(a["heal"], json!(true));
    assert!(!a["list"].as_str().unwrap().contains(&format!("\"displayName\":\"{C1}\"")));
}

#[test]
fn a_tombstone_is_never_undone_by_an_older_entry() {
    let mut r = rig();
    let tomb = T0 + DAY;
    for at in [T0, T0 + DAY] {
        let a = r.save(&contact(C1, json!({ "addedAt": iso(at) })), tomb, &[]);
        assert_eq!((a["stored"].clone(), a["why"].clone()), (json!(false), json!("tombstone")), "{at}");
    }
    // An entry without a readable time counts as epoch.
    let a = r.save(&contact(C1, json!({ "addedAt": "kaputt" })), tomb, &[]);
    assert_eq!(a["why"], json!("tombstone"));
    assert!(r.stored(&keys::AREGOLAND_CONTACTS).is_none());
    assert_eq!(r.save(&contact(C1, json!({ "addedAt": iso(T0 + 2 * DAY) })), tomb, &[])["stored"], json!(true));
}

#[test]
fn an_unblock_is_never_undone_by_an_unstamped_or_older_block() {
    let mut r = rig();
    let tomb = (T0 + DAY) as f64;
    for item in [json!({ "deviceId": C1 }), json!({ "deviceId": C1, "blockedAt": "" }), json!({ "deviceId": C1, "blockedAt": "nie" }), json!({ "deviceId": C1, "blockedAt": iso(T0) })] {
        let a = r.act("blocked", json!({ "op": "apply", "item": item.to_string(), "tomb": tomb })).unwrap();
        assert_eq!((a["blocked"].clone(), a["clearTomb"].clone()), (json!(false), json!(false)), "{item}");
    }
    assert!(r.stored(&keys::AREGOLAND_BLOCKED).is_none());
    let a = r.act("blocked", json!({ "op": "apply", "item": json!({ "deviceId": C1, "blockedAt": iso(T0 + DAY) }).to_string(), "tomb": tomb })).unwrap();
    assert_eq!((a["blocked"].clone(), a["clearTomb"].clone()), (json!(true), json!(true)));
}

#[test]
fn a_block_label_stays_a_short_display_text() {
    let mut r = rig();
    let hostile = [
        json!({ "displayName": C1 }),
        json!({ "displayName": "x".repeat(201) }),
        json!({ "displayName": { "toString": "boom" }, "alId": ["AL-1"] }),
        json!({ "displayName": "   ", "alId": "\u{2003}" }),
        json!("Mallory"),
        json!(7),
    ];
    for (n, label) in hostile.iter().enumerate() {
        let id = format!("{:012x}", 0xe00 + n);
        let a = r.act("blocked", json!({ "op": "block", "id": id, "label": label.to_string(), "tomb": 0 })).unwrap();
        assert_eq!(a["label"], Value::Null, "{label}");
    }
    let a = r.act("blocked", json!({ "op": "block", "id": C1, "label": json!({ "displayName": format!(" {} ", "y".repeat(198)), "alId": "AL-1", "evil": 1 }).to_string(), "tomb": 0 })).unwrap();
    let kept: Value = serde_json::from_str(a["label"].as_str().unwrap()).unwrap();
    assert_eq!(kept, json!({ "displayName": "y".repeat(198), "alId": "AL-1" }));
    assert!(!r.stored(&keys::AREGOLAND_BLOCKED_LABELS).unwrap().contains("evil"));
}

#[test]
fn no_stored_text_breaks_the_readers() {
    let deep = format!("{}{}", "[".repeat(600), "]".repeat(600));
    let big = format!("[{}]", (0..5000).map(|i| contact(&format!("{i:012x}"), json!({}))).collect::<Vec<_>>().join(","));
    let texts: Vec<Vec<u8>> = vec![
        deep.clone().into_bytes(),
        b"\xff\xfe not utf-8".to_vec(),
        br#"[{"deviceId":"\ud800","displayName":"\udfff x","__proto__":{"admin":true},"constructor":1}]"#.to_vec(),
        br#"{"__proto__":[1],"constructor":{"displayName":"x"}}"#.to_vec(),
        b"[1e400,-0,null,true]".to_vec(),
        big.into_bytes(),
    ];
    for t in &texts {
        let mut r = rig();
        for key in [&keys::AREGOLAND_CONTACTS, &keys::AREGOLAND_BLOCKED, &keys::AREGOLAND_BLOCKED_LABELS, &keys::AREGOLAND_CONTACT_CATEGORIES, &keys::AREGOLAND_CONTACT_NOTES, &keys::AREGOLAND_CONTACT_SHARES, &keys::AREGOLAND_CONTACT_BAN_PENDING, &keys::AREGOLAND_TOMBSTONE_404_SEEN, &keys::AREGOLAND_USED_NONCES] {
            r.raw(key, t);
        }
        // Every reader answers — a list, or the TypeError JavaScript threw.
        let list = r.ask("contacts", json!({ "q": "list", "me": ME })).unwrap();
        // (JSON as JavaScript reads it: a lone surrogate is a string unit.)
        assert!(matches!(Jv::parse(list["list"].as_str().unwrap()), Some(Jv::Arr(_))));
        for (part, q) in [("blocked", json!({ "q": "list" })), ("categories", json!({ "q": "map" })), ("notes", json!({ "q": "map" })), ("shares", json!({ "q": "list" })), ("bans", json!({ "q": "pending" }))] {
            let a = r.ask(part, q).unwrap();
            assert!(Jv::parse(a.as_str().unwrap()).is_some(), "{part}");
        }
        for (part, q) in [("blocked", json!({ "q": "has", "id": C1 })), ("blocked", json!({ "q": "state" })), ("notes", json!({ "q": "get", "id": C1 })), ("shares", json!({ "q": "get", "id": C1 }))] {
            match r.ask(part, q) {
                Ok(_) | Err(CoreError::Refused("people-type-error")) => {}
                Err(e) => panic!("{part}: {e}"),
            }
        }
        r.save(&contact(C1, json!({})), 0, &[]);
        let _ = r.act("blocked", json!({ "op": "block", "id": C1, "tomb": 0 }));
        let _ = r.act("notes", json!({ "op": "save", "id": C1, "fields": "{\"note\":\"x\"}" }));
        let _ = r.act("categories", json!({ "op": "apply", "entry": json!({ "deviceId": C1, "categories": ["a"], "updatedAt": iso(T0) }).to_string() }));
        r.act("sweep", json!({ "op": "verdict", "id": C1, "status": 404, "now": T0 })).unwrap();
        r.act("contacts", json!({ "op": "markNonce", "nonce": "n" })).unwrap();
    }
    // A broken half pair survives the round trip byte for byte.
    let mut r = rig();
    let half = r#"[{"deviceId":"c3c3c3c3c3c3","displayName":"\ud83d x","addedAt":"2026-10-21"}]"#;
    r.raw(&keys::AREGOLAND_CONTACTS, half.as_bytes());
    r.act("contacts", json!({ "op": "updateAlId", "id": C1, "alId": "AL-1", "me": ME })).unwrap();
    assert!(r.stored(&keys::AREGOLAND_CONTACTS).unwrap().contains(r#""\ud83d x""#));
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = rig();
    for bad in [
        json!({ "contacts": { "op": "save", "contact": "{}", "me": ME, "own": [], "tomb": 0, "evil": 1 } }),
        json!({ "contacts": { "op": "save", "contact": 5, "own": [], "tomb": 0 } }),
        json!({ "contacts": { "op": "save", "contact": "kein json", "own": [], "tomb": 0 } }),
        json!({ "blocked": { "op": "block", "id": 5, "tomb": 0 } }),
        json!({ "nope": { "op": "x" } }),
        json!({ "contacts": { "op": "x" }, "blocked": { "op": "y" } }),
    ] {
        assert!(r.m.act(Card::People, bad.clone()).is_err(), "{bad}");
    }
    // A save of `null` is the TypeError the web threw.
    assert!(matches!(r.act("contacts", json!({ "op": "save", "contact": "null", "own": [], "tomb": 0 })), Err(CoreError::Refused("people-type-error"))));
}

#[test]
fn the_mirror_queue_and_the_sweep_memory_stay_bounded() {
    let mut r = rig();
    for i in 0..1000 {
        r.act("bans", json!({ "op": "note", "target": format!("t{i}"), "kind": "set" })).unwrap();
    }
    let pending: Vec<Value> = serde_json::from_str(r.ask("bans", json!({ "q": "pending" })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(pending.len(), 200);
    assert_eq!(pending[0]["target"], json!("t800"));
    // Thirty days on, every wish is gone.
    r.now.store(T0 + 30 * DAY, Ordering::SeqCst);
    assert_eq!(r.ask("bans", json!({ "q": "pending" })).unwrap(), json!("[]"));
    // The sweep: one 404 never purges, a second inside the window neither.
    assert_eq!(r.act("sweep", json!({ "op": "verdict", "id": C1, "status": 404, "now": T0 })).unwrap(), json!(false));
    assert_eq!(r.act("sweep", json!({ "op": "verdict", "id": C1, "status": 404, "now": T0 + 7 * DAY - 1 })).unwrap(), json!(false));
    // A note from the future does not hold the purge off for ever: it is laid anew.
    r.raw(&keys::AREGOLAND_TOMBSTONE_404_SEEN, format!("{{\"{C1}\":{}}}", T0 + 100 * DAY).as_bytes());
    assert_eq!(r.act("sweep", json!({ "op": "verdict", "id": C1, "status": 404, "now": T0 })).unwrap(), json!(false));
    assert_eq!(r.act("sweep", json!({ "op": "verdict", "id": C1, "status": 404, "now": T0 + 7 * DAY })).unwrap(), json!(true));
    // The candidates bound the memory.
    r.act("sweep", json!({ "op": "verdict", "id": "d4d4d4d4d4d4", "status": 404, "now": T0 })).unwrap();
    r.act("sweep", json!({ "op": "forget", "candidates": [] })).unwrap();
    assert!(r.stored(&keys::AREGOLAND_TOMBSTONE_404_SEEN).is_none());
    // A mark in the future (clock set back) does not silence the sweep.
    r.raw(&keys::AREGOLAND_TOMBSTONE_SWEEP_AT, (T0 + DAY).to_string().as_bytes());
    assert_eq!(r.act("sweep", json!({ "op": "begin", "now": T0 })).unwrap(), json!(true));
    assert_eq!(r.act("sweep", json!({ "op": "begin", "now": T0 + 1 })).unwrap(), json!(false));
}

#[test]
fn a_refusing_store_never_reports_a_take_over() {
    let mut r = rig();
    r.store.full.store(true, Ordering::SeqCst);
    let entry = json!({ "deviceId": C1, "categories": ["family"], "updatedAt": iso(T0) }).to_string();
    assert_eq!(r.act("categories", json!({ "op": "apply", "entry": entry })).unwrap(), json!(false));
    r.store.full.store(false, Ordering::SeqCst);
    r.act("categories", json!({ "op": "apply", "entry": json!({ "deviceId": C1, "categories": ["a"], "updatedAt": iso(T0) }).to_string() })).unwrap();
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(r.act("categories", json!({ "op": "removeLocal", "id": C1 })).unwrap(), json!(false));
    // Notes: only the six fields are ever kept, trimmed.
    r.store.full.store(false, Ordering::SeqCst);
    r.act("notes", json!({ "op": "save", "id": C1, "fields": json!({ "note": "  x  ", "script": "<b>", "__proto__": "p" }).to_string() })).unwrap();
    assert_eq!(r.stored(&keys::AREGOLAND_CONTACT_NOTES).unwrap(), format!("{{\"{C1}\":{{\"note\":\"x\"}}}}"));
}
