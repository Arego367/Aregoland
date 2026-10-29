//! The account card's outbox (part `sync`), against the web app's vectors
//! (account-outbox.json, 3996d; writer
//! `scripts/native-shared/vectors/account-outbox.ts`, written before the web
//! ran it on the core): every step through card 2's JSON face as
//! `device-sync-outbox.ts` calls it, with the web's two-second timer done
//! here as the adapter does it (armed when the core says the list waits,
//! cleared when it says the waiting list was dropped) — the same answers, the
//! same stored text after every step (not flushed), the same number of
//! writes and timers.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-outbox.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A store that counts the outbox's writes.
struct Counting {
    inner: MemoryStore,
    writes: AtomicI64,
}

impl Store for Counting {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if *key == keys::AREGOLAND_DEVICE_SYNC_OUTBOX {
            self.writes.fetch_add(1, Ordering::SeqCst);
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

struct Web {
    m: AppModel,
    store: Arc<Counting>,
    /// The adapter's `saveTimer`.
    timer: bool,
    armed: i64,
    /// The adapter's parsed copy and its generation.
    kept: Option<(u64, Value)>,
}

impl Web {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "sync": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    /// The adapter's `afterCore`.
    fn after(&mut self, answer: &Value) {
        if answer["dropped"] == json!(true) {
            self.timer = false;
        }
        if answer["wait"] == json!(true) && !self.timer {
            self.timer = true;
            self.armed += 1;
        }
    }
    /// The adapter's read with its kept copy (`have` = the generation it holds).
    fn load(&mut self) -> Value {
        let mut q = json!({ "op": "outboxLoad" });
        if let Some((gen, _)) = &self.kept {
            q["have"] = json!(gen);
        }
        let a = self.act(q);
        self.after(&a);
        if a["same"] == json!(true) {
            return self.kept.as_ref().unwrap().1.clone();
        }
        let items: Value = serde_json::from_str(a["items"].as_str().unwrap()).unwrap();
        self.kept = Some((a["gen"].as_u64().unwrap(), items.clone()));
        items
    }
    fn enqueue(&mut self, event: &str, id: &str, at: &Value) -> Value {
        let a = self.act(json!({ "op": "outboxEnqueue", "event": event, "id": id, "at": at }));
        self.after(&a);
        a["id"].clone()
    }
    fn flush(&mut self) {
        self.timer = false;
        self.act(json!({ "op": "outboxFlush" }));
    }
    fn stored(&self) -> Value {
        match self.store.get(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap() {
            Some(b) => json!(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
}

/// The event as the web sends it in: its own `JSON.stringify` text (serde's
/// map would sort the members).
fn event_text_of(step: &Value) -> String {
    step["eventText"].as_str().unwrap().to_string()
}

#[test]
fn the_outbox_between_two_writes() {
    let v = vectors();
    let store = Arc::new(Counting { inner: MemoryStore::new(), writes: AtomicI64::new(0) });
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut w = Web { m: AppModel::new(cx), store, timer: false, armed: 0, kept: None };
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 50);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("outbox step {i} {}", step["op"]);
        let (w0, a0) = (w.store.writes.load(Ordering::SeqCst), w.armed);
        let ret = match step["op"].as_str().unwrap() {
            "load" => w.load(),
            "enqueue" => w.enqueue(&event_text_of(step), step["id"].as_str().unwrap(), &step["at"]),
            "many" => {
                let t0 = steps[1]["at"].as_i64().unwrap();
                for k in 0..step["count"].as_i64().unwrap() {
                    let ev = format!(r#"{{"type":"sync_change","pot":"contacts","op":"upsert","id":"m{k}","item":{{"id":"m{k}","name":"Name m{k}"}}}}"#);
                    w.enqueue(&ev, &format!("om{k}"), &json!(t0 + 100 + k));
                }
                Value::Null
            }
            "remove" => {
                let a = w.act(json!({ "op": "outboxRemove", "id": step["id"] }));
                w.after(&a);
                Value::Null
            }
            "flush" => {
                w.flush();
                Value::Null
            }
            "timer" => {
                if w.timer {
                    w.flush();
                }
                Value::Null
            }
            "raw" => {
                match step["value"].as_str() {
                    Some(t) => w.store.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, t.as_bytes()).unwrap(),
                    None => w.store.inner.remove(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap(),
                }
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(w.stored(), step["stored"], "{at}: stored");
        assert_eq!(json!(w.store.writes.load(Ordering::SeqCst) - w0), step["writes"], "{at}: writes");
        assert_eq!(json!(w.armed - a0), step["armed"], "{at}: timers armed");
        assert_eq!(json!(i64::from(w.timer)), step["waiting"], "{at}: a timer waits");
    }
}

/// `device-sync-store.json` (3642l): its writer flushes before every read, so
/// each step is the call and then a flush, through the same card face.
#[test]
fn the_flushed_outbox_steps_through_the_card() {
    let v: Value = {
        let p = format!("{}/../native/shared/generated/vectors/device-sync-store.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
    };
    let o = &v["outbox"];
    let store = Arc::new(Counting { inner: MemoryStore::new(), writes: AtomicI64::new(0) });
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let mut w = Web { m: AppModel::new(cx), store, timer: false, armed: 0, kept: None };
    let run = |w: &mut Web, step: &Value| {
        match step["op"].as_str().unwrap() {
            "enqueue" => {
                let got = w.enqueue(step["eventJson"].as_str().unwrap(), step["id"].as_str().unwrap(), &step["queuedAt"]);
                assert_eq!(got, step["returns"], "{step}");
            }
            "remove" => {
                let a = w.act(json!({ "op": "outboxRemove", "id": step["id"] }));
                w.after(&a);
            }
            other => panic!("no op {other}"),
        }
        w.flush();
        assert_eq!(w.stored(), step["stored"], "{step}");
    };
    for step in o["steps"].as_array().unwrap() {
        run(&mut w, step);
    }
    // A foreign stored list: loaded as its good entries, then the steps.
    let f = &o["foreign"];
    if let Some(text) = f["text"].as_str() {
        w.store.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, text.as_bytes()).unwrap();
        let ids: Vec<Value> = w.load().as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
        assert_eq!(json!(ids), f["loadedIds"]);
        for step in f["steps"].as_array().unwrap() {
            run(&mut w, step);
        }
    }
    let u = &o["unreadable"];
    w.store.inner.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, u["text"].as_str().unwrap().as_bytes()).unwrap();
    assert_eq!(json!(w.load().as_array().unwrap().len()), u["loaded"]);
}
