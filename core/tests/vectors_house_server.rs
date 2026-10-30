//! Card 6's own server calls against the web app's vectors
//! (house-server.json, 4009a; writer
//! `scripts/native-shared/vectors/house-server.ts`, written before the web
//! ran them on the core): every case replays through the JSON face the way
//! the adapter calls it — the core asks for signatures, requests and the
//! death book, and is answered from the case — and gives the same answer
//! byte for byte, sends the same requests (the body and JSON headers as JSON
//! values), and leaves the core's records as the web left them.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::crypto::P256Public;
use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::formats::account::verify_data;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const RECORDS: [(&str, &LocalKey); 4] = [
    ("aregoland_space_heartbeats", &keys::AREGOLAND_SPACE_HEARTBEATS),
    ("aregoland_space_heartbeat_listing", &keys::AREGOLAND_SPACE_HEARTBEAT_LISTING),
    ("aregoland_space_gone_action_mirror", &keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR),
    ("aregoland_fsk_heartbeats", &keys::AREGOLAND_FSK_HEARTBEATS),
];
const WRITERS: [&str; 3] = ["maybeMirrorFounderGoneAction", "maybeHeartbeat", "maybeFskHeartbeat"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-server.json", env!("CARGO_MANIFEST_DIR"));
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
    Value::Null
}

struct Case<'a> {
    c: &'a Value,
    doc: &'a Value,
    sent: usize,
}

impl Case<'_> {
    fn answer(&mut self, need: &Value) -> Value {
        let f = need["fn"].as_str().unwrap();
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).expect("a need argument is JSON text"))).collect();
        match f {
            "sign" => {
                let canonical = args[0].as_ref().and_then(Value::as_str).unwrap();
                let who = args.get(1).and_then(|w| w.as_ref()).and_then(Value::as_str);
                let key = public(if who == Some("old") { &self.doc["heir"]["publicJwk"] } else { &self.doc["me"]["publicJwk"] });
                let found = self.c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical && verify_data(&key, s[1].as_str().unwrap(), canonical));
                match found {
                    Some(s) => s[1].clone(),
                    None => panic!("{}: the web never signed {canonical:?} as {who:?}", self.c["name"]),
                }
            }
            "fetch" => {
                let i = self.sent;
                self.sent += 1;
                let reqs = self.c["requests"].as_array().unwrap();
                assert!(i < reqs.len(), "{}: request {} the web never sent", self.c["name"], i + 1);
                assert_eq!(request_of(args[0].as_ref().and_then(Value::as_str).unwrap()), recorded(&reqs[i]), "{}: request {}", self.c["name"], i + 1);
                self.c["answers"][i].clone()
            }
            "dead" => {
                let id = need["args"][0].as_str().unwrap_or("null");
                self.c["deadAnswers"].get(id).cloned().unwrap_or_else(|| panic!("{}: dead({id}) not recorded", self.c["name"]))
            }
            "dateParse" => date_parse(args[0].as_ref().unwrap().as_str().unwrap()),
            "alIdForced" | "anchorFailed" | "anchorOk" | "diag" => Value::Null,
            f => panic!("{}: unknown need {f}", self.c["name"]),
        }
    }
}

fn run(m: &mut AppModel, case: &mut Case, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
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
            _ if WRITERS.contains(&op) => {
                let mut q = args.clone();
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                return m.act(Card::House, json!({ "server": q }));
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 16 rounds")
}

#[test]
fn house_server_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 170, "house-server.json: {} cases", cases.len());
    // The web's memory of a refused FSK heartbeat (`fskHeartbeatRefusedAt`).
    let mut refused: HashMap<String, f64> = HashMap::new();
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        let at = c["at"].as_f64().unwrap();
        let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
        let mut m = AppModel::new(cx);
        for (name, key) in RECORDS {
            if let Some(v) = c["seed"].get(name).and_then(Value::as_str) {
                store.put(key, v.as_bytes()).unwrap();
            }
        }
        let op = c["op"].as_str().unwrap();
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        args.insert("at".into(), json!(at.to_string()));
        if let Some(t) = c["token"].as_str() {
            args.insert("token".into(), json!(Value::String(t.into()).to_string()));
        }
        args.insert("key".into(), json!(doc["me"]["publicJwk"].to_string()));
        if op == "continueFounderOnServer" {
            let from: Value = serde_json::from_str(args["from"].as_str().unwrap()).unwrap();
            if from["signs"] == true {
                args.insert("oldKey".into(), json!(doc["heir"]["publicJwk"].to_string()));
            }
        }
        let space = args.get("spaceId").and_then(Value::as_str).map(String::from);
        if op == "maybeFskHeartbeat" {
            if let Some(t) = space.as_ref().and_then(|s| refused.get(s)) {
                args.insert("refusedAt".into(), json!(t.to_string()));
            }
            args.insert("inFlight".into(), json!("false"));
        }
        let mut case = Case { c, doc: &doc, sent: 0 };
        let got = match run(&mut m, &mut case, op, &args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{}: answer {other}", c["name"]),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{}: {e:?}", c["name"]),
        };
        let want = match op {
            // The adapter keeps the result in its memory and answers `undefined`.
            "maybeFskHeartbeat" => {
                if got == json!("\"refused\"") {
                    refused.insert(space.clone().unwrap(), at);
                }
                if got.as_str().is_some_and(|t| t.starts_with("throws")) { got.clone() } else { Value::Null }
            }
            _ => got.clone(),
        };
        assert_eq!(want, c["ret"], "{}: answer", c["name"]);
        assert_eq!(case.sent, c["requests"].as_array().unwrap().len(), "{}: requests sent", c["name"]);
        for (name, key) in RECORDS {
            let held = store.get_committed(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][name].as_str(), "{}: {name}", c["name"]);
        }
    }
}
