//! Attacks on card 2's identity part (3642, card 2 part 2): the record holds
//! the device's key pair and the guardian list that unlocks a child's
//! safety reports, and the election decides who carries a house's sender
//! keys. What an attacker controls here: a garbled or forged record on the
//! disk, a server answer (a foreign cluster, claimed guardians), a replayed
//! guardian link, extra members in an action — and a full store.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// A store that refuses every write while `full` is set (the web keeps the
/// refused value on a shelf `get` reads).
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

const ME: &str = "0123456789abcdef01234567";
const OTHER: &str = "fedcba9876543210fedcba98";
const SECRET_D: &str = "c2VjcmV0LXByaXZhdGUtc2NhbGFyLWQtb2YtdGhpcy1kZXZpY2U";

struct Rig {
    m: AppModel,
    store: Arc<Shelf>,
    notices: Arc<AtomicUsize>,
}

fn rig() -> Rig {
    let store = Arc::new(Shelf::default());
    let changes = Changes::new();
    let notices = Arc::new(AtomicUsize::new(0));
    let n = notices.clone();
    changes.subscribe(move |c| {
        if c == Card::Account {
            n.fetch_add(1, Ordering::SeqCst);
        }
    });
    let cx = Context { store: store.clone(), world: World::Test, changes, clock: Clock::fixed(1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store, notices }
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "identity": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "identity": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn put(&self, key: &LocalKey, v: &str) {
        self.store.put(key, v.as_bytes()).unwrap();
    }
    fn get(&self, key: &LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn create(&mut self) -> String {
        let out = self.act(json!({
            "op": "create", "kind": "software", "deviceId": ME, "name": "Ada",
            "publicKeyJwk": r#"{"kty":"EC","crv":"P-256","x":"AA","y":"BB"}"#,
            "privateKeyJwk": format!(r#"{{"kty":"EC","crv":"P-256","x":"AA","y":"BB","d":"{SECRET_D}"}}"#),
        }));
        assert_eq!(out["stored"], json!(true));
        out["text"].as_str().unwrap().to_string()
    }
}

fn dev(id: &str, created: &str, separated: bool) -> Value {
    json!({ "deviceId": id, "isSeparated": separated, "createdAt": created })
}

#[test]
fn garbled_records_never_read_as_an_identity_and_are_left_alone() {
    let mut r = rig();
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    let huge_name = format!(r#"{{"deviceId":"{ME}","displayName":"{}"}}"#, "x".repeat(200_000));
    for bad in [
        "", "null", "0", "-1", "true", "\"x\"", "[]", "{}", "{", "}", "kaputt", "\u{0}", "{\"deviceId\":\"\"}", "{\"deviceId\":[\"a\"]}",
        "{\"deviceId\":{\"a\":1}}", "{\"deviceId\":true}", "{\"aregolandId\":7}", "{\"aregolandId\":null}", &deep, "{\"deviceId\":\"\\ud800\"", "\u{feff}{}",
    ] {
        r.put(&keys::AREGOLAND_IDENTITY, bad);
        assert_eq!(r.act(json!({ "op": "load" })), Value::Null, "{bad:.40}");
        // Unreadable is never overwritten (2942: the boot quarantines it).
        assert_eq!(r.get(&keys::AREGOLAND_IDENTITY).as_deref(), Some(bad), "{bad:.40}");
        // And no guardian list or confirmation comes out of it.
        assert_eq!(r.ask(json!({ "q": "guardians" })), json!("[]"));
        assert_eq!(r.ask(json!({ "q": "confirmedByServer" })), json!(false));
        assert_eq!(r.ask(json!({ "q": "wasEver", "id": OTHER })), json!(false));
    }
    r.put(&keys::AREGOLAND_IDENTITY, &huge_name);
    assert!(r.act(json!({ "op": "load" })).as_str().unwrap().len() > 200_000);
}

#[test]
fn a_foreign_cluster_never_enters_the_election() {
    let mut r = rig();
    r.create();
    // 1174a: a registry answer without this device — a foreign cluster.
    let foreign = json!([dev(OTHER, "2020-01-01T00:00:00.000Z", false), dev("aaaabbbbccccddddeeeeffff", "2019-01-01T00:00:00.000Z", false)]);
    assert_eq!(r.act(json!({ "op": "record", "devices": foreign })), json!(false));
    assert_eq!(r.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE), None);
    assert_eq!(r.get(&keys::AREGOLAND_OWN_DEVICE_ORDER), None);
    // A device id with whitespace or another case is not this device.
    let near = json!([dev(&ME.to_uppercase(), "2020-01-01T00:00:00.000Z", false), dev(&format!(" {ME}"), "2020-01-01T00:00:00.000Z", false)]);
    assert_eq!(r.act(json!({ "op": "record", "devices": near })), json!(false));
    // 1174d: separated, this device is its own main device — an older main
    // account row in the same answer never wins across the line.
    let mixed = json!([dev(ME, "2026-01-01T00:00:00.000Z", true), dev(OTHER, "2000-01-01T00:00:00.000Z", false)]);
    assert_eq!(r.act(json!({ "op": "record", "devices": mixed })), json!(true));
    assert_eq!(r.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE).as_deref(), Some(ME));
    assert_eq!(r.get(&keys::AREGOLAND_OWN_DEVICE_ORDER), Some(format!(r#"["{ME}"]"#)));
    // Not separated: separated rows (another profile) never take part.
    let rows = json!([dev(ME, "2026-01-01T00:00:00.000Z", false), dev(OTHER, "2000-01-01T00:00:00.000Z", true)]);
    r.act(json!({ "op": "record", "devices": rows }));
    assert_eq!(r.get(&keys::AREGOLAND_ELECTED_MAIN_DEVICE).as_deref(), Some(ME));
    // The record says: this device is the main one.
    let t = r.act(json!({ "op": "load" }));
    assert!(t.as_str().unwrap().ends_with(r#""isMainDevice":true}"#));
}

#[test]
fn a_server_cannot_make_a_stranger_the_guardian() {
    let mut r = rig();
    r.create();
    // 1628: the server claims two guardians; only the one anchored here counts.
    r.act(json!({ "op": "recovered", "hash": "H", "isChild": true, "guardianIds": ["evil-guardian", "g-real"], "anchors": ["g-real"] }));
    assert_eq!(r.ask(json!({ "q": "guardians" })), json!(r#"["g-real"]"#));
    // None anchored: the child is locked, but no stranger is let in.
    let mut r = rig();
    r.create();
    r.act(json!({ "op": "recovered", "hash": "H", "isChild": true, "guardianIds": ["evil-guardian", 7, null, ""], "anchors": ["", "7"] }));
    let rec: Value = serde_json::from_str(&r.get(&keys::AREGOLAND_IDENTITY).unwrap()).unwrap();
    assert_eq!(rec["is_child"], json!(true));
    assert_eq!(rec["guardians"], json!([]));
    // And the server cannot FREE a child: is_child false never comes this way.
    r.act(json!({ "op": "recovered", "hash": "H", "isChild": false, "guardianIds": ["g"], "anchors": ["g"] }));
    let rec: Value = serde_json::from_str(&r.get(&keys::AREGOLAND_IDENTITY).unwrap()).unwrap();
    assert_eq!(rec["is_child"], json!(true));
}

#[test]
fn a_replayed_guardian_link_adds_nobody_and_the_cap_holds() {
    let mut r = rig();
    r.create();
    for _ in 0..5 {
        assert_eq!(r.act(json!({ "op": "setKind", "id": "g1" })), json!("stored"));
    }
    r.act(json!({ "op": "setKind", "id": "g2" }));
    for g in ["g3", "g4", "g1", "g2"] {
        r.act(json!({ "op": "setKind", "id": g }));
    }
    assert_eq!(r.ask(json!({ "q": "guardians" })), json!(r#"["g1","g2"]"#));
    // A refused third is remembered as having asked, never as a guardian.
    assert_eq!(r.ask(json!({ "q": "wasEver", "id": "g3" })), json!(true));
    // A removed guardian's ghost does not come back by a replayed removal.
    assert_eq!(r.act(json!({ "op": "removeGuardian", "id": "g1" })), json!(false));
    assert_eq!(r.act(json!({ "op": "removeGuardian", "id": "g1" })), json!(false));
    assert_eq!(r.act(json!({ "op": "removeGuardian", "id": "g2" })), json!(true));
    let rec: Value = serde_json::from_str(&r.get(&keys::AREGOLAND_IDENTITY).unwrap()).unwrap();
    assert_eq!(rec["is_child"], json!(false));
}

#[test]
fn unknown_members_and_unknown_ops_are_refused() {
    let mut r = rig();
    for bad in [
        json!({ "identity": { "op": "load", "extra": 1 } }),
        json!({ "identity": { "op": "setKind", "id": "g", "admin": true } }),
        json!({ "identity": { "op": "setKind" } }),
        json!({ "identity": { "op": "setKind", "id": 5 } }),
        json!({ "identity": { "op": "setConfirmed", "value": "true" } }),
        json!({ "identity": { "op": "grantGuardian", "id": "g" } }),
        json!({ "identity": { "op": "create", "kind": "webauthn", "deviceId": ME, "publicKeyJwk": "{}" } }),
        json!({ "identity": { "op": "create", "kind": "software", "deviceId": ME, "publicKeyJwk": "{}" } }),
        json!({ "identity": { "op": "load" }, "pairing": { "op": "forget", "kind": "device", "target": "x" } }),
        json!({ "identity": "load" }),
    ] {
        assert!(r.m.act(Card::Account, bad.clone()).is_err(), "{bad}");
    }
    for bad in [json!({ "identity": { "q": "guardians", "who": "all" } }), json!({ "identity": { "q": "privateKey" } })] {
        assert!(r.m.query(Card::Account, bad.clone()).is_err(), "{bad}");
    }
    assert_eq!(r.get(&keys::AREGOLAND_IDENTITY), None);
}

#[test]
fn no_answer_but_the_record_itself_carries_the_key() {
    let mut r = rig();
    let text = r.create();
    assert!(text.contains(SECRET_D));
    r.act(json!({ "op": "setKind", "id": "g1" }));
    r.act(json!({ "op": "saveAlId", "value": "AL-1" }));
    r.act(json!({ "op": "setDeviceName", "name": "Laptop" }));
    r.act(json!({ "op": "anchor", "hash": "H" }));
    let devices = json!([dev(ME, "2026-01-01T00:00:00.000Z", false), dev(OTHER, "2027-01-01T00:00:00.000Z", false)]);
    let mut answers = vec![
        r.ask(json!({ "q": "guardians" })),
        r.ask(json!({ "q": "confirmed" })),
        r.ask(json!({ "q": "confirmedByServer" })),
        r.ask(json!({ "q": "wasEver", "id": "g1" })),
        r.ask(json!({ "q": "alId" })),
        r.ask(json!({ "q": "deviceName" })),
        r.ask(json!({ "q": "deviceNameRaw" })),
        r.ask(json!({ "q": "eudiHash" })),
        r.ask(json!({ "q": "elect", "devices": devices })),
        r.ask(json!({ "q": "order", "devices": devices })),
        r.ask(json!({ "q": "orderCached" })),
        r.ask(json!({ "q": "elected" })),
        r.act(json!({ "op": "record", "devices": devices })),
        r.act(json!({ "op": "cloudMode", "device": dev(ME, "", false) })),
        r.act(json!({ "op": "setConfirmed", "value": true })),
        r.act(json!({ "op": "setName", "name": "Bob" })),
        r.act(json!({ "op": "staged" })),
        r.act(json!({ "op": "discardStaged" })),
        r.m.read(Card::Account).unwrap(),
    ];
    answers.push(r.act(json!({ "op": "removeGuardian", "id": "g1" })));
    for a in &answers {
        let t = a.to_string();
        assert!(!t.contains(SECRET_D) && !t.contains("privateKeyJwk"), "a key in {t:.120}");
    }
    // Only `load` hands the record (with the key the platform signs with) back.
    assert!(r.act(json!({ "op": "load" })).as_str().unwrap().contains(SECRET_D));
}

#[test]
fn a_full_store_never_reads_as_stored() {
    let mut r = rig();
    r.store.full.store(true, Ordering::SeqCst);
    let out = r.act(json!({
        "op": "create", "kind": "software", "deviceId": ME, "name": "Ada",
        "publicKeyJwk": "{}", "privateKeyJwk": "{}",
    }));
    // 1445: the caller throws identity_storage_full — no account that dies at the next start.
    assert_eq!(out["stored"], json!(false));
    assert_eq!(r.act(json!({ "op": "store", "text": "{}" })), json!(false));
    assert_eq!(r.act(json!({ "op": "stage", "hash": "H", "text": "{}" })), json!(false));
    // The shelf holds the record: the child status is refused, never „stored".
    assert_eq!(r.act(json!({ "op": "setKind", "id": "g1" })), json!("refused"));
    // A refused „no guardian left" does not end the session's child lock.
    assert_eq!(r.act(json!({ "op": "removeGuardian", "id": "g1" })), json!(false));
    assert_eq!(r.store.inner.get(&keys::AREGOLAND_IDENTITY).unwrap(), None);
    let anchored = r.act(json!({ "op": "anchor", "hash": " H " }));
    assert_eq!(anchored, json!({ "hash": "H", "stored": false }));
}

#[test]
fn reading_tells_nobody_and_a_write_tells_once() {
    let mut r = rig();
    r.create();
    r.act(json!({ "op": "load" }));
    let before = r.notices.load(Ordering::SeqCst);
    for _ in 0..10 {
        r.act(json!({ "op": "load" }));
        r.act(json!({ "op": "cloudMode", "device": dev(OTHER, "", false) }));
        r.act(json!({ "op": "setConfirmed", "value": false }));
    }
    // The first setConfirmed wrote (once); loads and the mode wrote nothing.
    assert_eq!(r.notices.load(Ordering::SeqCst), before + 1);
}

#[test]
fn the_pending_chain_is_a_list_of_texts_or_nothing() {
    // 589e/2942d (4476y): the chain waits for a 2xx of /eudi/register.
    let mut r = rig();
    assert_eq!(r.act(json!({ "op": "pendingChain" })), Value::Null);
    // An empty chain stores nothing.
    assert_eq!(r.act(json!({ "op": "keepChain", "chain": [] })), json!(false));
    assert_eq!(r.get(&keys::AREGOLAND_PENDING_ATTESTATION), None);
    assert_eq!(r.act(json!({ "op": "keepChain", "chain": ["leaf", "root"] })), json!(true));
    // Reading does not take it away: a failed request keeps it for the retry.
    for _ in 0..3 {
        assert_eq!(r.act(json!({ "op": "pendingChain" })), json!(["leaf", "root"]));
    }
    r.act(json!({ "op": "dropChain" }));
    assert_eq!(r.act(json!({ "op": "pendingChain" })), Value::Null);
    // What is stored but no chain of texts is dropped, never sent.
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    for bad in ["kaputt", "[]", "{}", "\"leaf\"", "[1]", "[\"a\",null]", "[[\"a\"]]", "o2NmbXRvYW5kcm9pZC1rZXk", &deep] {
        r.put(&keys::AREGOLAND_PENDING_ATTESTATION, bad);
        assert_eq!(r.act(json!({ "op": "pendingChain" })), Value::Null, "{bad:.40}");
        assert_eq!(r.get(&keys::AREGOLAND_PENDING_ATTESTATION), None, "{bad:.40}");
    }
    // A chain member must be a text, and a full store never reads as kept.
    assert!(r.m.act(Card::Account, json!({ "identity": { "op": "keepChain", "chain": [1] } })).is_err());
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "keepChain", "chain": ["leaf"] })), json!(false));
}
