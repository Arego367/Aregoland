//! Card 6's invite calls against the web app's vectors (house-invites.json,
//! 4009r; writer `scripts/native-shared/vectors/house-invites.ts`, written
//! before the web ran them on the core): every case replays through the JSON
//! face the way the adapter calls it — the core asks for signatures, requests
//! and whether a key is its founder id's, and is answered from the case — and
//! gives the same answer byte for byte and sends the same requests (the body
//! and JSON headers as JSON values).

use std::sync::Arc;

use aregoland_core::crypto::P256Public;
use aregoland_core::formats::account::verify_data;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};


fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-invites.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn public(jwk: &Value) -> P256Public {
    P256Public::from_jwk(jwk["x"].as_str().unwrap(), jwk["y"].as_str().unwrap()).unwrap()
}

/// JSON text as a value with sorted members (serde's map sorts them).
fn sorted(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.into()))
}

/// The request the core asked to send, in the form the writer recorded.
fn request_of(text: &str) -> Value {
    let r: Value = serde_json::from_str(text).unwrap();
    let headers: Vec<Value> = r["headers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| {
            let (k, v) = (h[0].as_str().unwrap(), h[1].as_str().unwrap());
            json!([k, if k == "x-aregoland-pubkey" { sorted(v).to_string() } else { v.to_string() }])
        })
        .collect();
    let body = r["body"].as_str().map(|b| sorted(b).to_string()).unwrap_or_default();
    json!({ "method": r["method"], "path": r["path"], "headers": headers, "body": body })
}

fn recorded(req: &Value) -> Value {
    let headers: Vec<Value> = req["headers"].as_array().unwrap().iter().map(|h| json!([h[0], sorted(h[1].as_str().unwrap()).as_str().map(String::from).unwrap_or_else(|| sorted(h[1].as_str().unwrap()).to_string())])).collect();
    let body = req["body"].as_str().unwrap();
    json!({ "method": req["method"], "path": req["path"], "headers": headers, "body": if body.is_empty() { String::new() } else { sorted(body).to_string() } })
}


struct Case<'a> {
    c: &'a Value,
    doc: &'a Value,
    sent: usize,
}

impl Case<'_> {
    /// The device the call ran on.
    fn holder(&self) -> &Value {
        if self.c["as"] == self.doc["founder"]["id"] { &self.doc["founder"] } else { &self.doc["me"] }
    }

    fn answer(&mut self, need: &Value) -> Value {
        let f = need["fn"].as_str().unwrap();
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).expect("a need argument is JSON text"))).collect();
        let arg = |i: usize| args.get(i).cloned().flatten().unwrap_or(Value::Null);
        match f {
            "sign" => {
                let canonical = arg(0).as_str().unwrap().to_string();
                let key = public(&self.holder()["publicJwk"]);
                let found = self.c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical.as_str() && verify_data(&key, s[1].as_str().unwrap(), &canonical));
                match found {
                    Some(s) => s[1].clone(),
                    None => panic!("{}: the web never signed {canonical:?}", self.c["name"]),
                }
            }
            "fetch" => {
                let i = self.sent;
                self.sent += 1;
                let reqs = self.c["requests"].as_array().unwrap();
                assert!(i < reqs.len(), "{}: request {} the web never sent", self.c["name"], i + 1);
                assert_eq!(request_of(arg(0).as_str().unwrap()), recorded(&reqs[i]), "{}: request {}", self.c["name"], i + 1);
                self.c["answers"][i].clone()
            }
            "learnKey" => {
                let (id, jwk) = (arg(0), arg(1).to_string());
                let hit = self.c["selfCerts"].as_array().unwrap().iter().find(|s| s[0] == id && sorted(s[1].as_str().unwrap()).to_string() == jwk);
                hit.map(|s| s[2].clone()).unwrap_or_else(|| panic!("{}: learnKey({id}) not recorded", self.c["name"]))
            }
            f => panic!("{}: unknown need {f}", self.c["name"]),
        }
    }
}

fn run(m: &mut AppModel, case: &mut Case, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..32 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "server": q }))?;
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "asked twice: {k}");
                    let a = case.answer(n);
                    answers.insert(k, a);
                }
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 32 rounds")
}

#[test]
fn house_invites_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 40, "house-invites.json: {} cases", cases.len());
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        let at = c["at"].as_f64().unwrap();
        let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
        let mut m = AppModel::new(cx);
        let op = c["op"].as_str().unwrap();
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        args.insert("at".into(), json!(at.to_string()));
        // `fetchInviteByCode` names its own token; the others read none.
        if !args.contains_key("token") {
            if let Some(t) = c["token"].as_str() {
                args.insert("token".into(), json!(Value::String(t.into()).to_string()));
            }
        }
        let mut case = Case { c, doc: &doc, sent: 0 };
        args.insert("key".into(), json!(case.holder()["publicJwk"].to_string()));
        let got = match run(&mut m, &mut case, op, &args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{}: answer {other}", c["name"]),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{}: {e:?}", c["name"]),
        };
        assert_eq!(got, c["ret"], "{}: answer", c["name"]);
        assert_eq!(case.sent, c["requests"].as_array().unwrap().len(), "{}: requests sent", c["name"]);
    }
}
