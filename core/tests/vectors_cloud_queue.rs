//! The Nest upload queue and the capture state, against the web app's
//! vectors (cloud-queue.json, 3835c card 10; writer
//! `scripts/native-shared/vectors/cloud-queue.ts`, written before the web ran
//! them on the core): card 10 replays every step through the JSON face
//! exactly as the web's adapters (`nest/nest-upload-queue.ts`,
//! `media-capture-state.ts`, `nest/nest-capture-settings.ts`) call it, and
//! gives the same answers, fires the same events and stores the same bytes.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{families, KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store with the web's shelf (as in vectors_cloud_index.rs).
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
    shelf: Mutex<HashMap<String, Vec<u8>>>,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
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
    store: Arc<Browser>,
    clock: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let clock = Arc::new(AtomicI64::new(0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock }
}

fn thrown(e: CoreError) -> Value {
    match e {
        CoreError::Format(m) if m.starts_with("TypeError: ") => json!({ "throws": "TypeError" }),
        e => panic!("{e}"),
    }
}

/// A JSON value of the vectors as the text the adapter hands over
/// (`JSON.stringify` of the parsed value — member order kept).
fn text_of(v: &Value) -> String {
    Jv::parse(v.as_str().unwrap()).unwrap().text()
}

const FAMILIES: [KeyFamily; 5] = [
    families::AREGOLAND_PHOTOBACKUP_ENABLED_V1_,
    families::AREGOLAND_PHOTOBACKUP_FOLDERID_V1_,
    families::AREGOLAND_PHOTOBACKUP_RETRYQUEUE_V1_,
    families::AREGOLAND_NESTCAPTURE_WAITINGQUEUE_V1_,
    families::AREGOLAND_NESTCAPTURE_V1_,
];

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Cloud, a)
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Cloud, q)
    }
    fn committed(&self, name: &str) -> Value {
        let key = LocalKey::known(name).unwrap();
        self.store.inner.get(&key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    /// An action whose answer carries the events; `null` as the web's `void`.
    fn evented(&mut self, a: Value, events: &mut Vec<String>) -> Value {
        match self.act(a) {
            Ok(done) => {
                events.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
                Value::Null
            }
            Err(e) => thrown(e),
        }
    }
}

#[test]
fn every_queue_and_capture_step_as_the_web_did_it() {
    let v = vectors();
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.clock.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut events: Vec<String> = Vec::new();
            let (hash, url) = (&st["hash"], &st["url"]);
            let got = match op {
                "items" => json!(text_of(&r.ask(json!({ "queue": { "q": "items" } })).unwrap())),
                "enqueue" => r.evented(json!({ "queue": { "op": "enqueue", "item": text_of(&st["item"]), "urls": st["urls"] } }), &mut events),
                "remove" => r.evented(json!({ "queue": { "op": "remove", "hash": hash } }), &mut events),
                "dropTarget" => r.evented(json!({ "queue": { "op": "dropTarget", "hash": hash, "url": url } }), &mut events),
                "peerTried" => r.evented(json!({ "queue": { "op": "peerTried", "hash": hash, "url": url, "sent": st["sent"] } }), &mut events),
                "uploadId" => r.evented(json!({ "queue": { "op": "uploadId", "hash": hash, "url": url, "id": st["id"] } }), &mut events),
                "outcome" => {
                    let o = &st["outcome"];
                    let mut a = json!({ "op": "outcome", "hash": hash, "url": url, "kind": o["kind"] });
                    if let Some(info) = o.get("info") {
                        a["info"] = json!(text_of(info));
                    }
                    if let Some(id) = o.get("uploadId") {
                        a["uploadId"] = id.clone();
                    }
                    r.evented(json!({ "queue": a }), &mut events)
                }
                "waiting" => {
                    let mut out = Vec::new();
                    let mut err = None;
                    for u in st["urls"].as_array().unwrap() {
                        match r.ask(json!({ "queue": { "q": "waiting", "url": u } })) {
                            Ok(n) => out.push(n),
                            Err(e) => {
                                err = Some(thrown(e));
                                break;
                            }
                        }
                    }
                    err.unwrap_or(Value::Array(out))
                }
                "full" => match r.ask(json!({ "queue": { "q": "full" } })) {
                    Ok(t) => json!(text_of(&t)),
                    Err(e) => thrown(e),
                },
                "backupOn" => r.ask(json!({ "capture": { "q": "backup", "deviceId": st["deviceId"] } })).unwrap(),
                "setBackup" => r.act(json!({ "capture": { "op": "backup", "deviceId": st["deviceId"], "on": st["on"] } })).unwrap(),
                "folder" => r.ask(json!({ "capture": { "q": "folder", "deviceId": st["deviceId"] } })).unwrap(),
                "setFolder" => r.act(json!({ "capture": { "op": "folder", "deviceId": st["deviceId"], "id": st["id"] } })).unwrap(),
                "park" => r.act(json!({ "capture": { "op": "park", "list": st["list"], "deviceId": st["deviceId"], "items": text_of(&st["items"]) } })).unwrap(),
                "noteFailed" => r.act(json!({ "capture": { "op": "noteFailed", "deviceId": st["deviceId"], "item": text_of(&st["item"]) } })).unwrap(),
                "clear" => r.act(json!({ "capture": { "op": "clear", "list": st["list"], "deviceId": st["deviceId"] } })).unwrap(),
                "take" => {
                    let t = r.act(json!({ "capture": { "op": "take", "list": st["list"], "deviceId": st["deviceId"] } })).unwrap();
                    json!({ "items": text_of(&t["items"]), "off": t["off"] })
                }
                "nestSwitch" => Value::Array(
                    st["areas"].as_array().unwrap().iter().map(|a| r.ask(json!({ "capture": { "q": "nestSwitch", "deviceId": st["deviceId"], "area": a } })).unwrap()).collect(),
                ),
                "setNestSwitch" => r.evented(json!({ "capture": { "op": "nestSwitch", "deviceId": st["deviceId"], "area": st["area"], "on": st["on"] } }), &mut events),
                "needsObserver" => r.ask(json!({ "capture": { "q": "needsObserver", "deviceId": st["deviceId"] } })).unwrap(),
                "full-store" => {
                    let on = st["on"].as_bool().unwrap();
                    r.store.full.store(on, Ordering::SeqCst);
                    if !on {
                        r.store.shelf.lock().unwrap().clear();
                    }
                    Value::Null
                }
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "{at}: answer");
            // The store's own event (`aregoland-local-write-changed`) is the web's store door.
            let want_events: Vec<String> =
                st["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()).filter(|e| e != "aregoland-local-write-changed").collect();
            assert_eq!(events, want_events, "{at}: events");
            let after = st["after"].as_object().unwrap();
            for (key, want) in after {
                assert_eq!(&r.committed(key), want, "{at}: stored {key}");
            }
            for f in FAMILIES {
                for key in r.store.inner.members(&f).unwrap() {
                    assert!(after.contains_key(key.name()), "{at}: {} stored, not on the web", key.name());
                }
            }
        }
    }
    assert!(steps > 80, "the vectors hold {steps} steps");
}
