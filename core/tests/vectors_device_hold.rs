//! The account card's device hold part (cover 4456, piece 4456d) against the
//! web app's vectors (device-hold.json; writer
//! `scripts/native-shared/vectors/device-hold.ts`, written before the web ran
//! them on the core): every signature the web sent verifies over the core's
//! signed string with the key it sent along; every decision goes through
//! card 2's JSON face as `device-hold.ts` calls it — the server's answers as
//! the writer scripted them —, with the same answers, the same timers and the
//! same bytes in both stores.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::formats::account::{public_from_jwk, verify_any_identity_signature};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    answers: VecDeque<Value>,
    me: Option<String>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "deviceHold": q.clone() })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "deviceHold": a.clone() })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    /// The signed string the core names, verified against what the web sent.
    fn verify(&self, kind: &str, args: Vec<Value>, sig: &Value, jwk: &Value, at: &str) {
        let data = self.ask(json!({ "q": "signed", "kind": kind, "args": args }));
        let key = public_from_jwk(jwk).unwrap_or_else(|| panic!("{at}: no key"));
        assert!(verify_any_identity_signature(&key, sig.as_str().unwrap(), data.as_str().unwrap()), "{at}: the {kind} signature is not over the core's string");
    }
    /// `postDeviceHold`: the scripted answer read as the web reads it.
    fn status(&mut self, req: &Value, kind: &str, at: &str) -> Result<String, String> {
        let b = &req["body"];
        self.verify(kind, vec![b["device_id"].clone(), b["new_device_id"].clone(), b["timestamp"].clone()], &b["signature"], &b["public_key_jwk"], at);
        let a = self.answers.pop_front().unwrap();
        let code = a["status"].as_i64().unwrap();
        if !(200..300).contains(&code) {
            return Err(format!("device_hold_http_{code}"));
        }
        if a.get("raw").is_some() {
            return Err("bad json".into());
        }
        match self.ask(json!({ "q": "status", "answer": a["body"]["status"] })) {
            Value::String(s) => Ok(s),
            _ => Err("device_hold_bad_answer".into()),
        }
    }
    fn answer_ok(&mut self) -> Option<Value> {
        let a = self.answers.pop_front().unwrap();
        let code = a["status"].as_i64().unwrap();
        if a.get("fail").is_some() || !(200..300).contains(&code) || a.get("raw").is_some() { None } else { Some(a["body"].clone()) }
    }
    fn waiting(&self, now: i64) -> Value {
        let w = self.ask(json!({ "q": "waiting", "me": self.me, "now": now }));
        w.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
    }
}

#[test]
fn the_device_hold_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/device-hold.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store, answers: VecDeque::new(), me: None };
    let (mut last_nudge, mut trailing) = (0i64, false);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("device hold step {i} {} {}", step["op"], step["label"]);
        let t = step["now"].as_i64().unwrap();
        now.store(t, Ordering::SeqCst);
        let label = step["label"].as_str().unwrap_or("");
        let reqs = step["requests"].as_array().unwrap();
        let mut timers: Vec<Value> = Vec::new();
        let (ret, err): (Value, Option<String>) = match step["op"].as_str().unwrap() {
            "raw" => {
                let k = step["key"].as_str().unwrap();
                let val = &step["value"];
                let key = match k {
                    "aregoland_identity" => {
                        r.me = val.as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()["deviceId"].as_str().unwrap().to_string());
                        keys::AREGOLAND_IDENTITY
                    }
                    "aregoland_device_holds_sent" => keys::AREGOLAND_DEVICE_HOLDS_SENT,
                    "aregoland_device_hold_waiting" => keys::AREGOLAND_DEVICE_HOLD_WAITING,
                    other => panic!("{at}: no key {other}"),
                };
                match val.as_str() {
                    Some(text) => r.store.put(&key, text.as_bytes()).unwrap(),
                    None => r.store.remove(&key).unwrap(),
                }
                (Value::Null, None)
            }
            "clock" => (Value::Null, None),
            "serve" => {
                r.answers.extend(step["answers"].as_array().unwrap().iter().cloned());
                (Value::Null, None)
            }
            op @ ("request" | "query" | "withdraw") => {
                if r.me.is_none() {
                    (Value::Null, Some("device_hold_no_identity".into()))
                } else {
                    let kind = if op == "query" { "status" } else { op };
                    match r.status(&reqs[0], kind, &at) {
                        Err(e) => (Value::Null, Some(e)),
                        Ok(s) if op == "withdraw" => {
                            r.act(json!({ "op": "forgetSent", "id": step["target"] }));
                            let _ = s;
                            (Value::Null, None)
                        }
                        Ok(s) if op == "request" && s == "pending" => {
                            if step["keep"] != json!(false) {
                                r.act(json!({ "op": "rememberSent", "target": step["targetJson"], "at": t }));
                            }
                            (Value::Null, Some("device_held_for_guardian".into()))
                        }
                        Ok(s) => {
                            if op == "request" && s == "linked" {
                                r.act(json!({ "op": "forgetSent", "id": step["target"] }));
                            }
                            (json!(s), None)
                        }
                    }
                }
            }
            "sent" => {
                let list: Value = serde_json::from_str(r.ask(json!({ "q": "sent" })).as_str().unwrap()).unwrap();
                let rows = list.as_array().unwrap();
                let out: Vec<Value> = if label == "the sent targets" {
                    rows.iter().map(|h| json!([h["target"]["deviceId"], h["requestedAt"]])).collect()
                } else {
                    rows.iter().map(|h| h["target"]["deviceId"].clone()).collect()
                };
                (Value::Array(out), None)
            }
            "forget" => {
                r.act(json!({ "op": "forgetSent", "id": step["id"] }));
                (Value::Null, None)
            }
            "waiting" => (r.waiting(t), None),
            "markOwn" => {
                r.act(json!({ "op": "markOwnHeld", "me": r.me, "now": t }));
                (Value::Null, None)
            }
            "notice" => {
                if label != "not sealed" {
                    let names = r.ask(json!({ "q": "noticeNames", "plain": step["plain"] }));
                    if !names.is_null() {
                        let b = &reqs[0]["body"];
                        r.verify("status", vec![b["device_id"].clone(), b["new_device_id"].clone(), b["timestamp"].clone()], &b["signature"], &b["public_key_jwk"], &at);
                        if let Some(body) = r.answer_ok() {
                            let status = body["status"].as_str().unwrap_or("").to_string();
                            r.act(json!({ "op": "acceptNotice", "me": r.me, "names": names, "status": status, "now": t }));
                        }
                    }
                }
                (r.waiting(t), None)
            }
            "refresh" => {
                if r.waiting(t).is_null() {
                    (Value::Null, None)
                } else {
                    let b = &reqs[0]["body"];
                    r.verify("status", vec![b["device_id"].clone(), b["new_device_id"].clone(), b["timestamp"].clone()], &b["signature"], &b["public_key_jwk"], &at);
                    match r.answer_ok().and_then(|body| r.ask(json!({ "q": "status", "answer": body["status"] })).as_str().map(String::from)) {
                        None => (Value::Null, None),
                        Some(s) => {
                            let out = r.act(json!({ "op": "refresh", "me": r.me, "status": s, "now": t }));
                            if label == "not released: the notice goes" { (json!([s, out["declined"]]), None) } else { (json!(s), None) }
                        }
                    }
                }
            }
            "clear" => {
                r.act(json!({ "op": "clearWaiting" }));
                (Value::Null, None)
            }
            "nudge" => {
                let d = r.ask(json!({ "q": "nudge", "now": t, "last": last_nudge }));
                if let Some(w) = d.get("wait") {
                    if !trailing {
                        trailing = true;
                        timers.push(w.clone());
                    }
                } else {
                    last_nudge = t;
                    assert!(step["events"].as_array().unwrap().contains(&json!("aregoland-device-hold-changed")), "{at}: the web ran, the core says wait");
                }
                (Value::Null, None)
            }
            "claim" => {
                if step["ret"].is_null() {
                    (Value::Null, None)
                } else {
                    let ret = &step["ret"];
                    r.verify("claim", vec![ret["device_id"].clone(), step["newId"].clone(), step["eudi"].clone(), json!("2026-11-10T10:00:00.000Z")], &ret["signature"], &ret["public_key_jwk"], &at);
                    (ret.clone(), None)
                }
            }
            "list" => {
                let b = &reqs[0]["body"];
                r.verify("list", vec![b["guardian_id"].clone(), b["timestamp"].clone()], &b["signature"], &b["guardian_public_key_jwk"], &at);
                let a = r.answers.pop_front().unwrap();
                let code = a["status"].as_i64().unwrap();
                let out = if a.get("fail").is_some() {
                    Value::Null
                } else if code == 403 {
                    json!([])
                } else if !(200..300).contains(&code) || a.get("raw").is_some() {
                    Value::Null
                } else {
                    let l = r.ask(json!({ "q": "childHolds", "data": a["body"] }));
                    l.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())
                };
                (out, None)
            }
            "answer" => {
                if r.me.is_none() {
                    (step["ret"].clone(), None)
                } else {
                    let b = &reqs[0]["body"];
                    let yn = if step["approve"] == json!(true) { "yes" } else { "no" };
                    r.verify("answer", vec![b["guardian_id"].clone(), step["child"].clone(), step["device"].clone(), json!(yn), b["timestamp"].clone()], &b["signature"], &b["guardian_public_key_jwk"], &at);
                    r.answers.pop_front();
                    // The error texts stay the web's; only the signature is the core's.
                    (step["ret"].clone(), None)
                }
            }
            other => panic!("{at}: unknown op {other}"),
        };
        match (&err, step["error"].as_str()) {
            (Some(e), Some(w)) => assert!(e == w || (e == "bad json" && w.contains("JSON")), "{at}: core {e}, web {w}"),
            (None, None) => assert_eq!(ret, step["ret"], "{at}: answer"),
            (e, w) => panic!("{at}: core {e:?}, web {w:?}"),
        }
        assert_eq!(Value::Array(timers), step["timers"], "{at}: timers");
        assert_eq!(r.get(&keys::AREGOLAND_DEVICE_HOLDS_SENT), step["stores"]["sent"], "{at}: store sent");
        assert_eq!(r.get(&keys::AREGOLAND_DEVICE_HOLD_WAITING), step["stores"]["waiting"], "{at}: store waiting");
    }
}
