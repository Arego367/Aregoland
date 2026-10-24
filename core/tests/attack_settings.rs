//! The settings part under attack (3642bg, card 0 0.31 / 0.1.92).
//!
//! * A share code comes from someone else (a scanned code, a pasted link).
//!   Whatever it carries, the look it gives holds only values of the fixed
//!   lists — never a string of the sender's (it would land in CSS and in the
//!   store), never a member beyond the ten.
//! * A full store: a refused save or a refused new theme must not show as
//!   stored. The store's shelf of refused writes (`get`) is not what the
//!   look reads — it reads what is committed, like `localStorage.getItem`.
//! * Deleting the last theme works on a full store (it makes room).
//! * Unknown members in an action are refused, not ignored.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// Refuses every write while `full`, keeping the refused value on a shelf
/// that `get` reads and `get_committed` does not (the web's store door).
#[derive(Default)]
struct FullStore {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for FullStore {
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

fn rig() -> (AppModel, Arc<FullStore>) {
    let store = Arc::new(FullStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::App, json!({ "settings": q })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::App, json!({ "settings": a })).unwrap()
}

fn obj(text: &Value) -> serde_json::Map<String, Value> {
    serde_json::from_str::<Value>(text.as_str().unwrap()).unwrap().as_object().unwrap().clone()
}

const ALLOWED: [(&str, &[&str]); 9] = [
    ("mode", &["light", "dark", "system"]),
    ("accent", &["blue", "indigo", "violet", "teal", "cyan", "green", "amber", "pink"]),
    ("bgTint", &["neutral", "blue", "green", "violet", "warm"]),
    ("textTint", &["neutral", "blue", "green", "violet", "warm"]),
    ("iconVivid", &["standard", "soft"]),
    ("fontSize", &["small", "normal", "large", "xlarge"]),
    ("font", &["system", "serif", "legible", "dyslexic"]),
    ("roundness", &["square", "normal", "round"]),
    ("density", &["compact", "normal", "airy"]),
];

#[test]
fn a_foreign_share_code_gives_only_listed_values() {
    let (m, _) = rig();
    let mut seen = 0;
    // Every digit at every place, plus codes wrapped in hostile text.
    let mut inputs: Vec<String> = Vec::new();
    for place in 0..10 {
        for d in 0..10 {
            let mut digits = ['9'; 10];
            digits[place] = char::from(b'0' + d);
            inputs.push(format!("AT1{}", digits.iter().collect::<String>()));
        }
    }
    inputs.push("<script>AT1</script>AT1\"accent\":\"red\"AT10123456789".into());
    inputs.push("javascript:AT1٠١٢٣٤٥٦٧٨٩ AT19999999999".into());
    inputs.push("AT1{\"accent\":\"url(evil)\"}AT10000000000".into());
    for input in &inputs {
        let out = ask(&m, json!({ "q": "decode", "input": input }));
        let cfg = obj(&out);
        assert_eq!(cfg.len(), 10, "{input}: ten members, no more");
        for (k, list) in ALLOWED {
            let v = cfg[k].as_str().unwrap_or_else(|| panic!("{input}: {k} is a string"));
            assert!(list.contains(&v), "{input}: {k}={v} is not a listed value");
        }
        assert!(cfg["reduceMotion"].is_boolean(), "{input}");
        seen += 1;
    }
    assert_eq!(seen, inputs.len());
    // Arabic-Indic digits are not digits of the code (JavaScript's \d).
    assert_eq!(ask(&m, json!({ "q": "decode", "input": "AT1٠١٢٣٤٥٦٧٨٩" })), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "decode", "input": "AT1012345678" })), Value::Null, "nine digits are no code");
}

#[test]
fn a_refused_save_does_not_show_as_the_look() {
    let (mut m, store) = rig();
    let dark = r#"{"mode":"dark","accent":"teal","bgTint":"neutral","textTint":"neutral","iconVivid":"standard","fontSize":"normal","font":"system","roundness":"normal","density":"normal","reduceMotion":false}"#;
    assert_eq!(act(&mut m, json!({ "op": "save", "config": dark }))["stored"], json!(true));
    store.full.store(true, Ordering::SeqCst);
    let light = dark.replace("\"dark\"", "\"light\"").replace("teal", "pink");
    assert_eq!(act(&mut m, json!({ "op": "save", "config": light }))["stored"], json!(false), "the person learns it was not kept");
    assert!(store.get(&keys::AREGOLAND_THEME).unwrap().is_some(), "the refused look sits on the shelf");
    let look = obj(&ask(&m, json!({ "q": "theme" })));
    assert_eq!(look["mode"], json!("dark"), "the look read is the committed one");
    assert_eq!(look["accent"], json!("teal"));
}

#[test]
fn a_refused_new_theme_is_not_listed_and_the_last_delete_makes_room() {
    let (mut m, store) = rig();
    let cfg = r#"{"mode":"dark","accent":"teal"}"#;
    let done = act(&mut m, json!({ "op": "addProfile", "id": "a", "name": "A", "config": cfg }));
    assert_eq!(done["stored"], json!(true));
    store.full.store(true, Ordering::SeqCst);
    let done = act(&mut m, json!({ "op": "addProfile", "id": "b", "name": "B", "config": cfg }));
    assert_eq!(done["stored"], json!(false));
    let listed: Vec<Value> = serde_json::from_str(ask(&m, json!({ "q": "profiles" })).as_str().unwrap()).unwrap();
    assert_eq!(listed.len(), 1, "the refused theme is not read back from the shelf");
    // The last one goes even while the store is full.
    let done = act(&mut m, json!({ "op": "deleteProfile", "id": "a" }));
    assert_eq!(done, json!({ "list": "[]", "stored": true }));
    assert_eq!(store.get_committed(&keys::AREGOLAND_THEME_PROFILES).unwrap(), None);
    assert_eq!(store.get(&keys::AREGOLAND_THEME_PROFILES).unwrap(), None, "the shelf is cleared too");
}

#[test]
fn unknown_members_are_refused() {
    let (mut m, _) = rig();
    assert!(m.act(Card::App, json!({ "settings": { "op": "deleteProfile", "id": "a", "all": true } })).is_err());
    assert!(m.act(Card::App, json!({ "settings": { "op": "wipe" } })).is_err());
    assert!(m.query(Card::App, json!({ "settings": { "q": "theme", "key": "aregoland_fsk" } })).is_err());
}
