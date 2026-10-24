//! Notifications, against the web app's vectors (notif.json, 3642bh; writer
//! `scripts/native-shared/vectors/notif.ts`, written before the web ran it on
//! the core): card 0's notification part replays every step through the JSON
//! face the web's adapters use, and gives the same answers and stores the same
//! bytes — the switches, what a notification shows, the quiet hours, the
//! foreground gate and a store that refuses writes.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/notif.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 4] = ["aregoland_notifications", "aregoland_notif_content", "aregoland_quiet_hours", "aregoland_quiet_hours_guardian"];

/// The web's store door as the vectors ran it: a refused write lies on a
/// shelf `get` reads and `get_committed` does not, and the next write that
/// lands puts the shelf down too (`retryShelf` in `local-store.ts`).
#[derive(Default)]
struct WebStore {
    inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    full: AtomicBool,
}

impl Store for WebStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.lock().unwrap().get(key.name()) {
            Some(v) => Ok(Some(v.clone())),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("full".into()));
        }
        self.inner.put(key, value)?;
        let mut shelf = self.shelf.lock().unwrap();
        shelf.remove(key.name());
        for (k, v) in std::mem::take(&mut *shelf) {
            self.inner.put(&LocalKey::known(&k).unwrap(), &v)?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<WebStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(WebStore::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::App, json!({ "notif": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "notif": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn committed(&self, k: &str) -> Value {
        self.store.get_committed(&LocalKey::known(k).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn shelf(&self, k: &str) -> Value {
        self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

fn at(t: &Value) -> Value {
    json!({ "day": t["day"], "minute": t["minute"] })
}

#[test]
fn the_defaults() {
    let v = vectors();
    let r = rig();
    let d = r.ask(json!({ "q": "defaults" }));
    assert_eq!(d["settings"], v["defaults"]["settings"]);
    assert_eq!(d["content"], v["defaults"]["content"]);
    assert_eq!(d["quiet"], v["defaults"]["quiet"]);
    assert_eq!(d["chatPreviewOrder"], v["defaults"]["chatPreviewOrder"]);
}

#[test]
fn every_step_as_the_web_took_it() {
    let v = vectors();
    let times = v["times"].as_array().unwrap();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let op = st["op"].as_str().unwrap();
            let after = &st["after"];
            let child = after["child"].as_bool().unwrap();
            let at_step = format!("{name} step {k} ({op})");
            match op {
                "look" => {}
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    // Straight into the store, past the door (and its shelf).
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&key).unwrap(),
                    }
                }
                "full" => r.store.full.store(st["on"].as_bool().unwrap(), Ordering::SeqCst),
                "saveSettings" | "saveContent" | "saveQuiet" | "saveGuardianQuiet" => {
                    r.act(json!({ "op": op, "record": st["record"] }));
                }
                "gate" => {
                    let muted = st.get("muted").is_some_and(|m| m.as_bool() == Some(true));
                    let got = r.ask(json!({ "q": "gate", "category": st["category"], "child": child, "muted": muted, "dnd": st["dnd"] }));
                    let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
                    assert_eq!(got, want, "{at_step}: decideNotif");
                }
                other => panic!("no op {other}"),
            }
            for key in KEYS {
                assert_eq!(r.committed(key), after["store"][key], "{at_step}: stored {key}");
                assert_eq!(r.shelf(key), after["shelf"][key], "{at_step}: shelf {key}");
            }
            assert_eq!(r.ask(json!({ "q": "settings", "child": child })), after["settings"], "{at_step}: loadNotifSettings");
            assert_eq!(r.ask(json!({ "q": "defaultPush", "child": child })), after["defaultPush"], "{at_step}: defaultPushEnabled");
            assert_eq!(r.ask(json!({ "q": "content" })), after["content"], "{at_step}: loadNotifContentSettings");
            assert_eq!(r.ask(json!({ "q": "callerName" })), after["callerName"], "{at_step}: showCallerName");
            assert_eq!(r.ask(json!({ "q": "previewOptIn" })), after["optIn"], "{at_step}: chatPreviewOptInAllowed");
            assert_eq!(r.ask(json!({ "q": "effectivePreview" })), after["effective"], "{at_step}: effectiveChatPreviewLevel");
            assert_eq!(r.ask(json!({ "q": "quiet" })), after["quiet"], "{at_step}: loadQuietHours");
            assert_eq!(r.ask(json!({ "q": "guardianQuiet" })), after["guardianQuiet"], "{at_step}: loadGuardianQuietHours");
            assert_eq!(r.ask(json!({ "q": "armed" })), after["armed"], "{at_step}: armedQuietWindows");
            for (i, t) in times.iter().enumerate() {
                assert_eq!(r.ask(json!({ "q": "quietActive", "at": at(t) })), after["quietActive"][i], "{at_step}: isQuietHoursActive at {t}");
            }
        }
    }
}

#[test]
fn the_window_table() {
    let v = vectors();
    let r = rig();
    let times = v["times"].as_array().unwrap();
    for row in v["windows"].as_array().unwrap() {
        let w: Value = serde_json::from_str(row["window"].as_str().unwrap()).unwrap();
        for (i, t) in times.iter().enumerate() {
            assert_eq!(r.ask(json!({ "q": "windowActive", "window": w, "at": at(t) })), row["active"][i], "{w} at {t}");
        }
    }
}

/// The gate's inputs from other cards come with the question; a name it does
/// not know is refused, never ignored.
#[test]
fn unknown_inputs_are_refused() {
    let r = rig();
    let q = json!({ "notif": { "q": "gate", "category": "messages", "child": false, "muted": false, "dnd": null, "mute": true } });
    assert!(r.m.query(Card::App, q).is_err());
    assert!(r.m.query(Card::App, json!({ "notif": { "q": "quietActive", "at": { "day": 1, "minute": 0, "zone": "x" } } })).is_err());
    assert!(r.m.query(Card::App, json!({ "notif": { "q": "settings" } })).is_err(), "the child input is required");
}
