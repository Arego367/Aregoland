//! Card 6's house traffic against the web app's vectors (house-traffic.json,
//! 4009c; writer `scripts/native-shared/vectors/house-traffic.ts`, written
//! before the web ran them on the core): every case replays through the JSON
//! face the way the adapter calls it — the core asks whether the house is
//! dead, for seals, signatures, requests and the fan-out's posts, and is
//! answered from the case — and gives the same answer byte for byte and sends
//! the same requests (the body as a JSON value; the fan-out's as a set).

use std::sync::Arc;

use aregoland_core::crypto::P256Public;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::verify_data;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-traffic.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn public(jwk: &Value) -> P256Public {
    P256Public::from_jwk(jwk["x"].as_str().unwrap(), jwk["y"].as_str().unwrap()).unwrap()
}

fn sorted(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.into()))
}

/// The request the core asked to send, in the form the writer recorded.
fn request_of(text: &str) -> Value {
    let r: Value = serde_json::from_str(text).unwrap();
    let body = r["body"].as_str().map(|b| sorted(b).to_string()).unwrap_or_default();
    json!({ "method": r["method"], "path": r["path"], "headers": r["headers"], "body": body })
}

fn recorded(req: &Value) -> Value {
    let body = req["body"].as_str().unwrap();
    json!({ "method": req["method"], "path": req["path"], "headers": req["headers"], "body": if body.is_empty() { String::new() } else { sorted(body).to_string() } })
}

struct Case<'a> {
    c: &'a Value,
    doc: &'a Value,
    sent: usize,
    sealed: usize,
    stamp: u64,
    posted: Vec<Value>,
}

impl Case<'_> {
    fn answer(&mut self, need: &Value) -> Value {
        let f = need["fn"].as_str().unwrap();
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).expect("a need argument is JSON text"))).collect();
        let arg = |i: usize| args.get(i).cloned().flatten().unwrap_or(Value::Null);
        let name = &self.c["name"];
        match f {
            "dead" => json!(self.c["dead"].as_array().unwrap().contains(&arg(0))),
            "sign" => {
                if self.c["args"]["auth"] == "\"broken\"" {
                    return Value::Null;
                }
                let canonical = arg(0).as_str().unwrap().to_string();
                let key = public(&self.doc["me"]["publicJwk"]);
                let found = self.c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical.as_str() && verify_data(&key, s[1].as_str().unwrap(), &canonical));
                match found {
                    Some(s) => s[1].clone(),
                    None => panic!("{name}: the web never signed {canonical:?}"),
                }
            }
            "seal" => {
                let to = arg(0);
                let seals = self.c["seals"].as_array().unwrap();
                let i = self.sealed;
                self.sealed += 1;
                assert!(i < seals.len(), "{name}: seal {} the web never made", i + 1);
                assert_eq!(seals[i][1], to, "{name}: seal {} for", i + 1);
                assert_eq!(seals[i][0], self.doc["me"]["id"], "{name}: seal {} from", i + 1);
                if self.c["noSeal"].as_array().unwrap().contains(&to) {
                    return Value::Null;
                }
                self.stamp += 1;
                json!({ "stub": true, "to": to, "n": self.stamp })
            }
            "post" => {
                self.posted.push(request_of(arg(0).as_str().unwrap()));
                json!(true)
            }
            "fetch" => {
                let i = self.sent;
                self.sent += 1;
                let reqs = self.c["requests"].as_array().unwrap();
                assert!(i < reqs.len(), "{name}: request {} the web never sent", i + 1);
                assert_eq!(request_of(arg(0).as_str().unwrap()), recorded(&reqs[i]), "{name}: request {}", i + 1);
                self.c["answers"][i].clone()
            }
            f => panic!("{name}: unknown need {f}"),
        }
    }
}

fn run(m: &mut AppModel, case: &mut Case, op: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..64 {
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
    panic!("{op}: still asking after 64 rounds")
}

fn text(v: &Value) -> Value {
    json!(v.to_string())
}

fn answer_text(c: &Value, r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("{}: answer {other}", c["name"]),
        Err(e) => panic!("{}: {e:?}", c["name"]),
    }
}

#[test]
fn house_traffic_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 90, "house-traffic.json: {} cases", cases.len());
    let me = doc["me"]["id"].clone();
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        let at = c["at"].as_f64().unwrap();
        let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) };
        let mut m = AppModel::new(cx);
        if let Some(t) = c["spaces"].as_str() {
            store.put(&keys::AREGOLAND_SPACES, t.as_bytes()).unwrap();
        }
        let op = c["op"].as_str().unwrap();
        let rec: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let arg = |k: &str| rec.get(k).and_then(Value::as_str).map(|t| serde_json::from_str::<Value>(t).unwrap());
        let mut args = Map::new();
        args.insert("at".into(), json!(at.to_string()));
        if let Some(t) = c["token"].as_str() {
            args.insert("token".into(), text(&json!(t)));
        }
        let my = if c["identity"] == true { me.clone() } else { json!("") };
        let mut case = Case { c, doc: &doc, sent: 0, sealed: 0, stamp: 0, posted: vec![] };
        let got = match op {
            "sendSpaceSync" => {
                args.insert("spaceId".into(), text(&arg("payload").unwrap()["space_id"]));
                args.insert("targetUserId".into(), rec["targetUserId"].clone());
                if let Some(o) = rec.get("opts") {
                    args.insert("opts".into(), o.clone());
                }
                args.insert("myId".into(), text(&my));
                answer_text(c, run(&mut m, &mut case, op, &args))
            }
            "requestSpaceSyncFromFounder" => {
                for k in ["spaceId", "founderId"] {
                    args.insert(k.into(), rec[k].clone());
                }
                args.insert("requesterId".into(), text(&my));
                answer_text(c, run(&mut m, &mut case, op, &args))
            }
            "publishSpaceChannelAcl" => {
                for k in ["spaceId", "gruenderId", "acls", "version"] {
                    args.insert(k.into(), rec[k].clone());
                }
                args.insert("key".into(), text(&doc["me"]["publicJwk"]));
                answer_text(c, run(&mut m, &mut case, op, &args))
            }
            "askHouseStateOnOpen" => {
                // The web's memory of the last ask per house, as the adapter keeps it.
                let mut last: Map<String, Value> = Map::new();
                let (mut out, mut asked) = (vec![], vec![]);
                for s in arg("steps").unwrap().as_array().unwrap() {
                    let mut a = args.clone();
                    a.insert("spaceId".into(), text(&s[0]));
                    if !s[1].is_null() {
                        a.insert("founderId".into(), text(&s[1]));
                    }
                    a.insert("now".into(), text(&s[2]));
                    if let Some(l) = s[0].as_str().and_then(|k| last.get(k)) {
                        a.insert("last".into(), text(l));
                    }
                    let r = answer_text(c, run(&mut m, &mut case, op, &a));
                    let yes = r == json!("true");
                    if yes {
                        last.insert(s[0].as_str().unwrap().into(), s[2].clone());
                        asked.push(json!([s[0], s[1]]));
                    }
                    out.push(json!(yes));
                }
                // The replay's own record, compared as a JSON value.
                let want: Value = serde_json::from_str(c["ret"].as_str().unwrap()).unwrap();
                assert_eq!(json!({ "out": out, "asked": asked }), want, "{}: the opens", c["name"]);
                c["ret"].clone()
            }
            "eventVisibilityOf" | "eventVisibilityFlags" => {
                for (k, v) in &rec {
                    args.insert(k.clone(), v.clone());
                }
                answer_text(c, run(&mut m, &mut case, op, &args))
            }
            other => panic!("unknown op {other}"),
        };
        assert_eq!(got, c["ret"], "{}: answer", c["name"]);
        assert_eq!(case.sent, c["requests"].as_array().unwrap().len(), "{}: requests sent", c["name"]);
        assert_eq!(case.sealed, c["seals"].as_array().unwrap().len(), "{}: seals made", c["name"]);
        let mut posted = case.posted.clone();
        posted.sort_by(|a, b| a["body"].as_str().cmp(&b["body"].as_str()));
        let want: Vec<Value> = c["siblingRequests"].as_array().unwrap().iter().map(recorded).collect();
        assert_eq!(posted, want, "{}: the fan-out", c["name"]);
    }
}
