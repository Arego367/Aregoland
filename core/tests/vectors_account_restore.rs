//! The account card's restore part (4457b) against the web app's vectors
//! (account-restore.json; writer `scripts/native-shared/vectors/account-restore.ts`,
//! written before the web ran it on the core): every step through card 2's
//! JSON face as `restore-choice.ts` calls it — the groups, every reader after
//! every stored shape, begun, chosen, completed, widened (the fetch stamp the
//! web drew taken from what it stored), the offers and their summary, the
//! drop check — with the same answers, the same bytes in the four stores, as
//! committed and as read through the shelf of refused writes, and a change
//! event exactly where the web sent one.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const KEYS: [&str; 4] = ["aregoland_restore_phase", "aregoland_restore_choice", "aregoland_restore_floor", "aregoland_restore_offers"];
const PROBE_POTS: [&str; 15] = ["account_device", "setting_theme", "contact", "chat_message", "cal_event", "task", "diary_entry", "password_entry", "pocket_money_entry", "cloudidx_a", "spaceidx_b", "world_seen", "moment", "zz_new_pot", ""];

/// The web's store door as the vectors ran it: a refused write lies on a
/// shelf `get` reads, and the next write that lands puts the shelf down too.
#[derive(Default)]
pub struct WebStore {
    pub inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    pub full: AtomicBool,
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
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "restore": q })).map_err(|e| e.to_string())
    }
    fn q(&self, q: Value) -> Value {
        self.ask(q).unwrap()
    }
    /// An answer that is JSON text (or null), read back.
    fn qt(&self, q: Value) -> Value {
        match self.q(q) {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        }
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "restore": a })).map_err(|e| e.to_string())
    }
    fn text(&self, k: &str, committed: bool) -> Value {
        let key = LocalKey::known(k).unwrap();
        let got = if committed { self.store.inner.get(&key) } else { self.store.get(&key) };
        got.unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
}

/// The table as the web module exports `RESTORE_GROUPS`.
fn table(r: &Rig) -> Value {
    let t = r.q(json!({ "q": "table" }));
    let groups: Vec<Value> = t["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| {
            let mut o = serde_json::Map::new();
            o.insert("id".into(), g["id"].clone());
            if g["always"] == json!(true) {
                o.insert("always".into(), json!(true));
            }
            o.insert("pots".into(), g["pots"].clone());
            if !g["prefixes"].as_array().unwrap().is_empty() {
                o.insert("prefixes".into(), g["prefixes"].clone());
            }
            Value::Object(o)
        })
        .collect();
    let ids = |always: bool| -> Value { json!(t["groups"].as_array().unwrap().iter().filter(|g| (g["always"] == json!(true)) == always).map(|g| g["id"].clone()).collect::<Vec<_>>()) };
    json!({ "groups": groups, "always": ids(true), "selectable": ids(false), "keys": ["aregoland_restore_phase", "aregoland_restore_choice", "aregoland_restore_floor"] })
}

fn look(r: &Rig) -> Value {
    let choice = r.qt(json!({ "q": "choice" }));
    let mut ends: Vec<Value> = Vec::new();
    for (answers, full) in [(None, true), (None, false), (Some(Value::Null), true), (Some(Value::Null), false), (Some(json!("nope")), true)] {
        let mut q = json!({ "q": "endsFetch", "full": full });
        if let Some(a) = answers {
            q["answers"] = a;
        }
        ends.push(r.q(q));
    }
    let last = choice.get("fetchAsk").cloned().unwrap_or(json!("none"));
    ends.push(r.q(json!({ "q": "endsFetch", "answers": last, "full": false })));
    json!({
        "phase": r.q(json!({ "q": "phase" })),
        "open": r.q(json!({ "q": "open" })),
        "fetchPending": r.q(json!({ "q": "fetchPending" })),
        "holds": PROBE_POTS.iter().map(|p| r.q(json!({ "q": "holds", "pot": p }))).collect::<Vec<_>>(),
        "choice": choice,
        "active": r.qt(json!({ "q": "active" })),
        "request": r.qt(json!({ "q": "request" })),
        "rows": r.qt(json!({ "q": "rows" })),
        "rowIds": r.q(json!({ "q": "rowIds" })),
        "period": r.q(json!({ "q": "period" })),
        "floor": r.q(json!({ "q": "floor" })),
        "offers": r.qt(json!({ "q": "offers" })),
        "ends": ends,
    })
}

/// Numbers compared as numbers (the file writes 7, serde may read 7.0).
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

pub fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-restore.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn time(v: &Value) -> Value {
    match v.as_str() {
        Some("undefined") | Some("null") | Some("NaN") => Value::Null,
        _ => v.clone(),
    }
}

#[test]
fn the_restore_question_step_by_step() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 300, "the vectors hold the whole walk");
    let store = Arc::new(WebStore::default());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let mut checked = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("restore step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_f64().unwrap();
        now.store(t as i64, Ordering::SeqCst);
        let mut events = 0;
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
            "reset" => {
                r.store.full.store(false, Ordering::SeqCst);
                for k in KEYS {
                    r.store.remove(&LocalKey::known(k).unwrap()).unwrap();
                }
                Value::Null
            }
            "table" => table(&r),
            "groupFor" => r.q(json!({ "q": "groupFor", "pots": step["pots"] })),
            "look" => look(&r),
            op @ ("begin" | "save" | "widen" | "complete" | "offer") => {
                let a = match op {
                    "begin" => json!({ "op": "begin" }),
                    "complete" => json!({ "op": "complete" }),
                    "offer" => json!({ "op": "noteOffer", "offer": step["offer"] }),
                    _ => {
                        let when = if step["at"].is_null() { json!(t) } else { step["at"].clone() };
                        let mut a = json!({ "op": op, "groups": step["groups"], "days": step["days"], "now": when });
                        if op == "widen" {
                            if r.q(json!({ "q": "inForce" })) != json!(true) {
                                a = Value::Null;
                            } else {
                                // The stamp the web drew, from what it stored (or shelved).
                                let stored: Value = serde_json::from_str(step["read"]["aregoland_restore_choice"].as_str().unwrap()).unwrap();
                                a["ask"] = stored["fetchAsk"].clone();
                            }
                        }
                        a
                    }
                };
                if a.is_null() {
                    json!(false)
                } else {
                    match r.act(a) {
                        Ok(out) => {
                            events = usize::from(out["announce"] == json!(true));
                            out["ret"].clone()
                        }
                        Err(e) => {
                            assert_eq!(step["error"], json!("threw"), "{at}: the core refused ({e}) where the web did not");
                            Value::Null
                        }
                    }
                }
            }
            "summarize" => {
                let unnamed = step["unnamed"].as_str().unwrap_or_default();
                match r.ask(json!({ "q": "summary", "offers": step["offers"], "unnamed": unnamed })) {
                    Ok(Value::String(text)) => serde_json::from_str(&text).unwrap(),
                    Ok(other) => panic!("{at}: summary answered {other}"),
                    Err(_) => {
                        assert_eq!(step["error"], json!("threw"), "{at}");
                        Value::Null
                    }
                }
            }
            "drops" => {
                let mut rows = Vec::new();
                for pot in step["pots"].as_array().unwrap() {
                    for t in step["times"].as_array().unwrap() {
                        for kind in step["kinds"].as_array().unwrap() {
                            let got = r.ask(json!({ "q": "drops", "filter": step["filter"], "pot": pot, "at": time(t), "kind": kind }));
                            rows.push(got.unwrap_or(json!("threw")));
                        }
                    }
                }
                json!(rows)
            }
            other => panic!("{at}: no op {other}"),
        };
        if step["error"].is_null() {
            assert!(same(&ret, &step["ret"]), "{at}: answer\n core {ret}\n web  {}", step["ret"]);
        }
        for k in KEYS {
            assert_eq!(r.text(k, true), step["stores"][k], "{at}: stored {k}");
            assert_eq!(r.text(k, false), step["read"][k], "{at}: read {k}");
        }
        assert_eq!(json!(events), step["events"], "{at}: events");
        checked += 1;
    }
    assert_eq!(checked, steps.len());
}
