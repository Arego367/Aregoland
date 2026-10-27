//! Attacks on the own account's device roster (3906c, card 2 rest part 3).
//! The list is a permission — „is this one of MY devices" decides who may
//! suspend this device, whose frames count as my own, who receives a child's
//! safety reports. What an attacker controls: an entry arriving over the
//! device sync (a stamp far ahead, a replay of an older state, a rename that
//! tries to carry a new key or main mark, an entry without the certificates
//! that tries to wipe them, over-long or control-laden names), a name given to
//! a device that is not mine, a full store, and extra members in an action.
//! The key's self-certification is the web's check and comes before; these
//! are the rules behind it.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const ME: &str = "b57a6da772ba97ca36a7c4a6";
const PEER: &str = "76440e38104750fdf8c41a14";
const STRANGER: &str = "27ef52af6ed664300ad1f49a";
const JWK: &str = r#"{"kty":"EC","crv":"P-256","x":"AAAA","y":"BBBB"}"#;
const OTHER_JWK: &str = r#"{"kty":"EC","crv":"P-256","x":"CCCC","y":"DDDD"}"#;

/// A store that refuses every write while `full` is set; the refused value
/// waits on a shelf that `get` reads and `get_committed` does not.
#[derive(Default)]
struct Shelf {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for Shelf {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.get(key)? {
            Some(v) => Ok(Some(v)),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.put(key, value)?;
            return Err(StoreError::Backend("full".into()));
        }
        self.shelf.remove(key)?;
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.remove(key)?;
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Shelf>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Shelf::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "roster": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "roster": q })).unwrap()
    }
    fn list(&self) -> Vec<Value> {
        serde_json::from_str(self.ask(json!({ "q": "list" })).as_str().unwrap()).unwrap()
    }
    fn entry(&self, id: &str) -> Value {
        self.list().into_iter().find(|d| d["deviceId"] == json!(id)).unwrap_or(Value::Null)
    }
    fn stamp(&self) -> String {
        String::from_utf8(self.store.get(&keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT).unwrap().unwrap_or_default()).unwrap()
    }
    /// The web's two calls for a received entry (the key already self-certified).
    fn receive(&mut self, device: &str) -> bool {
        if self.ask(json!({ "q": "admit", "device": device, "forgotten": false })) != json!(true) {
            return false;
        }
        self.act(json!({ "op": "merge", "device": device, "selfId": ME })).unwrap() == json!(true)
    }
}

fn device(id: &str, jwk: &str, updated: i64, extra: &str) -> String {
    format!(r#"{{"deviceId":"{id}","publicKeyJwk":{jwk},"isMain":false,"updatedAt":"{}"{extra}}}"#, iso(updated))
}

#[test]
fn a_stamp_far_ahead_is_refused() {
    let mut r = rig();
    // 2943: it would win every later round and freeze the entry.
    assert!(!r.receive(&device(PEER, JWK, T0 + 11 * 60_000, "")));
    assert!(r.list().is_empty());
    // Ten minutes of clock drift are allowed.
    assert!(r.receive(&device(PEER, JWK, T0 + 9 * 60_000, "")));
    // A profile stamped far ahead is no profile.
    assert!(!r.receive(&device(PEER, JWK, T0, &format!(r#","name":"Frozen","profileAt":"{}""#, iso(T0 + 3_600_000)))));
    assert_eq!(r.entry(PEER).get("name"), None);
}

#[test]
fn a_replayed_older_state_changes_nothing() {
    let mut r = rig();
    assert!(r.receive(&device(PEER, JWK, T0, r#","isMain":true"#)));
    let before = r.list();
    let stamp = r.stamp();
    for back in [0, 1, 60_000] {
        assert!(!r.receive(&device(PEER, OTHER_JWK, T0 - back, "")), "older or equal core, no profile");
    }
    assert_eq!(r.list(), before);
    assert_eq!(r.stamp(), stamp, "no new list version for a replay");
}

#[test]
fn a_rename_carries_no_key_and_no_main_mark() {
    let mut r = rig();
    assert!(r.receive(&device(PEER, JWK, T0, r#","accountKeyCert":"cert-1","sealCert":{"sig":"s1"}"#)));
    // Profile newer, core older: only the profile lane moves.
    let renamed = device(PEER, OTHER_JWK, T0 - 60_000, &format!(r#","isMain":true,"name":"Neu","profileAt":"{}""#, iso(T0)));
    assert!(r.receive(&renamed));
    let e = r.entry(PEER);
    assert_eq!(e["publicKeyJwk"]["x"], json!("AAAA"), "the key stays");
    assert_eq!(e["isMain"], json!(false), "the main mark stays");
    assert_eq!(e["name"], json!("Neu"));
    // A newer core without the certificates does not wipe them.
    assert!(r.receive(&device(PEER, JWK, T0 + 60_000, "")));
    let e = r.entry(PEER);
    assert_eq!(e["accountKeyCert"], json!("cert-1"));
    assert_eq!(e["sealCert"]["sig"], json!("s1"));
}

#[test]
fn names_are_cut_and_cleaned_and_only_mine_are_renamed() {
    let mut r = rig();
    assert!(r.receive(&device(PEER, JWK, T0, "")));
    let long = format!("{}\u{7}\n\t{}", "a".repeat(40), "b".repeat(4 << 20));
    let e: Value = serde_json::from_str(r.act(json!({ "op": "rename", "deviceId": PEER, "name": long, "selfId": ME })).unwrap().as_str().unwrap()).unwrap();
    let name = e["name"].as_str().unwrap();
    assert_eq!(name.encode_utf16().count(), 60, "cut to 60 units");
    assert!(!name.chars().any(|c| c.is_control()), "no control characters");
    // A name for a device that is not in my list is no business of mine.
    for op in [json!({ "op": "rename", "deviceId": STRANGER, "name": "X", "selfId": ME }), json!({ "op": "peerName", "deviceId": STRANGER, "name": "X", "profileAt": iso(T0), "selfId": ME })] {
        assert_eq!(r.act(op).unwrap(), Value::Null);
    }
    assert_eq!(r.list().len(), 1);
    // A peer's name with an older or equal stamp loses.
    let at = r.entry(PEER)["profileAt"].as_str().unwrap().to_string();
    assert_eq!(r.act(json!({ "op": "peerName", "deviceId": PEER, "name": "Alt", "profileAt": at, "selfId": ME })).unwrap(), Value::Null);
}

#[test]
fn the_share_stamp_rises_strictly() {
    let mut r = rig();
    // 1531s: two changes in one millisecond — the second must still be a new
    // version, or the receivers' LWW refuses the shrunk list.
    assert!(r.receive(&device(PEER, JWK, T0, "")));
    let first = r.stamp();
    assert!(r.act(json!({ "op": "forget", "deviceId": PEER })).unwrap() == json!(true));
    let second = r.stamp();
    assert!(second > first, "{second} > {first}");
}

#[test]
fn a_refused_write_grants_nothing() {
    let mut r = rig();
    r.store.full.store(true, Ordering::SeqCst);
    // 1409z: the list is read past the shelf — a device the store never took
    // is none of mine, even though the write lies on the shelf.
    assert!(!r.receive(&device(PEER, JWK, T0, "")));
    assert!(r.list().is_empty());
    r.store.full.store(false, Ordering::SeqCst);
    assert!(r.receive(&device(PEER, JWK, T0, "")));
}

#[test]
fn garbled_and_over_long_lists_are_read_without_harm() {
    let mut r = rig();
    let big = format!(r#"{{"{PEER}":{{"deviceId":"{PEER}","pad":"{}"}}}}"#, "y".repeat(4 << 20));
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    for bad in ["kaputt", "null", "5", "\"s\"", big.as_str(), deep.as_str()] {
        r.store.put(&keys::AREGOLAND_ACCOUNT_DEVICES, bad.as_bytes()).unwrap();
        let _ = r.list();
        let _ = r.ask(json!({ "q": "ids" }));
        let _ = r.act(json!({ "op": "prune", "allowed": [ME] }));
    }
    r.now.store(T0 + 1, Ordering::SeqCst);
    assert!(r.receive(&device(PEER, JWK, T0, "")));
}

#[test]
fn extra_members_are_refused() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "forget", "deviceId": PEER, "force": true })).is_err());
    assert!(r.m.query(Card::Account, json!({ "roster": { "q": "admit", "device": device(PEER, JWK, T0, ""), "forgotten": false, "trusted": true } })).is_err());
    // A raw object where JSON text belongs is refused.
    assert!(r.m.query(Card::Account, json!({ "roster": { "q": "admit", "device": { "deviceId": PEER }, "forgotten": false } })).is_err());
}
