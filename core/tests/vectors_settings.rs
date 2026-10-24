//! The appearance and language settings, against the web app's vectors
//! (settings.json, 3642bg; writer `scripts/native-shared/vectors/settings.ts`,
//! written before the web ran them on the core): card 0's settings part
//! replays every step through the JSON face the web's adapters use, and gives
//! the same answers and stores the same bytes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/settings.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store: while `full`, every write is refused (removing still
/// works). What it holds is what `localStorage.getItem` gives.
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
}

impl Store for Browser {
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
    store: Arc<Browser>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(v) => v,
        Err(CoreError::Refused("theme-not-an-object" | "theme-mode-missing")) => json!({ "throws": "TypeError" }),
        Err(e) => panic!("{e}"),
    }
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::App, json!({ "settings": a }))
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "settings": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn theme(&self) -> Value {
        thrown(self.m.query(Card::App, json!({ "settings": { "q": "theme" } })))
    }
    fn profiles(&self) -> Value {
        self.ask(json!({ "q": "profiles" }))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let ret = match op {
                "load" => r.theme(),
                "save" => thrown(r.act(json!({ "op": "save", "config": st["config"] }))).get("stored").cloned().unwrap_or_else(|| json!({ "throws": "TypeError" })),
                "profiles" => r.profiles(),
                "add" => {
                    // The id is the adapter's crypto.randomUUID().
                    let id = st["ret"]["id"].clone();
                    let mut done = r.act(json!({ "op": "addProfile", "id": id, "name": st["name"], "config": st["config"] })).unwrap();
                    done["id"] = id;
                    done
                }
                "delete" => r.act(json!({ "op": "deleteProfile", "id": st["id"] })).unwrap(),
                "deleteAt" => {
                    let list: Value = serde_json::from_str(r.profiles().as_str().unwrap()).unwrap();
                    let id = list[st["index"].as_u64().unwrap() as usize]["id"].clone();
                    let mut done = r.act(json!({ "op": "deleteProfile", "id": id })).unwrap();
                    done["id"] = id;
                    done
                }
                "full" => {
                    r.store.full.store(st["on"].as_bool().unwrap(), Ordering::SeqCst);
                    Value::Null
                }
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let after = &st["after"];
            let store = &after["store"];
            assert_eq!(r.text(&keys::AREGOLAND_DARK_MODE), store["aregoland_dark_mode"], "{at}: dark mode");
            assert_eq!(r.text(&keys::AREGOLAND_THEME), store["aregoland_theme"], "{at}: theme");
            assert_eq!(r.text(&keys::AREGOLAND_THEME_PROFILES), store["aregoland_theme_profiles"], "{at}: profiles");
            assert_eq!(r.theme(), after["theme"], "{at}: loadTheme");
            assert_eq!(r.profiles(), after["profiles"], "{at}: loadThemeProfiles");
        }
    }
}

#[test]
fn the_rules_and_tables() {
    let v = vectors();
    let r = rig();
    assert_eq!(r.ask(json!({ "q": "defaultTheme" })), v["defaultTheme"]);
    assert_eq!(aregoland_core::cards::app::settings::SHARE_PREFIX, v["sharePrefix"]);
    for c in v["modes"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "mode", "raw": c["raw"] })), c["mode"], "mode {}", c["raw"]);
    }
    for c in v["icons"].as_array().unwrap() {
        // The adapter sends only a string.
        let raw = if c["raw"].is_string() { c["raw"].clone() } else { Value::Null };
        assert_eq!(r.ask(json!({ "q": "iconVivid", "raw": raw })), c["icon"], "icon {}", c["raw"]);
    }
    for c in v["encode"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "encode", "config": c["config"] })), c["code"], "encode {}", c["config"]);
    }
    for c in v["decode"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "decode", "input": c["input"] })), c["config"], "decode {}", c["input"]);
    }
    for c in v["equal"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "equal", "a": c["a"], "b": c["b"] })), c["equal"], "equal {} {}", c["a"], c["b"]);
    }
    assert_eq!(r.ask(json!({ "q": "languages" })), v["languages"]);
    let langs: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "languages" })).as_str().unwrap()).unwrap();
    assert_eq!(Value::from(langs.iter().map(|l| l["code"].clone()).collect::<Vec<_>>()), v["languageCodes"]);
    for c in v["languageNames"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "languageName", "code": c["code"] })), c["name"], "name {}", c["code"]);
    }
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let mut r = rig();
    assert!(r.m.query(Card::App, json!({ "settings": { "q": "languageName", "code": "de", "extra": 1 } })).is_err());
    assert!(r.act(json!({ "op": "save", "config": "{\"mode\":\"dark\"}", "also": true })).is_err());
    assert!(matches!(r.act(json!({ "op": "save", "config": "kaputt" })), Err(CoreError::Format(_))));
    assert_eq!(r.text(&keys::AREGOLAND_DARK_MODE), Value::Null);
}
