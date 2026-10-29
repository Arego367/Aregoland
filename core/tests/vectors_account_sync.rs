//! The account card's sync part, against the web app's vectors: the records
//! beside the outbox (account-sync.json, 3996b; writer
//! `scripts/native-shared/vectors/account-sync.ts`, written before the web
//! ran them on the core) and the deletion notes and the future clamp
//! (device-sync-store.json, 3642l) — every step through card 2's JSON face
//! exactly as `device-sync.ts`, `device-sync-tombstones.ts` and
//! `device-sync-clock.ts` call it, with the same answers, the same stored
//! bytes and the same notices. What the manager keeps on the web (the
//! registry fetch with its „listed" rule, the timers) is done here as it
//! does it.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_device_sync_known_devices", keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES),
    ("aregoland_device_sync_seen", keys::AREGOLAND_DEVICE_SYNC_SEEN),
    ("aregoland_device_sync_sealed_peers", keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS),
    ("aregoland_device_sync_broken", keys::AREGOLAND_DEVICE_SYNC_BROKEN),
    ("aregoland_sync_tombstones", keys::AREGOLAND_SYNC_TOMBSTONES),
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
        self.m.query(Card::Account, json!({ "sync": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "sync": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn raw(&self, k: &LocalKey) -> Value {
        match self.store.get(k).unwrap() {
            Some(b) => json!(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
    fn set_raw(&self, name: &str, v: &Value) {
        let k = OWNED.iter().find(|(n, _)| *n == name).map(|(_, k)| k).unwrap_or_else(|| panic!("no key {name}"));
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

/// `readOwnClusterDevices` + the „listed" rule of `seedKnownDevices`: the
/// linked ids when the answer lists this device, else nothing to reconcile.
fn listed(registry: &Value, me: &str) -> Option<Vec<String>> {
    let [status, body] = registry.as_array().map(|a| [a[0].clone(), a[1].clone()])?;
    if status != json!(200) {
        return None;
    }
    let rows = body["linked_identities"].as_array()?;
    let own = rows.iter().find(|r| r["device_id"] == json!(me))?;
    if own["is_separated"] == json!(true) {
        return None;
    }
    Some(rows.iter().filter(|r| r["is_separated"] != json!(true)).map(|r| r["device_id"].as_str().unwrap().to_string()).collect())
}

#[test]
fn the_sync_records_step_by_step() {
    let v = vectors("account-sync.json");
    let me = v["me"].as_str().unwrap().to_string();
    let steps = v["steps"].as_array().unwrap();
    let mut r = rig(steps[0]["now"].as_i64().unwrap());
    // The manager's own set (`this.knownDevices`) and its save timer.
    let mut known: Vec<String> = Vec::new();
    r.act(json!({ "op": "forget" }));
    assert!(steps.len() > 150);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("sync step {i} {}", step["op"]);
        r.now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let id = step["id"].as_str().unwrap_or("").to_string();
        let mut notices = 0;
        let ret = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set_raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            "clock" => Value::Null,
            "fresh" => {
                r.act(json!({ "op": "forget" }));
                known.clear();
                Value::Null
            }
            "known" => r.ask(json!({ "q": "known", "dedupe": false })),
            "loadKnown" => {
                if let Some(ids) = r.ask(json!({ "q": "known", "dedupe": true })).as_array() {
                    known = ids.iter().map(|x| x.as_str().unwrap().to_string()).collect();
                }
                json!(known)
            }
            "seed" => {
                if let Some(allowed) = listed(&step["registry"], &me) {
                    let done = r.act(json!({ "op": "reconcile", "me": me, "known": known, "allowed": allowed }));
                    known = done["known"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                    if done["brokenChanged"] == json!(true) {
                        notices += 1;
                    }
                }
                json!(known)
            }
            "seen" => r.ask(json!({ "q": "seen", "id": id })),
            "remember" => {
                let mut a = json!({ "op": "remember", "id": id, "sealed": step["sealed"] });
                if let Some(ob) = step["ob"].as_str() {
                    a["ob"] = json!(ob);
                }
                r.act(a);
                Value::Null
            }
            "many" => {
                for n in 0..step["count"].as_u64().unwrap() {
                    let mut a = json!({ "op": "remember", "id": format!("m{n}"), "sealed": n % 3 == 0 });
                    if n % 2 == 0 {
                        a["ob"] = json!(format!("m{n}"));
                    }
                    r.act(a);
                }
                Value::Null
            }
            "flushSeen" => {
                r.act(json!({ "op": "flushSeen" }));
                Value::Null
            }
            "sealed" => r.ask(json!({ "q": "sealedPeer", "id": id })),
            "noteSealed" => {
                r.act(json!({ "op": "noteSealed", "id": id }));
                Value::Null
            }
            "manySealed" => {
                for n in 0..step["count"].as_u64().unwrap() {
                    r.act(json!({ "op": "noteSealed", "id": format!("p{n}") }));
                }
                Value::Null
            }
            "fail" => {
                let done = r.act(json!({ "op": "fail", "sender": id }));
                if done["stored"] != json!("no") {
                    notices += 1;
                }
                Value::Null
            }
            "success" => {
                if r.act(json!({ "op": "heal", "sender": id })) == json!(true) {
                    notices += 1;
                }
                Value::Null
            }
            "resetCounters" => {
                r.act(json!({ "op": "resetCounters" }));
                Value::Null
            }
            "failure" => r.ask(json!({ "q": "failure" })),
            // `markTombstones` / `markTombstone`: a time JSON cannot carry
            // (`null` here) is answered by the adapter before the core.
            "marks" | "mark" => {
                let many = step["op"] == json!("marks");
                let mut a = if many { json!({ "op": "markMany", "pot": step["pot"], "ids": step["ids"] }) } else { json!({ "op": "mark", "pot": step["pot"], "id": step["id"] }) };
                let finite = match step.get("at") {
                    None => true,
                    Some(Value::Number(_)) => {
                        a["at"] = step["at"].clone();
                        true
                    }
                    Some(_) => false,
                };
                if finite {
                    r.act(a);
                }
                Value::Null
            }
            "noteAt" => r.ask(json!({ "q": "tombstonedAt", "pot": step["pot"], "id": step["id"] })),
            "clearBroken" => {
                r.act(json!({ "op": "clearBroken" }));
                notices += 1;
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(json!(notices), step["events"], "{at}: the broken notices");
        for (name, k) in OWNED {
            assert_eq!(r.raw(k), step["store"][*name], "{at}: stored {name}");
        }
    }
}

#[test]
fn the_deletion_notes_through_the_card() {
    let v = vectors("device-sync-store.json");
    let t = &v["tombstones"];
    let mut r = rig(t["now"].as_i64().unwrap());
    for (i, step) in t["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("tombstone step {i} {}", step["op"]);
        match step["op"].as_str().unwrap() {
            "mark" => {
                // The adapter returns before the core for a time JSON cannot carry.
                if step["deletedAtMs"].is_number() {
                    r.act(json!({ "op": "mark", "pot": step["pot"], "id": step["id"], "at": step["deletedAtMs"] }));
                }
            }
            "clear" => {
                r.act(json!({ "op": "clear", "pot": step["pot"], "id": step["id"] }));
            }
            "merge" => {
                let mut a = json!({ "op": "merge", "incoming": step["incomingJson"] });
                if !step["allowed"].is_null() {
                    a["allowed"] = step["allowed"].clone();
                }
                assert_eq!(r.act(a), step["effective"], "{at}: effective");
            }
            other => panic!("{at}: no op {other}"),
        }
        assert_eq!(r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES), step["stored"], "{at}: stored");
    }
    for q in t["queries"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "tombstonedAt", "pot": q["pot"], "id": q["id"] })).as_f64(), q["tombstonedAt"].as_f64(), "{q}");
        assert_eq!(r.ask(json!({ "q": "resurrection", "pot": q["pot"], "id": q["id"], "ts": q["recordTsMs"] })), q["isResurrection"], "{q}");
    }
    assert_eq!(r.ask(json!({ "q": "export", "pots": t["exportPots"] })), t["exported"]);
    // The delivery notes' cap: the stored start, then one note more.
    let cap = &t["cap"];
    let mut r = rig(t["now"].as_i64().unwrap());
    r.store.put(&keys::AREGOLAND_SYNC_TOMBSTONES, cap["start"].as_str().unwrap().as_bytes()).unwrap();
    r.act(json!({ "op": "mark", "pot": "contacts", "id": "cx", "at": t["now"] }));
    let stored: Value = serde_json::from_str(r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES).as_str().unwrap()).unwrap();
    assert_eq!(stored["delivery_intro"].as_object().unwrap().len() as u64, cap["deliveryIntroCount"].as_u64().unwrap());
}

/// The adapter's in-place change: the core's paths, set to its `now`.
fn apply(v: &mut Jv, path: &[Value], now: &str) {
    let (last, rest) = path.split_last().unwrap();
    let mut at = v;
    for step in rest {
        at = match (at, step) {
            (Jv::Arr(a), Value::Number(n)) => &mut a[n.as_u64().unwrap() as usize],
            (Jv::Obj(o), Value::String(k)) => o.get_mut(k).unwrap(),
            _ => panic!("bad path"),
        };
    }
    match (at, last) {
        (Jv::Arr(a), Value::Number(n)) => a[n.as_u64().unwrap() as usize] = Jv::s(now),
        (Jv::Obj(o), Value::String(k)) => o.set(k, Jv::s(now)),
        _ => panic!("bad path"),
    }
}

#[test]
fn the_future_clamp_through_the_card() {
    let v = vectors("device-sync-store.json");
    let c = &v["clamp"];
    let r = rig(c["now"].as_i64().unwrap());
    for m in c["ms"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "clampMs", "ms": m["ms"] })).as_f64(), m["clamped"].as_f64(), "{m}");
    }
    for e in c["events"].as_array().unwrap() {
        let before = e["before"].as_str().unwrap();
        let out = r.ask(json!({ "q": "clampPaths", "value": before }));
        let mut value = Jv::parse(before).unwrap();
        for p in out["paths"].as_array().unwrap() {
            apply(&mut value, p.as_array().unwrap(), out["now"].as_str().unwrap());
        }
        assert_eq!(value.text(), e["after"].as_str().unwrap(), "{before}");
    }
}
