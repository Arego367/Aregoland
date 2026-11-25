//! The device's MLS key packages against the web app's vectors
//! (mls-key-packages.json, 4930d; writer
//! `scripts/native-shared/vectors/mls-key-packages.ts`, written from
//! `mls/key-package.ts` before it ran on the core). Each case starts from the
//! storage it names; the replay asks card App's part `kp` what the adapter
//! asks (the same questions, the same stored texts in, the same texts out)
//! and must leave the same storage and give the same answer. Cases that made
//! new packages (`made`) carry the MLS module's output — the web's own proof.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const BAG: &str = "aregoland_mls_private_packages";
const POOL: &str = "aregoland_mls_handshake_pool";
const LEGACY: &str = "aregoland_mls_handshake_keypackage";
const LEARNED: &str = "aregoland_mls_learned_keypackages";
const IDPOOL: &str = "aregoland_identity_mls_pool_";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/mls-key-packages.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Store(Vec<(String, String)>);

impl Store {
    fn get(&self, k: &str) -> Value {
        self.0.iter().find(|(key, _)| key == k).map_or(Value::Null, |(_, v)| json!(v))
    }
    fn set(&mut self, k: &str, v: &str) {
        match self.0.iter_mut().find(|(key, _)| key == k) {
            Some(slot) => slot.1 = v.to_string(),
            None => self.0.push((k.to_string(), v.to_string())),
        }
    }
    fn remove(&mut self, k: &str) {
        self.0.retain(|(key, _)| key != k);
    }
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, CoreError> {
    m.query(Card::App, json!({ "kp": { "q": q, "a": a.to_string() } }))
}

fn arg(c: &Value, i: usize) -> Value {
    match &c["args"][i] {
        Value::String(t) => serde_json::from_str(t).unwrap(),
        _ => Value::Null,
    }
}

/// One case the way the adapter runs it; the answer as the writer recorded it.
fn run(m: &AppModel, c: &Value, st: &mut Store) -> Result<Value, CoreError> {
    let main_pool = |st: &Store| json!({ "raw": st.get(POOL), "legacy": st.get(LEGACY), "main": true, "bag": st.get(BAG) });
    Ok(match c["fn"].as_str().unwrap() {
        "peek" => ask(m, "peek", json!({ "bag": st.get(BAG), "public": arg(c, 0) }))?,
        "take" => {
            let got = ask(m, "take", json!({ "bag": st.get(BAG), "public": arg(c, 0) }))?;
            if let Some(t) = got["bag"].as_str() {
                st.set(BAG, t);
                let others: Vec<Value> = st.0.iter().filter(|(k, _)| k.starts_with(IDPOOL)).map(|(k, v)| json!({ "key": k, "text": v })).collect();
                let out = ask(m, "prune", json!({ "raw": st.get(POOL), "legacy": st.get(LEGACY), "public": arg(c, 0), "others": others }))?;
                if let Some(t) = out["main"].as_str() {
                    st.set(POOL, t);
                }
                for w in out["others"].as_array().unwrap() {
                    st.set(w["key"].as_str().unwrap(), w["text"].as_str().unwrap());
                }
            }
            got["half"].clone()
        }
        "store" => {
            let t = ask(m, "store", json!({ "bag": st.get(BAG), "packages": arg(c, 0) }))?;
            st.set(BAG, t.as_str().unwrap());
            Value::Null
        }
        "offer" => ask(m, "offer", main_pool(st))?["pool"].clone(),
        "replenish" => {
            let got = ask(m, "offer", main_pool(st))?;
            assert!(got["missing"].as_f64().unwrap() <= 0.0, "a replayed replenish makes nothing");
            st.set(POOL, &got["pool"].to_string());
            st.remove(LEGACY);
            got["pool"].clone()
        }
        "learn" | "learnOne" => {
            let add = if c["fn"] == "learn" { arg(c, 1) } else { json!([arg(c, 1)]) };
            if c["fn"] == "learnOne" && !arg(c, 1).as_str().is_some_and(|s| !s.is_empty()) {
                return Ok(Value::Null);
            }
            let t = ask(m, "learn", json!({ "text": st.get(LEARNED), "peer": arg(c, 0), "add": add }))?;
            if let Some(t) = t.as_str() {
                st.set(LEARNED, t);
            }
            Value::Null
        }
        "takeLearned" => {
            let got = ask(m, "takeLearned", json!({ "text": st.get(LEARNED), "device": arg(c, 0) }))?;
            if let Some(t) = got["text"].as_str() {
                st.set(LEARNED, t);
            }
            got["kp"].clone()
        }
        other => panic!("unknown fn {other}"),
    })
}

#[test]
fn every_case_as_the_web_left_it() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 80, "mls-key-packages.json: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut wrong = Vec::new();
    let mut replayed = 0;
    for c in cases {
        if c.get("made").is_some() {
            continue;
        }
        replayed += 1;
        let name = c["name"].as_str().unwrap();
        let mut st = Store(c["before"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string())).collect());
        let void = matches!(c["fn"].as_str(), Some("store" | "learn" | "learnOne"));
        let ret = match run(&m, c, &mut st) {
            Ok(_) if void => Value::Null,
            Ok(v) => Value::String(v.to_string()),
            Err(CoreError::Format(e)) if e.starts_with("TypeError") => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        let after: Vec<Value> = st.0.iter().map(|(k, v)| json!([k, v])).collect();
        if ret != c["ret"] || Value::Array(after.clone()) != c["after"] {
            wrong.push(format!("{name}: got {ret} {after:?}\n   want {} {}", c["ret"], c["after"]));
        }
    }
    assert!(replayed >= 80, "only {replayed} replayed");
    assert!(wrong.is_empty(), "{} cases differ:\n{}", wrong.len(), wrong.join("\n"));
}
