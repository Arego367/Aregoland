//! The account card's guardian relay part, against the web app's vectors
//! (account-guardian-relay.json, 3900r; writer
//! `scripts/native-shared/vectors/account-guardian-relay.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `guardian-relay-outbox.ts` and `guardian-relay-crypto.ts` call it — the
//! same answers and the same stored bytes. The fresh relay ids and the seals
//! are the web's (its random draws, card 10's sealing): the replay takes them
//! from what the web stored, and opens the web's envelopes with the core.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianRelay": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn stored(&self) -> Value {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, t.as_bytes()).unwrap(),
            None => self.store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap(),
        }
    }
    /// The adapter's `loadItems`: the missing ids handed in — the ones the web drew.
    fn load(&mut self, after: &Value) -> Result<(), String> {
        let n = self.ask(json!({ "q": "missing" }))?.as_u64().unwrap() as usize;
        if n > 0 {
            let list: Vec<Value> = serde_json::from_str(after.as_str().unwrap()).unwrap();
            let before: Vec<Value> = serde_json::from_str(self.stored().as_str().unwrap()).unwrap();
            let ids: Vec<Value> = before
                .iter()
                .zip(&list)
                .filter(|(b, _)| !b["relayId"].as_str().is_some_and(|s| !s.is_empty()))
                .map(|(_, a)| a["relayId"].clone())
                .collect();
            assert_eq!(ids.len(), n);
            self.act(json!({ "op": "migrate", "ids": ids }));
        }
        Ok(())
    }
}

/// The stored entry of a key (in the web's key order).
fn entry(store: &Value, key: &str) -> Option<Jv> {
    let Some(Jv::Arr(list)) = Jv::parse(store.as_str()?) else { return None };
    list.into_iter().find(|i| i.get("key").is_some_and(|k| k.is_str(key)))
}

fn texts(v: Option<&Jv>) -> Option<Value> {
    v.map(Jv::to_value)
}

#[test]
fn the_relay_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-relay.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut opened = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("relay step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let ret = &step["ret"];
        let after = &step["store"];
        match step["op"].as_str().unwrap() {
            "raw" => r.set(&step["value"]),
            "clock" | "gone" | "noGuardians" => {}
            "items" => match r.load(after) {
                Err(_) => assert_eq!(step["error"], json!("threw"), "{at}"),
                Ok(()) => {
                    let items: Value = serde_json::from_str(r.ask(json!({ "q": "items" })).unwrap().as_str().unwrap()).unwrap();
                    assert_eq!(&items, ret, "{at}");
                }
            },
            "relayKey" => assert_eq!(&r.ask(json!({ "q": "key", "payload": step["payload"] })).unwrap(), ret, "{at}"),
            "fits" => {
                let n = step["n"].as_i64().unwrap();
                let q = match n {
                    -2 => json!({ "q": "fits" }),
                    -1 => json!({ "q": "fits", "json": json!({ "t": "x", "pad": "ä".repeat(966) }).to_string() }),
                    n => json!({ "q": "fits", "json": format!("{{\"t\":\"x\",\"pad\":\"{}\"}}", "a".repeat(n as usize)) }),
                };
                assert_eq!(&r.ask(q).unwrap(), ret, "{at}");
            }
            op @ ("queue" | "enqueue" | "sealed") => {
                let payload = if op == "sealed" { &step["stub"] } else { &step["payload"] };
                let key = r.ask(json!({ "q": "key", "payload": payload })).unwrap();
                let key = key.as_str().unwrap().to_string();
                // The web's checks before the core: a key, and for a stub what fits.
                let fits = op == "sealed" || r.ask(json!({ "q": "fits", "json": payload.to_string() })).unwrap() == json!(true);
                let held = entry(after, &key);
                if key.is_empty() || !fits || held.is_none() {
                    assert!(matches!(ret, Value::String(s) if s == "refused") || *ret == json!(false), "{at}: {ret}");
                } else {
                    r.load(after).unwrap();
                    let h = held.unwrap();
                    let mut a = json!({
                        "op": "queue", "payload": h.get("payload").unwrap().text(), "relayId": h.get("relayId").unwrap().to_value(),
                        "shelfMax": 5_000_000,
                    });
                    for k in ["sealed", "sealedFor", "unsealedFor"] {
                        if let Some(x) = texts(h.get(k)) {
                            a[k] = x;
                        }
                    }
                    let out = r.act(a);
                    assert_eq!(out["stored"], json!(true), "{at}");
                }
            }
            "current" => assert_eq!(&r.ask(json!({ "q": "current", "payload": step["payload"] })).unwrap(), ret, "{at}"),
            "waiting" => {
                let id = match step.get("relayId") {
                    Some(id) => id.clone(),
                    None => entry(after, "space_join_request:s1").and_then(|e| e.get("relayId").map(Jv::to_value)).unwrap_or(Value::Null),
                };
                assert_eq!(&r.ask(json!({ "q": "waiting", "relayId": id })).unwrap(), ret, "{at}");
            }
            "open" => {
                let who = if step["as"] == json!("stranger") { &v["stranger"] } else { &v["guardian"] };
                let sealed = entry(after, "space_join_request:s1").and_then(|e| e.get("sealed").map(Jv::to_value)).unwrap_or(json!([]));
                let list = if step.get("junk").is_some() {
                    let mut l = vec![json!(5), json!(""), json!("kaputt"), json!("UFd2MQAAAA==")];
                    l.extend(sealed.as_array().unwrap().iter().cloned());
                    json!(l)
                } else if step.get("notList").is_some() {
                    json!("x")
                } else {
                    sealed
                };
                let out = r.act(json!({ "op": "open", "jwk": who["key"].to_string(), "deviceId": who["id"], "sealed": list }));
                let got = out.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap());
                assert_eq!(&got, ret, "{at}");
                if !got.is_null() {
                    opened += 1;
                }
            }
            "drop" => {
                r.load(after).unwrap();
                r.act(json!({ "op": "drop" }));
            }
            other => panic!("{at}: no op {other}"),
        }
        assert_eq!(r.stored(), *after, "{at}: stored");
    }
    assert_eq!(opened, 2);
}
