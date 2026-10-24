//! The app lock and the device-loss locks, against the web app's vectors
//! (app-lock.json, 3642bj; writer `scripts/native-shared/vectors/app-lock.ts`,
//! written before the web ran them on the core): card 0's app-lock part
//! replays every step through the JSON face exactly as the web's adapters
//! call it, and gives the same answers, fires the same events and stores the
//! same bytes. One model for the whole run, as in one app run: the runtime
//! state (the session's brake deadline, the contact throttle, the locked flag)
//! carries over from scenario to scenario like it did in the writer.

use std::collections::HashSet;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use base64::Engine as _;
use serde_json::{json, Value};

const KEYS: [&str; 7] = [
    "aregoland_app_lock",
    "aregoland_app_lock_failures",
    "aregoland_app_lock_short_pin_hint",
    "aregoland_app_lock_auto",
    "aregoland_security_lock",
    "aregoland_last_contact",
    "aregoland_last_contact_locked",
];
/// Keys the scenarios set raw besides the part's own (the unlock secret's).
const OTHER_KEYS: [&str; 2] = ["aregoland_eudi_hash", "aregoland_unlock_secret"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/app-lock.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A store that refuses writes to chosen keys, as a full browser store does.
#[derive(Default)]
struct RefusingStore {
    inner: MemoryStore,
    refused: Mutex<HashSet<String>>,
}

impl Store for RefusingStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.refused.lock().unwrap().contains(key.name()) {
            return Err(StoreError::Backend("quota".into()));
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
    store: Arc<RefusingStore>,
    now: Arc<AtomicI64>,
    credentials: u32,
}

fn rig() -> Rig {
    let store = Arc::new(RefusingStore::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, credentials: 0 }
}

fn key(name: &str) -> LocalKey {
    LocalKey::known(name).unwrap_or_else(|| panic!("{name} is no declared key"))
}

fn event_name(e: &Value) -> Value {
    json!(match e.as_str().unwrap() {
        "lockState" => "aregoland-app-lock-state",
        "securityChanged" => "aregoland-security-lock-changed",
        "securityContact" => "aregoland-security-contact",
        other => panic!("unknown event {other}"),
    })
}

impl Rig {
    fn act_raw(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::App, json!({ "appLock": a }))
    }
    /// The answer and the web's event names, as the adapter fires them.
    fn act(&mut self, a: Value) -> (Value, Vec<Value>) {
        let done = self.act_raw(a.clone()).unwrap_or_else(|e| panic!("{a}: {e}"));
        (done["ret"].clone(), done["events"].as_array().unwrap().iter().map(event_name).collect())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "appLock": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn text(&self, name: &str) -> Value {
        self.store.inner.get(&key(name)).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

/// JSON numbers as the TS writer's JSON has them: 12 and 12.0 are one.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(a, b)| same(a, b)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

/// An action that the web turns into a throw: the kind the writer recorded.
fn threw(rule: &str) -> Value {
    json!({ "threw": rule })
}

#[test]
fn constants_and_pin_formats_match_the_web() {
    let v = vectors();
    let r = rig();
    assert!(same(&r.ask(json!({ "q": "constants" })), &v["constants"]), "the TS literals and the core's constants");
    for (pin, want) in v["pinFormats"].as_object().unwrap() {
        assert_eq!(&r.ask(json!({ "q": "pinFormat", "pin": pin })), want, "isValidPinFormat({pin:?})");
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let mut r = rig();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        for k in KEYS.iter().chain(OTHER_KEYS.iter()) {
            r.store.inner.remove(&key(k)).unwrap();
        }
        r.store.refused.lock().unwrap().clear();
        r.act(json!({ "op": "clearFailures" }));
        r.act(json!({ "op": "setLocked", "locked": false }));
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap_or_else(|| st["now"].as_f64().unwrap() as i64), Ordering::SeqCst);
            let mono = st["mono"].clone();
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {i} ({op})");
            let mut events: Vec<Value> = Vec::new();
            let ret = match op {
                "raw" => {
                    let k = key(st["key"].as_str().unwrap());
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&k, t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&k).unwrap(),
                    }
                    Value::Null
                }
                "refuse" => {
                    for k in st["keys"].as_array().unwrap() {
                        r.store.refused.lock().unwrap().insert(k.as_str().unwrap().to_string());
                    }
                    Value::Null
                }
                "enablePin" => {
                    // The salt is the platform's draw: the one the stored record shows.
                    let stored = st["after"]["store"]["aregoland_app_lock"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok());
                    let salt = stored.as_ref().and_then(|s| s["pin"]["saltB64"].as_str()).map(str::to_string);
                    match r.act_raw(json!({ "op": "enablePin", "pin": st["pin"], "salt": salt })) {
                        Ok(d) if d["ret"] == json!(true) => Value::Null,
                        Ok(_) => threw("app_lock_storage_full"),
                        Err(CoreError::Refused(rule)) => threw(rule),
                        Err(e) => panic!("{at}: {e}"),
                    }
                }
                "disablePin" => r.act(json!({ "op": "disablePin" })).0,
                "disableBiometric" => r.act(json!({ "op": "disableBiometric" })).0,
                "verifyPin" => match r.act_raw(json!({ "op": "verifyPin", "pin": st["pin"], "mono": mono })) {
                    Ok(d) => d["ret"].clone(),
                    Err(CoreError::Refused("pin_record")) => threw("error"),
                    Err(e) => panic!("{at}: {e}"),
                },
                "enableBiometric" => {
                    if st["create"] == json!("cancel") {
                        threw("biometric_cancelled")
                    } else {
                        r.credentials += 1;
                        let id = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(format!("credential-{}", r.credentials));
                        match r.act(json!({ "op": "setBiometric", "credentialIdB64": id })).0 {
                            Value::Bool(true) => Value::Null,
                            _ => threw("app_lock_storage_full"),
                        }
                    }
                }
                "verifyBiometric" => {
                    // The prompt and the check of its answer stay on the web.
                    let b = r.ask(json!({ "q": "biometric" }));
                    if b["enabled"] != json!(true) || !b["credentialIdB64"].is_string() || st["get"] != json!("fits") {
                        json!(false)
                    } else {
                        r.act(json!({ "op": "clearFailures" }));
                        json!(true)
                    }
                }
                "recordFailure" => r.act(json!({ "op": "recordFailure", "at": st.get("at"), "mono": mono })).0,
                "waitMs" => r.ask(json!({ "q": "waitMs", "at": st.get("at"), "mono": mono })),
                "clearFailures" => r.act(json!({ "op": "clearFailures" })).0,
                "reset" => r.act(json!({ "op": "reset" })).0,
                "hint" => r.act(json!({ "op": "hint", "pin": st["pin"] })).0,
                "setAuto" => r.act(json!({ "op": "setAuto", "record": st["record"] })).0,
                "setLocked" => {
                    let (ret, ev) = r.act(json!({ "op": "setLocked", "locked": st["locked"] }));
                    events = ev;
                    ret
                }
                "recover" => {
                    let inputs = &st["inputs"];
                    r.act(json!({ "op": "recover", "noValue": inputs["noValue"], "inputMatches": inputs["inputMatches"], "mono": mono })).0
                }
                "setSecurity" | "contact" | "stale" | "latch" | "unlockEudi" => {
                    let a = match op {
                        "setSecurity" => json!({ "op": "setSecurity", "record": st["record"] }),
                        "stale" => json!({ "op": "stale", "windowMs": st["windowMs"] }),
                        other => json!({ "op": other }),
                    };
                    let (ret, ev) = r.act(a);
                    events = ev;
                    ret
                }
                other => panic!("no op {other}"),
            };
            assert!(same(&ret, &st["ret"]), "{at}: answer {ret} vs {}", st["ret"]);
            assert_eq!(Value::from(events), st["events"], "{at}: events");
            let after = &st["after"];
            for k in KEYS {
                assert_eq!(r.text(k), after["store"][k], "{at}: stored {k}");
            }
            assert_eq!(r.ask(json!({ "q": "active" })), after["active"], "{at}: isAppLockActive");
            assert_eq!(r.ask(json!({ "q": "pinEnabled" })), after["pinEnabled"], "{at}: isPinEnabled");
            assert_eq!(r.ask(json!({ "q": "biometricEnabled" })), after["biometricEnabled"], "{at}: isBiometricEnabled");
            assert!(same(&r.ask(json!({ "q": "waitMs", "mono": mono })), &after["waitMs"]), "{at}: unlockWaitMs");
            assert!(same(&r.ask(json!({ "q": "autoLock" })), &after["autoLock"]), "{at}: getAutoLockSettings");
            assert_eq!(r.ask(json!({ "q": "lockedNow" })), after["lockedNow"], "{at}: isAppLockedNow");
            assert!(same(&r.ask(json!({ "q": "security" })), &after["security"]), "{at}: getSecurityLockSettings");
            assert_eq!(r.ask(json!({ "q": "latched" })), after["latched"], "{at}: isLastContactLatched");
            // The read model says the same as the questions.
            let read = r.m.read(Card::App).unwrap();
            assert_eq!(read["appLock"]["active"], after["active"], "{at}: read model");
            assert!(same(&read["appLock"]["security"], &after["security"]), "{at}: read model security");
        }
    }
}

/// An action or question the part does not know is refused, never guessed.
#[test]
fn unknown_shapes_are_refused() {
    let mut r = rig();
    assert!(r.act_raw(json!({ "op": "verifyPin", "pin": "123456" })).is_err(), "mono is required");
    assert!(r.act_raw(json!({ "op": "enablePin", "pin": "123456", "salt": "c2hvcnQ=" })).is_err(), "a short salt");
    assert!(r.act_raw(json!({ "op": "setLocked", "locked": true, "why": 1 })).is_err());
    assert!(r.m.query(Card::App, json!({ "appLock": { "q": "waitMs" } })).is_err());
}
