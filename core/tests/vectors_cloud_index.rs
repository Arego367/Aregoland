//! The user cloud's metadata index and a folder's view mode, against the web
//! app's vectors (cloud-index.json, 3642 card 10; writer
//! `scripts/native-shared/vectors/cloud-index.ts`, written before the web ran
//! them on the core): card 10 replays every step through the JSON face
//! exactly as the web's adapters (`cloud-index-sync.ts`,
//! `cloud-folder-mode.ts`) call it, and gives the same answers, fires the
//! same events and stores the same bytes. What the adapter hands to the sync
//! engine (`syncUpsert`/`syncRemove`, which stay on the web) is replayed here
//! on the core's deletion notes and compared with what the web sent.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{families, KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::json::iso;
use aregoland_core::transport::sync::tombstones::Tombstones;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-index.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const UNDEF: &str = "\u{0}undef";

/// The browser's store with the web's shelf: while `full`, a write is
/// refused and kept on the shelf, which reads see (`readLocal`) and the
/// committed store does not; switching `full` off clears it.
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

/// A caller-built record of the vectors: (JSON text without its `undefined`
/// members, every member name in the caller's order, the object itself).
fn record(text: &str) -> (String, Option<Vec<String>>, Jv) {
    let v = Jv::parse(text).unwrap();
    match &v {
        Jv::Obj(o) => {
            let keys: Vec<String> = o.keys().map(str::to_string).collect();
            (strip(&v).text(), Some(keys), v.clone())
        }
        other => (other.text(), None, v.clone()),
    }
}

/// The object without its `undefined` members (what `JSON.stringify` writes).
fn strip(v: &Jv) -> Jv {
    match v {
        Jv::Obj(o) => {
            let mut kept = Jv::obj();
            for (k, x) in o.iter() {
                if !x.is_str(UNDEF) {
                    kept.set(k, x.clone());
                }
            }
            Jv::Obj(kept)
        }
        other => other.clone(),
    }
}

/// `{ ...obj, updatedAt }` as the adapter builds it from the core's stamp.
fn stamped(v: &Jv, at: &str) -> Jv {
    let Jv::Obj(o) = v else { panic!("a record of the vectors is an object") };
    let mut out = o.clone();
    out.set("updatedAt", Jv::s(at));
    strip(&Jv::Obj(out))
}

fn pot_of(kind: &str) -> &'static str {
    match kind {
        "folder" => "cloudidx_folder",
        "file" => "cloudidx_file",
        "fileVersion" => "cloudidx_version",
        "fileTag" => "cloudidx_tag",
        "replica" => "cloudidx_replica",
        "settings" => "cloudidx_settings",
        "providerAccountRef" => "cloudidx_provider",
        other => panic!("no pot for {other}"),
    }
}

/// `{throws: "TypeError"}` where the web threw a TypeError.
fn thrown(e: CoreError) -> Value {
    match e {
        CoreError::Format(m) if m.starts_with("TypeError: ") => json!({ "throws": "TypeError" }),
        e => panic!("{e}"),
    }
}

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
    fn notes(&self) -> Tombstones {
        Tombstones::new(self.store.clone())
    }
}

fn events_of(done: &Value, into: &mut Vec<String>) {
    into.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
}

#[test]
fn every_index_and_folder_mode_step_as_the_web_did_it() {
    let v = vectors();
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let now = st["now"].as_i64().unwrap();
            r.clock.store(now, Ordering::SeqCst);
            let kind = st["kind"].as_str().unwrap_or("");
            let mut events: Vec<String> = Vec::new();
            let mut sent: Vec<String> = Vec::new();
            let got = match op {
                "read" => match r.ask(json!({ "index": { "q": "records", "kind": kind } })) {
                    // The adapter parses the text; the vector holds JSON.stringify of it.
                    Ok(t) => json!(Jv::parse(t.as_str().unwrap()).unwrap().text()),
                    Err(e) => thrown(e),
                },
                "readOne" => r.ask(json!({ "index": { "q": "record", "kind": kind, "id": st["id"] } })).unwrap_or_else(thrown),
                "saveIn" => {
                    let (t, _, _) = record(st["record"].as_str().unwrap());
                    match r.act(json!({ "index": { "op": "save", "kind": kind, "record": t } })) {
                        Ok(done) => {
                            events_of(&done, &mut events);
                            done["ret"].clone()
                        }
                        Err(e) => thrown(e),
                    }
                }
                "removeIn" => match r.act(json!({ "index": { "op": "remove", "kind": kind, "id": st["id"] } })) {
                    Ok(done) => {
                        events_of(&done, &mut events);
                        done["ret"].clone()
                    }
                    Err(e) => thrown(e),
                },
                "save" => {
                    let (t, keys, obj) = record(st["record"].as_str().unwrap());
                    match r.act(json!({ "index": { "op": "saveStamped", "kind": kind, "record": t, "keys": keys } })) {
                        Ok(done) => {
                            events_of(&done, &mut events);
                            let item = match done["stampedAt"].as_str() {
                                Some(s) => stamped(&obj, s),
                                None => strip(&obj),
                            };
                            // syncUpsert: the note gives way, the change goes out.
                            let id = item.get("id").cloned().unwrap();
                            let id_text = match &id {
                                Jv::Str(_) => aregoland_core::jsv::jv::lossy(id.as_str().unwrap()),
                                other => other.text(),
                            };
                            if id.truthy() {
                                r.notes().clear(pot_of(kind), &id_text).unwrap_or(());
                                let up = match item.get("updatedAt") {
                                    Some(u) if u.truthy() => u.text(),
                                    _ => Jv::s(&iso(now)).text(),
                                };
                                sent.push(format!(r#"{{"op":"upsert","pot":"{}","id":{},"item":{},"updatedAt":{}}}"#, pot_of(kind), id.text(), item.text(), up));
                            }
                            done["ret"].clone()
                        }
                        Err(e) => thrown(e),
                    }
                }
                "remove" => match r.act(json!({ "index": { "op": "remove", "kind": kind, "id": st["id"] } })) {
                    Ok(done) => {
                        events_of(&done, &mut events);
                        // syncRemove: the deletion note, then the removal goes out.
                        let id = st["id"].as_str().unwrap();
                        if !id.is_empty() {
                            r.notes().mark(pot_of(kind), id, now as f64, now).unwrap_or(());
                            sent.push(format!(r#"{{"op":"remove","pot":"{}","id":{},"updatedAt":"{}"}}"#, pot_of(kind), json!(id), iso(now)));
                        }
                        Value::Null
                    }
                    Err(e) => thrown(e),
                },
                "stamp" => {
                    let (_, _, obj) = record(st["record"].as_str().unwrap());
                    let s = r.ask(json!({ "index": { "q": "stamp" } })).unwrap();
                    json!(stamped(&obj, s.as_str().unwrap()).text())
                }
                "modeLoad" => r.ask(json!({ "folderMode": { "q": "load", "folderId": st["folderId"] } })).unwrap(),
                "modeSave" => r.act(json!({ "folderMode": { "op": "save", "folderId": st["folderId"], "mode": st["mode"] } })).unwrap(),
                "modeDetect" => r.ask(json!({ "folderMode": { "q": "detect", "mimes": st["mimes"] } })).unwrap_or_else(thrown),
                "modeResolve" => r.ask(json!({ "folderMode": { "q": "resolve", "folderId": st["folderId"], "mimes": st["mimes"] } })).unwrap(),
                "topBookmark" => Value::Array(
                    st["topIds"].as_array().unwrap().iter().map(|id| r.ask(json!({ "folderMode": { "q": "topBookmark", "tops": st["tops"], "topId": id } })).unwrap()).collect(),
                ),
                "full" => {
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
            let want_events: Vec<String> = st["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()).filter(|e| e.starts_with("aregoland-cloud-index-")).collect();
            assert_eq!(events, want_events, "{at}: events");
            let want_sent: Vec<String> = st["sent"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()).collect();
            assert_eq!(sent, want_sent, "{at}: handed to the sync engine");
            let after = st["after"].as_object().unwrap();
            for (key, want) in after {
                assert_eq!(&r.committed(key), want, "{at}: stored {key}");
            }
            // No view mode stored that the web did not store.
            for key in r.store.inner.members(&families::AREGOLAND_CLOUD_FOLDERMODE_V1_).unwrap() {
                assert!(after.contains_key(key.name()), "{at}: {} stored, not on the web", key.name());
            }
        }
    }
    assert!(steps > 100, "the vectors hold {steps} steps");
}
