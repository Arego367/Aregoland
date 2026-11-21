//! Card App's part `gossip`, a house's version order (4929b), against the web
//! app's own run (`vectors/gossip-version.json`, writer
//! `scripts/native-shared/vectors/gossip-version.ts`): every step replayed
//! through the JSON face as `gossip.ts` now drives it — the conflict rule,
//! an incoming meta, what an accepted sync stores, and the store of versions
//! with its repair on load and the shelf of a refused write — must give the
//! web's answer (or its RangeError) and leave the stored text as the web did,
//! both as the store holds it and as the shelf door reads it.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/gossip-version.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `localStorage` by name, with the web door's shelf: a refused write stays
/// readable, and the next write that lands takes it along.
#[derive(Default)]
struct Shelved {
    rows: Mutex<BTreeMap<String, String>>,
    shelf: Mutex<BTreeMap<String, String>>,
    refused: Mutex<BTreeSet<String>>,
}

impl Store for Shelved {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone().into_bytes()));
        }
        Ok(self.rows.lock().unwrap().get(key.name()).cloned().map(String::into_bytes))
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.rows.lock().unwrap().get(key.name()).cloned().map(String::into_bytes))
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let v = String::from_utf8(value.to_vec()).unwrap();
        if self.refused.lock().unwrap().contains(key.name()) {
            self.shelf.lock().unwrap().insert(key.name().into(), v);
            return Ok(());
        }
        self.rows.lock().unwrap().insert(key.name().into(), v);
        self.shelf.lock().unwrap().remove(key.name());
        let refused = self.refused.lock().unwrap().clone();
        let mut shelf = self.shelf.lock().unwrap();
        let landed: Vec<(String, String)> = shelf.iter().filter(|(k, _)| !refused.contains(*k)).map(|(k, v)| (k.clone(), v.clone())).collect();
        for (k, v) in landed {
            shelf.remove(&k);
            self.rows.lock().unwrap().insert(k, v);
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.rows.lock().unwrap().remove(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

const KEY: &str = "aregoland_space_versions";

/// The adapter's argument text: the named members of the step, as they were.
fn pick(step: &Jv, names: &[(&str, &str)]) -> String {
    let mut o = JsObject::new();
    for (to, from) in names {
        if let Some(v) = step.get(from) {
            o.set(to, v.clone());
        }
    }
    Jv::Obj(o).text()
}

fn text(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

#[test]
fn every_step_as_the_web_answered_it() {
    let v = vectors();
    let store = Arc::new(Shelved::default());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) });
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "the run holds every case");
    for (i, step) in steps.iter().enumerate() {
        let args = step["args"].as_str().unwrap();
        let a = Jv::parse(args).unwrap();
        // Plain members (an argument may hold half a surrogate pair, which serde refuses).
        let plain = a.to_value();
        now.store(plain["now"].as_i64().unwrap(), Ordering::SeqCst);
        let op = plain["op"].as_str().unwrap();
        let at = format!("step {i} ({op})");
        let ask = |m: &mut AppModel, q: &str, a: String| m.query(Card::App, json!({ "gossip": { "q": q, "a": a } }));
        let act = |m: &mut AppModel, op: &str, a: String| m.act(Card::App, json!({ "gossip": { "op": op, "a": a } }));
        // What the adapter hands back, as `JSON.stringify` writes it (None: undefined).
        let got: Result<Option<String>, String> = match op {
            "resolve" => ask(&mut m, "resolve", pick(&a, &[("l", "l"), ("i", "i")])).map(|r| Some(r.to_string())).map_err(|e| e.to_string()),
            "sanitize" => ask(&mut m, "sanitize", pick(&a, &[("raw", "raw")])).map(|r| Some(text(&r).unwrap_or_else(|| "null".into()))).map_err(|e| e.to_string()),
            "bounded" => {
                let at_text = plain["atText"].as_str().unwrap();
                let mut o = JsObject::new();
                for k in ["l", "i", "s"] {
                    o.set(k, a.get(k).unwrap().clone());
                }
                if at_text != "undefined" {
                    let n: f64 = at_text.parse().unwrap_or(f64::NAN);
                    o.set("now", if n.is_finite() { Jv::Num(n) } else { Jv::s(at_text) });
                }
                ask(&mut m, "bounded", Jv::Obj(o).text()).map(|r| text(&r)).map_err(|e| e.to_string())
            }
            "get" => act(&mut m, "versionGet", pick(&a, &[("s", "s")])).map(|r| text(&r)).map_err(|e| e.to_string()),
            "inc" => act(&mut m, "versionIncrement", pick(&a, &[("s", "s"), ("by", "by"), ("role", "role")])).map(|r| text(&r)).map_err(|e| e.to_string()),
            "set" => act(&mut m, "versionSet", pick(&a, &[("s", "s"), ("m", "m")])).map(|r| {
                assert!(r.is_null(), "{at}: set answers nothing");
                None
            }).map_err(|e| e.to_string()),
            "accept" => act(&mut m, "versionAccept", pick(&a, &[("s", "s"), ("i", "i")])).map(|r| Some(r.to_string())).map_err(|e| e.to_string()),
            "raw" => {
                store.rows.lock().unwrap().insert(KEY.into(), plain["text"].as_str().unwrap().into());
                Ok(None)
            }
            "drop" => {
                store.rows.lock().unwrap().remove(KEY);
                Ok(None)
            }
            "refuse" => {
                let mut r = store.refused.lock().unwrap();
                r.clear();
                r.extend(plain["keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()));
                Ok(None)
            }
            other => panic!("unknown op {other}"),
        };
        match step["threw"].as_str() {
            Some(t) => {
                let e = got.expect_err(&format!("{at}: the web threw {t}"));
                assert!(e.contains(t), "{at}: {e} is not {t}");
            }
            None => assert_eq!(got.unwrap(), step.get("out").and_then(|o| o.as_str()).map(String::from), "{at}: answer"),
        }
        let stored = store.rows.lock().unwrap().get(KEY).cloned();
        assert_eq!(stored.as_deref(), step["stored"].as_str(), "{at}: stored");
        let read = store.get(&aregoland_core::doors::keys::AREGOLAND_SPACE_VERSIONS).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(read.as_deref(), step["read"].as_str(), "{at}: read through the shelf");
    }
}
