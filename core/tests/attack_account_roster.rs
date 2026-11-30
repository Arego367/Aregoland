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

fn cluster(own: &str, rows: &[(&str, bool)]) -> String {
    let devices: Vec<Value> = rows.iter().map(|(id, storage)| json!({ "deviceId": id, "isStorageDevice": storage })).collect();
    json!({ "self": own, "devices": devices }).to_string()
}

/// 5461 (1131a, S10): only a registry answer that lists THIS device prunes —
/// an unreachable server or an answer about someone else strikes no sibling,
/// and this device never strikes itself, whatever the answer says.
#[test]
fn only_an_answer_about_this_device_prunes_and_never_this_device() {
    let mut r = rig();
    assert_eq!(r.act(json!({ "op": "ensure", "deviceId": ME, "publicKeyJwk": JWK, "isMain": false })).unwrap()["changed"], json!(true));
    assert!(r.receive(&device(PEER, JWK, T0, "")));
    for own in ["unanswered", "missing", "Listed", ""] {
        assert_eq!(r.act(json!({ "op": "prune", "cluster": cluster(own, &[]), "selfId": ME })).unwrap(), json!(false), "{own}");
    }
    assert_eq!(r.act(json!({ "op": "prune", "cluster": r#"{"self":"listed"}"#, "selfId": ME })).unwrap(), json!(true), "listed without devices: only this device stays");
    assert_eq!(r.list().len(), 1);
    assert_eq!(r.entry(ME)["deviceId"], json!(ME), "never this device itself");
    assert!(r.receive(&device(PEER, JWK, T0 + 1, "")));
    // An answer naming a stranger keeps him out of nothing — and adds nobody.
    assert_eq!(r.act(json!({ "op": "prune", "cluster": cluster("listed", &[(STRANGER, false), (PEER, true)]), "selfId": ME })).unwrap(), json!(false));
    assert_eq!(r.list().len(), 2, "prune takes away, never adds");
    assert!(r.act(json!({ "op": "prune", "cluster": "kaputt", "selfId": ME })).is_err());
    assert!(r.act(json!({ "op": "prune", "allowed": [ME] })).is_err(), "the old form is gone: the rule may not be skipped");
}

/// 5461 (1989f, S17): the count is a union — the registry can only ADD to the
/// own list, storage devices never count, and an answer not about this device
/// is no number. Without an own list there is no reason to ask at all.
#[test]
fn the_count_only_grows_with_the_answer_and_skips_storage() {
    let mut r = rig();
    assert_eq!(r.ask(json!({ "q": "count" })), Value::Null, "no own list: no reason");
    assert_eq!(r.ask(json!({ "q": "count", "cluster": cluster("listed", &[(PEER, false)]) })), Value::Null);
    r.act(json!({ "op": "ensure", "deviceId": ME, "publicKeyJwk": JWK, "isMain": false })).unwrap();
    assert!(r.receive(&device(PEER, JWK, T0, "")));
    assert_eq!(r.ask(json!({ "q": "count" })), json!(true));
    // A relay that leaves the fresh device out cannot subtract it (1989).
    assert_eq!(r.ask(json!({ "q": "count", "cluster": cluster("listed", &[(ME, false)]) })), json!(2));
    assert_eq!(r.ask(json!({ "q": "count", "cluster": cluster("listed", &[(ME, false), (STRANGER, false), (STRANGER, false), ("", false)]) })), json!(3), "the same id once, an empty one never");
    assert_eq!(r.ask(json!({ "q": "count", "cluster": cluster("listed", &[(STRANGER, true)]) })), json!(2), "a Nest is no device to wait for");
    for own in ["missing", "unanswered"] {
        assert_eq!(r.ask(json!({ "q": "count", "cluster": cluster(own, &[(STRANGER, false)]) })), Value::Null, "{own}");
    }
}

/// 5461: this device and nothing are never forgotten.
#[test]
fn this_device_is_never_forgettable() {
    let r = rig();
    let ask = |id: &str, me: &str| r.ask(json!({ "q": "forgettable", "deviceId": id, "selfId": me }));
    assert_eq!(ask(ME, ME), json!(false));
    assert_eq!(ask("", ME), json!(false));
    assert_eq!(ask("", ""), json!(false));
    assert_eq!(ask(PEER, ME), json!(true));
    assert_eq!(ask(PEER, ""), json!(true), "without an identity every other device can go");
}

/// 5461: the shell names its platform and wins; a user agent cannot pass for
/// a phone with look-alike letters, and an iPad needs its touch points.
#[test]
fn the_kind_is_not_fooled_by_look_alike_agents() {
    let r = rig();
    let kind = |platform: &str, ua: &str, touch: Value| r.ask(json!({ "q": "kind", "platform": platform, "ua": ua, "touch": touch }));
    assert_eq!(kind("android", "Windows NT", json!(0)), json!("android"));
    assert_eq!(kind("ios", "", Value::Null), json!("ios"));
    assert_eq!(kind("linux", "", json!(0)), json!("unknown"), "another platform word is no platform");
    assert_eq!(kind("", "Andro\u{131}d", json!(0)), json!("unknown"), "a dotless i is no i");
    assert_eq!(kind("", "\u{ff21}ndroid", json!(0)), json!("unknown"));
    assert_eq!(kind("", "aNdRoId", json!(0)), json!("android"));
    assert_eq!(kind("", "Macintosh", json!(1)), json!("macos"));
    assert_eq!(kind("", "Macintosh", json!(1.5)), json!("ios"));
    assert_eq!(kind("", "Macintosh", Value::Null), json!("macos"), "no touch points read: no iPad");
    assert_eq!(kind("", "Mac OS X", json!(5)), json!("macos"), "only „Macintosh\" with touch is an iPad");
    assert!(r.m.query(Card::Account, json!({ "roster": { "q": "kind", "platform": "", "ua": "x", "touch": "5" } })).is_err());
}

/// 5461: the list never shows the same label twice and never a raw id; a
/// name that is no text is refused, as the web threw.
#[test]
fn labels_are_unique_and_never_the_device_id() {
    let r = rig();
    let labels = |devices: &str, n: usize| {
        r.m.query(Card::Account, json!({ "roster": { "q": "labels", "devices": devices, "numbered": (1..=n).map(|i| format!("Gerät {i}")).collect::<Vec<_>>() } }))
            .map(|v| serde_json::from_str::<Vec<(String, String)>>(v.as_str().unwrap()).unwrap())
    };
    let rows = labels(&format!(r#"[{{"deviceId":"{PEER}"}},{{"deviceId":"{ME}","profile":{{"name":"Gerät 1"}}}},{{"deviceId":"x","profile":{{"name":"gerät 1"}}}}]"#), 3).unwrap();
    let texts: Vec<String> = rows.iter().map(|(_, l)| l.to_lowercase()).collect();
    let mut unique = texts.clone();
    unique.dedup();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), 3, "{rows:?}");
    assert!(rows.iter().all(|(id, l)| l != id), "{rows:?}");
    // A name that is the id itself is the owner's choice and stays a name.
    assert!(labels(r#"[{"deviceId":"a","profile":{"name":5}}]"#, 1).is_err());
    assert!(labels(r#"[{"deviceId":5}]"#, 1).is_err());
    assert!(labels(r#"{"deviceId":"a"}"#, 1).is_err());
    assert!(labels(r#"[{"deviceId":"a"},{"deviceId":"b"}]"#, 1).is_err(), "every place needs its word");
    assert_eq!(labels("[]", 0).unwrap(), Vec::<(String, String)>::new());
}

/// 5461: only a name, a kind or a version shows something.
#[test]
fn a_profile_shows_something_only_with_name_kind_or_version() {
    let r = rig();
    for (p, want) in [("null", false), ("{}", false), (r#"{"shell":"app","profileAt":"x"}"#, false), (r#"{"name":"","kind":0}"#, false), ("[1]", false), (r#""x""#, false), (r#"{"appVersion":"1"}"#, true)] {
        assert_eq!(r.ask(json!({ "q": "hasProfile", "profile": p })), json!(want), "{p}");
    }
}
