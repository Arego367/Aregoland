//! The sender-key stores against the web app's vectors (sender-key-store.json,
//! 4930g; writer `scripts/native-shared/vectors/sender-key-store.ts`, written
//! from `sender-keys.ts` before it ran on the core). Each case puts the
//! houses where card 6 reads them (`aregoland_spaces`, for the bar's
//! `judgeChannelSender`), starts from the storage it names, asks card App's
//! part `skstore` what the adapter asks with the same stored texts, and must
//! leave the same storage and give the same answer.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const OWN: &str = "aregoland_sender_keys";
const RECV: &str = "aregoland_received_sender_keys";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sender-key-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct St(Vec<(String, String)>);

impl St {
    fn get(&self, k: &str) -> Value {
        self.0.iter().find(|(key, _)| key == k).map_or(Value::Null, |(_, v)| json!(v))
    }
    fn set(&mut self, k: &str, v: &str) {
        match self.0.iter_mut().find(|(key, _)| key == k) {
            Some(slot) => slot.1 = v.to_string(),
            None => self.0.push((k.to_string(), v.to_string())),
        }
    }
}

/// The case's i-th argument as the JSON text the writer recorded (member order kept).
fn arg(c: &Value, i: usize) -> String {
    c["args"][i].as_str().unwrap_or("null").to_string()
}

/// The arguments as one JSON text, each value's own text kept as it is.
fn obj(parts: &[(&str, String)]) -> String {
    let inner: Vec<String> = parts.iter().map(|(k, v)| format!("{}:{}", json!(k), v)).collect();
    format!("{{{}}}", inner.join(","))
}

fn ask(m: &AppModel, q: &str, a: String) -> Result<Value, CoreError> {
    m.query(Card::App, json!({ "skstore": { "q": q, "a": a } }))
}

/// One case the way the adapter runs it; `None` = the function gives `undefined`.
fn run(m: &AppModel, c: &Value, st: &mut St) -> Result<Option<Value>, CoreError> {
    let put = |st: &mut St, k: &str, v: &Value| {
        if let Some(t) = v.as_str() {
            st.set(k, t);
        }
    };
    // An entry answers as its own text; `null` stays null.
    let parsed = |v: Value| if v.is_null() { json!("null") } else { v };
    Ok(match c["fn"].as_str().unwrap() {
        "ownGet" => Some(parsed(ask(m, "ownGet", obj(&[("text", st.get(OWN).to_string()), ("channel", arg(c, 0))]))?)),
        "ownSave" => {
            let t = ask(m, "ownSave", obj(&[("text", st.get(OWN).to_string()), ("entry", arg(c, 0))]))?;
            put(st, OWN, &t);
            None
        }
        "ownShared" => {
            let t = ask(m, "ownShared", obj(&[("text", st.get(OWN).to_string()), ("channel", arg(c, 0)), ("key", arg(c, 1)), ("devices", arg(c, 2))]))?;
            put(st, OWN, &t);
            None
        }
        "ownDelete" => {
            let t = ask(m, "ownDelete", obj(&[("text", st.get(OWN).to_string()), ("channel", arg(c, 0))]))?;
            put(st, OWN, &t);
            None
        }
        "recvGet" => {
            let got = ask(m, "recvGet", obj(&[("text", st.get(RECV).to_string()), ("sender", arg(c, 0)), ("channel", arg(c, 1))]))?;
            put(st, RECV, &got["text"]);
            Some(parsed(got["entry"].clone()))
        }
        "recvSave" => {
            let t = ask(m, "recvSave", obj(&[("text", st.get(RECV).to_string()), ("entry", arg(c, 0))]))?;
            put(st, RECV, &t);
            None
        }
        "recvDeleteChannel" => {
            let t = ask(m, "recvDeleteChannel", obj(&[("text", st.get(RECV).to_string()), ("channel", arg(c, 0))]))?;
            put(st, RECV, &t);
            None
        }
        "recvPrune" => {
            let got = ask(m, "recvPrune", obj(&[("text", st.get(RECV).to_string())]))?;
            put(st, RECV, &got["text"]);
            Some(got["dropped"].clone())
        }
        "recvDropOf" => {
            let t = ask(m, "recvDropOf", obj(&[("text", st.get(RECV).to_string()), ("sender", arg(c, 0))]))?;
            put(st, RECV, &t);
            None
        }
        "ready" => Some(ask(m, "ready", obj(&[("own", st.get(OWN).to_string()), ("text", st.get(RECV).to_string()), ("channel", arg(c, 0)), ("me", arg(c, 1)), ("members", arg(c, 2))]))?),
        other => panic!("unknown fn {other}"),
    })
}

#[test]
fn every_case_as_the_web_left_it() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 40);
    let mut wrong = Vec::new();
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let store = Arc::new(MemoryStore::default());
        store.put(&LocalKey::known("aregoland_spaces").unwrap(), c["houses"].as_str().unwrap().as_bytes()).unwrap();
        let m = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        let mut st = St(c["before"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string())).collect());
        let ret = match run(&m, c, &mut st) {
            Ok(None) => Value::Null,
            Ok(Some(Value::String(t))) => Value::String(t),
            Ok(Some(v)) => Value::String(v.to_string()),
            Err(CoreError::Format(e)) if e.starts_with("TypeError") => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        let after: Vec<Value> = [OWN, RECV].iter().filter_map(|k| st.0.iter().find(|(key, _)| key == k).map(|(k, v)| json!([k, v]))).collect();
        if ret != c["ret"] || Value::Array(after.clone()) != c["after"] {
            wrong.push(format!("{name}: got {ret} {after:?}\n   want {} {}", c["ret"], c["after"]));
        }
    }
    assert!(wrong.is_empty(), "{} cases differ:\n{}", wrong.len(), wrong.join("\n"));
}
