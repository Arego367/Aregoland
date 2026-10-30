//! Card 6's small rights against the web app's vectors (house-rights.json,
//! 4010a; writer `scripts/native-shared/vectors/house-rights.ts`, written
//! before the web ran them on the core):
//!
//! * `server` — the house ban calls replay through the JSON face the way the
//!   adapter calls them: the core asks for signatures and requests and is
//!   answered from the case; it gives the same answer byte for byte and sends
//!   the same requests (the body and JSON headers as JSON values).
//! * `admission` — each run of admission ticket calls replays with the web's
//!   memory kept here the way the adapter keeps it (`held`, `memory`).
//! * `rules` — every rule gives the same answer (or throws the same), asking
//!   exactly what the web code read of other files.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::crypto::P256Public;
use aregoland_core::formats::account::verify_data;
use aregoland_core::js::parse_iso;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-rights.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model(at: f64) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
    AppModel::new(cx)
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
    let headers: Vec<Value> = req["headers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| {
            let v = h[1].as_str().unwrap();
            json!([h[0], if h[0] == "x-aregoland-pubkey" { sorted(v).to_string() } else { v.to_string() }])
        })
        .collect();
    let body = req["body"].as_str().unwrap();
    json!({ "method": req["method"], "path": req["path"], "headers": headers, "body": if body.is_empty() { String::new() } else { sorted(body).to_string() } })
}

/// `Date.parse` the way V8 reads the few non-ISO stamps of the cases.
fn date_parse(s: &str) -> Value {
    if let Some(ms) = parse_iso(s) {
        return json!(ms as f64);
    }
    let b = s.as_bytes();
    if b.len() == 10 && b[4] == b'-' && b[7] == b'-' {
        if let Some(ms) = parse_iso(&format!("{s}T00:00:00.000Z")) {
            return json!(ms as f64);
        }
    }
    if s == "Tue, 01 Dec 2026 00:00:00 GMT" {
        return json!(parse_iso("2026-12-01T00:00:00.000Z").unwrap() as f64);
    }
    Value::Null
}

/// A web step answered from one recorded call.
struct Server<'a> {
    name: String,
    requests: &'a [Value],
    answers: &'a [Value],
    signed: &'a [Value],
    key: P256Public,
    sent: usize,
}

impl Server<'_> {
    fn answer(&mut self, need: &Value) -> Value {
        let f = need["fn"].as_str().unwrap();
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).expect("a need argument is JSON text"))).collect();
        match f {
            "sign" => {
                let canonical = args[0].as_ref().and_then(Value::as_str).unwrap();
                match self.signed.iter().find(|s| s[0] == canonical && verify_data(&self.key, s[1].as_str().unwrap(), canonical)) {
                    Some(s) => s[1].clone(),
                    None => panic!("{}: the web never signed {canonical:?}", self.name),
                }
            }
            "fetch" => {
                let i = self.sent;
                self.sent += 1;
                assert!(i < self.requests.len(), "{}: request {} the web never sent", self.name, i + 1);
                assert_eq!(request_of(args[0].as_ref().and_then(Value::as_str).unwrap()), recorded(&self.requests[i]), "{}: request {}", self.name, i + 1);
                self.answers[i].clone()
            }
            "dateParse" => date_parse(args[0].as_ref().unwrap().as_str().unwrap()),
            f => panic!("{}: unknown need {f}", self.name),
        }
    }
}

fn server_run(m: &mut AppModel, case: &mut Server, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..16 {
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
    panic!("{op}: still asking after 16 rounds")
}

fn text_or_throw(r: Result<Value, CoreError>, name: &str) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("{name}: answer {other}"),
        Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
        Err(e) => panic!("{name}: {e:?}"),
    }
}

#[test]
fn house_rights_server_vectors() {
    let doc = vectors();
    let key = public(&doc["me"]["publicJwk"]);
    let cases = doc["server"].as_array().unwrap();
    assert!(cases.len() >= 50, "house-rights.json: {} server cases", cases.len());
    for c in cases {
        let at = c["at"].as_f64().unwrap();
        let mut m = model(at);
        let op = c["op"].as_str().unwrap();
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        args.insert("at".into(), json!(at.to_string()));
        args.insert("token".into(), json!(Value::String(c["token"].as_str().unwrap().into()).to_string()));
        args.insert("key".into(), json!(doc["me"]["publicJwk"].to_string()));
        if !args.contains_key("callerId") {
            args.insert("callerId".into(), json!(Value::String(doc["me"]["id"].as_str().unwrap().into()).to_string()));
        }
        let mut s = Server { name: c["name"].as_str().unwrap().into(), requests: c["requests"].as_array().unwrap(), answers: c["answers"].as_array().unwrap(), signed: c["signed"].as_array().unwrap(), key: key.clone(), sent: 0 };
        let got = text_or_throw(server_run(&mut m, &mut s, op, &args), &s.name);
        // The adapter turns a `null` canonical into the URIError it threw.
        assert_eq!(got, c["ret"], "{}: answer", c["name"]);
        assert_eq!(s.sent, s.requests.len(), "{}: requests sent", c["name"]);
    }
}

#[test]
fn house_rights_admission_vectors() {
    let doc = vectors();
    let key = public(&doc["me"]["publicJwk"]);
    let runs = doc["admission"].as_array().unwrap();
    assert!(runs.len() >= 15);
    for run in runs {
        let name = run["name"].as_str().unwrap();
        // The web's memory: house id (JSON text) → the held ticket (JSON text).
        let mut memory: HashMap<String, String> = HashMap::new();
        for (i, call) in run["calls"].as_array().unwrap().iter().enumerate() {
            let label = format!("{name} #{}", i + 1);
            let at = call["at"].as_f64().unwrap();
            let mut m = model(at);
            let space = call["spaceId"].clone();
            let mut base = Map::new();
            if let Some(s) = space.as_str() {
                base.insert("spaceId".into(), json!(s));
            }
            base.insert("at".into(), json!(at.to_string()));
            let mut held_args = base.clone();
            if let Some(h) = space.as_str().and_then(|s| memory.get(s)) {
                held_args.insert("held".into(), json!(h));
            }
            let mut s = Server { name: label.clone(), requests: call["requests"].as_array().unwrap(), answers: call["answers"].as_array().unwrap(), signed: &[], key: key.clone(), sent: 0 };
            let held = server_run(&mut m, &mut s, "spaceAdmissionHeld", &held_args).unwrap();
            let got = match held.as_str().unwrap() {
                "\"none\"" => Value::String("null".into()),
                "\"held\"" => Value::String(memory[space.as_str().unwrap()].clone()),
                "\"ask\"" => {
                    let mut args = base.clone();
                    if let Some(t) = call["token"].as_str() {
                        args.insert("token".into(), json!(Value::String(t.into()).to_string()));
                    }
                    let raw = server_run(&mut m, &mut s, "spaceAdmissionTicket", &args).unwrap();
                    let raw = raw.as_str().unwrap().to_string();
                    let out: Value = serde_json::from_str(&raw).unwrap();
                    let ticket = out["ticket"].to_string();
                    let id = space.as_str().unwrap().to_string();
                    match out["memory"].as_str().unwrap() {
                        "set" => {
                            // The ticket's own JSON text, members in their order.
                            let t = raw.strip_prefix("{\"ticket\":").and_then(|r| r.strip_suffix(",\"memory\":\"set\"}")).unwrap().to_string();
                            memory.insert(id, t.clone());
                            Value::String(t)
                        }
                        "drop" => {
                            memory.remove(&id);
                            Value::String("null".into())
                        }
                        _ => Value::String(if out["ticket"].is_null() { "null".into() } else { ticket }),
                    }
                }
                other => panic!("{label}: held {other}"),
            };
            assert_eq!(got, call["ret"], "{label}: answer");
            assert_eq!(s.sent, s.requests.len(), "{label}: requests sent");
        }
    }
}

#[test]
fn house_rights_rule_vectors() {
    let doc = vectors();
    let cases = doc["rules"].as_array().unwrap();
    assert!(cases.len() >= 150, "house-rights.json: {} rule cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let f = c["fn"].as_str().unwrap();
        let args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        // The answers of other files, in the order the web asked them.
        let asked = c["asked"].as_array().unwrap();
        let facts = asked.iter().find(|a| a[0] == "facts").map(|a| a[2].clone());
        let m = model(0.0);
        let mut answers = Map::new();
        let mut matches_asked: Vec<Value> = Vec::new();
        let out = loop {
            let mut q = args.clone();
            q.insert("q".into(), json!(f));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = m.query(Card::House, json!({ "rights": q }));
            match &done {
                Ok(v) if v.get("need").is_some() => {
                    for n in v["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        assert!(!answers.contains_key(&k), "{name}: asked twice: {k}");
                        let a: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)).collect();
                        let ans = match n["fn"].as_str().unwrap() {
                            "adminAllows" => {
                                let rec = asked.iter().find(|x| x[0] == "adminAllows").unwrap_or_else(|| panic!("{name}: the web never asked the matrix"));
                                assert_eq!(rec[1], a[0], "{name}: flag");
                                rec[2].clone()
                            }
                            "matches" => {
                                let rec = asked.iter().find(|x| x[0] == "matches" && x[1] == a[0] && x[2] == a[1]).unwrap_or_else(|| panic!("{name}: the web never asked matches{a:?}"));
                                matches_asked.push(json!([a[0], a[1]]));
                                rec[3].clone()
                            }
                            "me" => facts.as_ref().unwrap()["me"].clone(),
                            "aliases" => facts.as_ref().unwrap()["aliases"].clone(),
                            "verwalter" => facts.as_ref().unwrap()["guardians"].clone(),
                            "linked" => facts.as_ref().unwrap()["linked"].clone(),
                            "round" => facts.as_ref().unwrap()["round"].clone(),
                            other => panic!("{name}: unknown need {other}"),
                        };
                        answers.insert(k, ans);
                    }
                }
                _ => break done,
            }
        };
        let got = text_or_throw(out, name);
        assert_eq!(got, c["ret"], "{name}: answer");
        // A caller's own `matches` is asked exactly as often, in the same order.
        let web_matches: Vec<Value> = asked.iter().filter(|x| x[0] == "matches").map(|x| json!([x[1], x[2]])).collect();
        assert_eq!(matches_asked, web_matches, "{name}: matches asked");
    }
}
