//! The account card's device notes part (4455b) against the web app's vectors
//! (account-device-notes.json; writer
//! `scripts/native-shared/vectors/account-device-notes.ts`, written before the
//! web ran them on the core): every step through card 2's JSON face as the
//! adapters (`removed-devices.ts`, `suspended-devices.ts`,
//! `device-unlisted.ts`, `device-directory.ts`, `device-cert-hint.ts`) call
//! it — the same answers, and after every step the same bytes in the three
//! note stores. A refused write waits on a shelf the next read sees, as the
//! web's store door keeps it. The cert hint's inputs from other cards are
//! asked of those cards here, as the adapter asks them on the web.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The web's store door: a refused write waits on a shelf `get` reads.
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
        let notes = key.name() == keys::AREGOLAND_REMOVED_DEVICES.name() || key.name() == keys::AREGOLAND_SUSPENDED_DEVICES.name();
        if notes && self.full.load(Ordering::SeqCst) {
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
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "deviceNotes": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "deviceNotes": a })).map_err(|e| e.to_string())
    }
    /// What `localStorage.getItem` gives: the stored bytes, not the shelf.
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get_committed(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    /// A raw write: past the door, as `localStorage.setItem` is.
    fn raw(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.inner.put(k, t.as_bytes()).unwrap(),
            None => self.store.inner.remove(k).unwrap(),
        }
    }
    fn text(&self, card: Card, q: Value) -> Value {
        let v = self.m.query(card, q).unwrap();
        v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
    }
    /// The other cards' answers the adapter hands in (card 0.134.3).
    fn cert_inputs(&self) -> Value {
        let identity: Value = self.get(&keys::AREGOLAND_IDENTITY).as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap());
        let child = self.m.query(Card::Account, json!({ "identity": { "q": "childFlag" } })).unwrap();
        let children = self.text(Card::People, json!({ "family": { "q": "children" } }));
        let me = identity["deviceId"].clone();
        let contacts = self.m.query(Card::People, json!({ "contacts": { "q": "list", "me": me.as_str().unwrap_or("") } })).unwrap();
        let contacts: Value = serde_json::from_str(contacts["list"].as_str().unwrap()).unwrap();
        let roster = self.text(Card::Account, json!({ "roster": { "q": "list" } }));
        let mut in_group = Vec::new();
        for d in roster.as_array().unwrap() {
            if let Some(id) = d["deviceId"].as_str().filter(|s| !s.is_empty()) {
                if self.m.query(Card::Circle, json!({ "groups": { "q": "any", "device": id } })).unwrap() == json!(true) {
                    in_group.push(json!(id));
                }
            }
        }
        let mut q = json!({ "q": "certHint", "child": child, "children": children.as_array().unwrap().len(), "contacts": contacts.as_array().unwrap().len(), "inGroup": in_group });
        if !identity.is_null() {
            q["device"] = me;
            q["keyType"] = identity["keyType"].clone();
        }
        q
    }
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_removed_devices" => keys::AREGOLAND_REMOVED_DEVICES,
        "aregoland_suspended_devices" => keys::AREGOLAND_SUSPENDED_DEVICES,
        "aregoland_device_unlisted" => keys::AREGOLAND_DEVICE_UNLISTED,
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        "aregoland_account_devices" => keys::AREGOLAND_ACCOUNT_DEVICES,
        "aregoland_contact_device_rosters" => keys::AREGOLAND_CONTACT_DEVICE_ROSTERS,
        "aregoland_peer_device_names" => keys::AREGOLAND_PEER_DEVICE_NAMES,
        "aregoland_account_key" => keys::AREGOLAND_ACCOUNT_KEY,
        "aregoland_account_key_cert" => keys::AREGOLAND_ACCOUNT_KEY_CERT,
        "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
        "aregoland_contacts" => keys::AREGOLAND_CONTACTS,
        "aregoland_group_members" => keys::AREGOLAND_GROUP_MEMBERS,
        other => panic!("no key {other}"),
    }
}

fn list(op: &str) -> &'static str {
    if op.starts_with("removed") { "removed" } else { "suspended" }
}

#[test]
fn the_device_notes_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-device-notes.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(Shelf::default());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (mut hints, mut profiles, mut notes) = (0, 0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("device notes step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let op = step["op"].as_str().unwrap();
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let res: Result<Value, String> = (|| -> Result<Value, String> {
            match op {
                "raw" => {
                    r.raw(&key(step["key"].as_str().unwrap()), &step["value"]);
                    Ok(Value::Null)
                }
                "clock" | "cards" => Ok(step["ret"].clone()),
                "refuse" => {
                    r.store.full.store(step["on"] == json!(true), Ordering::SeqCst);
                    Ok(Value::Null)
                }
                "accountKey" => {
                    r.raw(&keys::AREGOLAND_ACCOUNT_KEY, &step["ret"]["key"]);
                    r.raw(&keys::AREGOLAND_ACCOUNT_KEY_CERT, &step["ret"]["cert"]);
                    Ok(step["ret"].clone())
                }
                "removedRead" | "suspendedRead" => {
                    notes += 1;
                    let out = r.act(json!({ "op": "read", "list": list(op) }))?;
                    Ok(serde_json::from_str(out["notes"].as_str().unwrap()).unwrap())
                }
                "removedNote" | "suspendedNote" => {
                    notes += 1;
                    let mut a = json!({ "op": "note", "list": list(op), "device": s("device") });
                    if !step["name"].is_null() {
                        a["name"] = step["name"].clone();
                    }
                    if op == "removedNote" {
                        a["lock"] = step["lock"].clone();
                        if step["rotated"] == json!(true) {
                            a["rotated"] = json!(true);
                        }
                    }
                    r.act(a).map(|_| Value::Null)
                }
                "removedDismiss" | "suspendedDismiss" => {
                    notes += 1;
                    r.act(json!({ "op": "dismiss", "list": list(op), "device": s("device") })).map(|_| Value::Null)
                }
                "registry" => r.act(json!({ "op": "registry", "state": s("state") })).map(|_| Value::Null),
                "unlisted" => r.ask(json!({ "q": "unlisted" })),
                "profile" => {
                    profiles += 1;
                    let out = r.ask(json!({ "q": "profile", "device": s("device"), "attested": {} }))?;
                    Ok(out.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap()))
                }
                "certHint" => {
                    hints += 1;
                    r.ask(r.cert_inputs())
                }
                other => panic!("{at}: no op {other}"),
            }
        })();
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert_eq!(step["error"], json!("threw"), "{at}: the core threw ({e})"),
        }
        for (name, k) in [("removed", keys::AREGOLAND_REMOVED_DEVICES), ("suspended", keys::AREGOLAND_SUSPENDED_DEVICES), ("unlisted", keys::AREGOLAND_DEVICE_UNLISTED)] {
            assert_eq!(r.get(&k), step[name], "{at}: {name}");
        }
    }
    assert!(hints >= 12 && profiles >= 12 && notes >= 40, "{hints} hints, {profiles} profiles, {notes} note steps checked");
}
