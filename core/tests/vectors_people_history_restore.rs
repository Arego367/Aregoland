//! The people card's history-restore part (4457c) against the web app's
//! vectors (people-history-restore.json; writer
//! `scripts/native-shared/vectors/people-history-restore.ts`, written before
//! the web ran it on the core): every step through card 4's JSON face as
//! `history-restore.ts` and `history-restore-offer.ts` call it — the web's own
//! halves (the pot's orders, who is a known peer, the history save of the
//! restored block) done here as the adapter does them — with the same answers,
//! the same bytes in this part's stores, as committed and as read through the
//! shelf, the same histories and a change event exactly where the web sent one.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[derive(Default)]
pub struct WebStore {
    pub inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    pub full: AtomicBool,
}

impl WebStore {
    /// A write of the web's own that landed puts the shelf down (`retryShelf`).
    fn landed(&self) {
        for (k, v) in std::mem::take(&mut *self.shelf.lock().unwrap()) {
            self.inner.put(&LocalKey::known(&k).unwrap(), &v).unwrap();
        }
    }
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
        let mut out = self.inner.members(family)?;
        for k in self.shelf.lock().unwrap().keys() {
            if k.starts_with(family.prefix()) && !out.iter().any(|o| o.name() == k) {
                out.push(LocalKey::known(k).unwrap());
            }
        }
        Ok(out)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<WebStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::People, json!({ "historyRestore": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::People, json!({ "historyRestore": a })).map_err(|e| e.to_string())
    }
    fn text(&self, k: &str, committed: bool) -> Value {
        let key = LocalKey::known(k).unwrap();
        let got = if committed { self.store.inner.get(&key) } else { self.store.get(&key) };
        got.unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
}

fn parse(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap(),
        other => other.clone(),
    }
}

fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

const KNOWN: [&str; 3] = ["PEER1", "PEER2", "KID1"];
const ROOMS: [&str; 5] = ["ME1:PEER1", "ME1:PEER2", "ME1:KID1", "group-x", "solo"];

#[test]
fn the_history_restore_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/people-history-restore.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 140);
    let store = Arc::new(WebStore::default());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut pot_before = json!({});
    for (i, step) in steps.iter().enumerate() {
        let at = format!("history restore step {i} {} {}", step["op"], step["label"]);
        let before = if i == 0 { step["now"].as_f64().unwrap() } else { steps[i - 1]["now"].as_f64().unwrap() };
        now.store(before as i64, Ordering::SeqCst);
        let t = before;
        let mut events = 0u64;
        let tally = |out: &Value, events: &mut u64| *events += out["announce"].as_u64().unwrap();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                let key = LocalKey::known(step["key"].as_str().unwrap()).unwrap();
                match step["value"].as_str() {
                    Some(text) => r.store.inner.put(&key, text.as_bytes()).unwrap(),
                    None => r.store.inner.remove(&key).unwrap(),
                }
                Value::Null
            }
            "full" => {
                r.store.full.store(step["on"].as_bool().unwrap(), Ordering::SeqCst);
                Value::Null
            }
            "clock" => Value::Null,
            // The pot is the web's (`chat-signals.ts`): its answer is not the core's.
            "potGrant" => {
                if step["ret"] == json!(true) {
                    r.store.landed();
                }
                step["ret"].clone()
            }
            "canAsk" => r.ask(json!({ "q": "canAsk", "room": step["room"] })).unwrap(),
            "packets" => parse(&r.ask(json!({ "q": "packets", "room": step["room"] })).unwrap()),
            "mayLack" => r.ask(json!({ "q": "mayLack", "added": step["added"], "created": step["created"] })).unwrap(),
            "noteAsk" => {
                let transport = step["transport"].as_str().unwrap();
                let stored: Value = serde_json::from_str(step["read"][format!("aregoland_history_restore_ask_{transport}")].as_str().unwrap()).unwrap();
                let out = r.act(json!({ "op": "noteAsk", "transport": transport, "room": step["room"], "request": stored["requestId"], "now": t })).unwrap();
                tally(&out, &mut events);
                parse(&out["ret"])
            }
            "loadAsk" => {
                let out = r.act(json!({ "op": "loadAsk", "transport": step["transport"], "now": t })).unwrap();
                parse(&out["ret"])
            }
            "askOpen" => {
                let out = r.act(json!({ "op": "askOpen", "room": step["room"], "request": step.get("request").cloned().unwrap_or(Value::Null), "now": t })).unwrap();
                out["ret"].clone()
            }
            "askOpenOwn" => {
                let a = r.act(json!({ "op": "loadAsk", "transport": step["room"], "now": t })).unwrap();
                match parse(&a["ret"]) {
                    Value::Null => json!("none"),
                    ask => r.act(json!({ "op": "askOpen", "room": step["room"], "request": ask["requestId"], "now": t })).unwrap()["ret"].clone(),
                }
            }
            "clearAsk" => {
                r.act(json!({ "op": "clearAsk", "transport": step["transport"] })).unwrap();
                Value::Null
            }
            "prune" => {
                r.act(json!({ "op": "prune", "now": t })).unwrap();
                Value::Null
            }
            "noteIncoming" => {
                let input = &step["input"];
                let known = input["fromDeviceId"].as_str().is_some_and(|f| KNOWN.contains(&f));
                let out = r.act(json!({ "op": "noteIncoming", "input": input.to_string(), "known": known, "now": t })).unwrap();
                tally(&out, &mut events);
                out["ret"].clone()
            }
            "getIncoming" => {
                let out = r.act(json!({ "op": "getIncoming", "room": step["room"] })).unwrap();
                tally(&out, &mut events);
                parse(&out["ret"])
            }
            "removeIncoming" => {
                let out = r.act(json!({ "op": "removeIncoming", "room": step["room"] })).unwrap();
                tally(&out, &mut events);
                Value::Null
            }
            "decline" => {
                let out = r.act(json!({ "op": "decline", "room": step["room"], "now": t })).unwrap();
                tally(&out, &mut events);
                Value::Null
            }
            "accept" => {
                let out = r.act(json!({ "op": "accept", "room": step["room"], "now": t })).unwrap();
                tally(&out, &mut events);
                parse(&out["ret"])
            }
            "loadGrant" => {
                let room = step["room"].as_str().unwrap();
                let g = &pot_before[room]["grant"];
                let grant = g.as_array().and_then(|a| a.first()).map(|x| json!({ "requestId": x[0], "grantedAt": x[1] }).to_string());
                let live = r.ask(json!({ "q": "grantLive", "grant": grant, "now": t })).unwrap();
                assert_eq!(live == json!("live"), !step["ret"].is_null(), "{at}: grant verdict {live}");
                step["ret"].clone()
            }
            "clearGrant" => {
                r.act(json!({ "op": "dropLegacyGrant", "room": step["room"] })).unwrap();
                Value::Null
            }
            "migrate" => {
                let rows = r.ask(json!({ "q": "legacyGrants" })).unwrap();
                let mut moved = 0;
                for row in rows.as_array().unwrap() {
                    let room = row["room"].as_str().unwrap();
                    // The web's half: is the room a target, did the pot take it — read from what it left.
                    if step["stores"].get(format!("aregoland_history_restore_grant_{room}")).is_none_or(Value::is_null) {
                        r.act(json!({ "op": "dropLegacyGrant", "room": room })).unwrap();
                        moved += 1;
                    }
                }
                for (k, after) in step["stores"].as_object().unwrap() {
                    let Some(room) = k.strip_prefix("aregoland_history_restore_ask_") else { continue };
                    let a = r.act(json!({ "op": "loadAsk", "transport": room, "now": t })).unwrap();
                    let ask = parse(&a["ret"]);
                    if ask["pending"] == json!(true) && after.as_str().is_some_and(|s| s.contains("\"pending\":false")) {
                        r.act(json!({ "op": "askSent", "transport": room })).unwrap();
                        moved += 1;
                    }
                }
                json!(moved)
            }
            op @ ("stage" | "stageCount") => {
                let out = r.act(json!({ "op": "stage", "input": step["input"].to_string(), "now": t })).unwrap();
                tally(&out, &mut events);
                let s = &out["ret"];
                if let Some(block) = s["restored"].as_str() {
                    let room = step["input"]["canonicalRoomId"].as_str().unwrap();
                    // `[...restored, ...local]` as text, so every member keeps its order.
                    let local = r.m.query(Card::People, json!({ "history": { "q": "load", "room": room } })).unwrap();
                    let local = local.as_str().unwrap();
                    let inner = |t: &str| t[1..t.len() - 1].to_string();
                    let all = if inner(local).is_empty() { block.to_string() } else { format!("[{},{}]", inner(block), inner(local)) };
                    r.m.act(Card::People, json!({ "history": { "op": "save", "room": room, "messages": all, "mirror": false } })).unwrap();
                    events += 1;
                }
                if op == "stage" { json!({ "added": s["added"], "complete": s["complete"] }) } else { s["added"].clone() }
            }
            "clearRoom" => {
                let out = r.act(json!({ "op": "clearRoom", "room": step["room"], "now": t })).unwrap();
                tally(&out, &mut events);
                // The web's half: the pot's yes of this chat; the old grant key goes with it.
                let room = step["room"].as_str().unwrap();
                if pot_before.get(room).is_some_and(|p| p["grant"].as_array().is_some_and(|g| !g.is_empty())) {
                    r.act(json!({ "op": "dropLegacyGrant", "room": room })).unwrap();
                }
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        if step["error"].is_null() {
            assert!(same(&ret, &step["ret"]), "{at}: answer\n core {ret}\n web  {}", step["ret"]);
        }
        for (k, want) in step["stores"].as_object().unwrap() {
            assert_eq!(&r.text(k, true), want, "{at}: stored {k}");
            assert_eq!(&r.text(k, false), &step["read"][k], "{at}: read {k}");
        }
        for room in ROOMS {
            assert_eq!(r.text(&format!("aregoland_msg_{room}"), true), step["histories"][room], "{at}: history {room}");
        }
        assert_eq!(json!(events), json!(step["events"].as_array().unwrap().len()), "{at}: events {}", step["events"]);
        pot_before = step["pot"].clone();
    }
}
