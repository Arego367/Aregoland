//! The account card's guardian lock part, against the web app's vectors
//! (account-guardian-locks.json, 3900a; writer
//! `scripts/native-shared/vectors/account-guardian-locks.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face
//! exactly as `child-lock.ts`, `guardian-locks.ts` and
//! `guardian-setting-unreadable.ts` call it — with the facts the web read
//! from other cards for that step — with the same answers, the same stored
//! bytes and the same number of notices.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_child_settings", keys::AREGOLAND_CHILD_SETTINGS),
    ("aregoland_guardian_approved", keys::AREGOLAND_GUARDIAN_APPROVED),
    ("aregoland_child_room_likes", keys::AREGOLAND_CHILD_ROOM_LIKES),
    ("aregoland_child_call_votes", keys::AREGOLAND_CHILD_CALL_VOTES),
    ("aregoland_child_world_mode", keys::AREGOLAND_CHILD_WORLD_MODE),
    ("aregoland_child_space_search", keys::AREGOLAND_CHILD_SPACE_SEARCH),
    ("aregoland_child_strangers", keys::AREGOLAND_CHILD_STRANGERS),
    ("aregoland_child_allow_links", keys::AREGOLAND_CHILD_ALLOW_LINKS),
    ("aregoland_guardian_locks", keys::AREGOLAND_GUARDIAN_LOCKS),
    ("aregoland_guardian_setting_unreadable", keys::AREGOLAND_GUARDIAN_SETTING_UNREADABLE),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig(t0: i64) -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(t0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianLock": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    /// `(answer, notices)`.
    fn act(&mut self, a: Value) -> (Value, u64) {
        let done = self.m.act(Card::Account, json!({ "guardianLock": a })).unwrap_or_else(|e| panic!("{a}: {e}"));
        (done["answer"].clone(), done["notices"].as_u64().unwrap())
    }
    fn raw(&self, k: &LocalKey) -> Value {
        match self.store.get(k).unwrap() {
            Some(b) => json!(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

fn split(key: &Value) -> Value {
    let k = key.as_str().unwrap();
    if k.is_empty() { json!([]) } else { json!(k.split('\0').collect::<Vec<_>>()) }
}

#[test]
fn the_guardian_lock_records_step_by_step() {
    let v = vectors("account-guardian-locks.json");
    let me = v["me"].as_str().unwrap();
    let steps = v["steps"].as_array().unwrap();
    // 4703f: 1,826 steps since the web's calls-gate steps left (2,070 before).
    assert!(steps.len() > 1800);
    let mut r = rig(steps[0]["now"].as_i64().unwrap());
    for (i, step) in steps.iter().enumerate() {
        let at = format!("guardian lock step {i} {}", step["op"]);
        r.now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let f = &step["facts"];
        let facts = json!({
            "child": f["child"], "self": f["self"], "locked": f["locked"],
            "quietSet": f["quietSet"], "hidden": f["hidden"], "fskParent": f["fskParent"],
        });
        let k = step["kategorie"].clone();
        let mut notices = 0;
        let ret = match step["op"].as_str().unwrap() {
            "raw" => {
                let name = step["key"].as_str().unwrap();
                if let Some((_, key)) = OWNED.iter().find(|(n, _)| *n == name) {
                    r.set(key, &step["value"]);
                }
                Value::Null
            }
            // The account state: the child flag is the store's (the call
            // limit reads it); the rest reaches the core as facts.
            "account" => {
                let mut id = json!({ "deviceId": me, "displayName": "Kim" });
                if step["isChild"] == json!(true) {
                    id["is_child"] = json!(true);
                }
                r.set(&keys::AREGOLAND_IDENTITY, &json!(id.to_string()));
                Value::Null
            }
            "server" | "resetServer" | "clock" => Value::Null,
            g @ ("roomLikes" | "callVotes" | "worldMode" | "strangers" | "spaceSearch" | "callsBlocked") => {
                r.ask(json!({ "q": "gate", "gate": g, "child": f["child"], "self": f["self"] }))
            }
            "callsEnabled" => r.ask(json!({ "q": "callsEnabled" })),
            "maxCall" => match r.ask(json!({ "q": "maxCall" })) {
                Value::Null => json!("Infinity"),
                n => n,
            },
            "saveCalls" => {
                notices = r.act(json!({ "op": "saveCalls", "enabled": step["enabled"] })).1;
                Value::Null
            }
            "approved" => r.ask(json!({ "q": "approved" })),
            "isApproved" => r.ask(json!({ "q": "isApproved", "id": step["id"] })),
            op @ ("approve" | "unapprove") => {
                notices = r.act(json!({ "op": op, "id": step["id"] })).1;
                Value::Null
            }
            "record" => {
                let mut a = json!({ "op": "record", "kategorie": k });
                if let Some(g) = step.get("guardianId") {
                    a["guardianId"] = g.clone();
                }
                notices = r.act(a).1;
                Value::Null
            }
            "clearLocks" => {
                notices = r.act(json!({ "op": "clearLocks" })).1;
                Value::Null
            }
            "locked" => r.ask(json!({ "q": "locked", "kategorie": k, "facts": facts })),
            "setter" => r.ask(json!({ "q": "setter", "kategorie": k, "guardians": step["guardians"], "facts": facts })),
            "self" => r.ask(json!({ "q": "selfDetermined", "kategorie": k, "self": f["self"] })),
            "notice" => r.ask(json!({ "q": "notice", "kategorie": k })),
            "keep" => {
                notices = r
                    .act(json!({
                        "op": "keep", "kategorie": k, "guardianId": step["guardianId"], "timestamp": step["timestamp"],
                        "frame": step["frameText"], "self": f["self"],
                    }))
                    .1;
                Value::Null
            }
            op @ ("markSafe" | "drop") => {
                notices = r.act(json!({ "op": op, "kategorie": k })).1;
                Value::Null
            }
            "clearUnreadable" => {
                notices = r.act(json!({ "op": "clearUnreadable" })).1;
                Value::Null
            }
            "categories" => {
                let (key, n) = r.act(json!({ "op": "unreadable", "ask": "categories" }));
                notices = n;
                split(&key)
            }
            "safeKey" => {
                let (key, n) = r.act(json!({ "op": "unreadable", "ask": "safe" }));
                notices = n;
                key
            }
            "replay" => {
                let (texts, n) = r.act(json!({ "op": "unreadable", "ask": "replay" }));
                notices = n;
                let frames: Vec<Value> = texts.as_array().unwrap().iter().map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()).collect();
                json!({ "n": frames.len(), "frames": frames })
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        assert_eq!(notices, step["events"].as_u64().unwrap(), "{at}: notices");
        for (name, key) in OWNED {
            assert_eq!(r.raw(key), step["store"][*name], "{at}: stored {name}");
        }
    }
}
