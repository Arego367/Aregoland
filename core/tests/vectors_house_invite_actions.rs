//! Card 6's invite actions against the web app's vectors
//! (house-invite-actions.json, 4009v; writer
//! `scripts/native-shared/vectors/house-invite-actions.ts`, written before the
//! web ran them on the core): every case replays through the JSON face the
//! way the adapter calls it — the core asks for random bytes, signatures,
//! seals with the code, requests and the rest, and is answered from the case
//! — and gives the same answer byte for byte, sends the same requests, seals
//! exactly what the web sealed, and leaves the own marks as the web left
//! them. `sendHouseJoin` replays as its adapter runs: the mark, the request,
//! the undo when the request did not go out.

use std::sync::Arc;

use aregoland_core::crypto::P256Public;
use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::formats::account::verify_data;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const RECORDS: [(&str, &LocalKey); 1] = [("aregoland_pending_join_requests", &keys::AREGOLAND_PENDING_JOIN_REQUESTS)];
const WRITERS: [&str; 2] = ["houseJoinMark", "houseJoinUndo"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-invite-actions.json", env!("CARGO_MANIFEST_DIR"));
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
    match parse_iso(s) {
        Some(ms) => json!(ms as f64),
        None => Value::Null,
    }
}

struct Case<'a> {
    c: &'a Value,
    doc: &'a Value,
    sent: usize,
    /// The next recorded random draw to hand out.
    drawn: usize,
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
            "dead" => json!(self.c["dead"].as_array().unwrap().contains(&arg(0))),
            "dateParse" => date_parse(arg(0).as_str().unwrap()),
            "ownAlId" => self.c["alId"].clone(),
            // The blob the web sealed for exactly this plaintext — `""` when it sealed none.
            "sealFor" => {
                let (id, plain) = (arg(0), arg(1));
                self.c["sealed"].as_array().unwrap().iter().find(|s| s[0] == id && s[1] == plain).map(|s| s[2].clone()).unwrap_or_else(|| json!(""))
            }
            // The offer the web laid beside the request (its mirror was laid, or not).
            "ownBundle" => {
                if self.c["bundle"] != true {
                    return Value::Null;
                }
                let body = sorted(self.c["requests"][0]["body"].as_str().unwrap());
                body.get("user_bundle").or_else(|| body.get("gruender_bundle")).cloned().unwrap_or(Value::Null)
            }
            "ownSealCert" | "learnSealCert" => Value::Null,
            "nodeSealed" => json!([]),
            "learnKey" => {
                let (id, jwk) = (arg(0), arg(1).to_string());
                let hit = self.c["selfCerts"].as_array().unwrap().iter().find(|s| s[0] == id && sorted(s[1].as_str().unwrap()).to_string() == jwk);
                hit.map(|s| s[2].clone()).unwrap_or_else(|| panic!("{}: learnKey({id}) not recorded", self.c["name"]))
            }
            "open" => {
                let blob = arg(0);
                let hit = self.c["opened"].as_array().unwrap().iter().find(|s| s[0] == blob);
                hit.map(|s| s[1].clone()).unwrap_or_else(|| panic!("{}: open({blob}) not recorded", self.c["name"]))
            }
            "random" => {
                let n = arg(0).as_u64().unwrap();
                let draws = self.c["random"].as_array().unwrap();
                let at = (self.drawn..draws.len()).find(|&i| draws[i][0] == n).unwrap_or_else(|| panic!("{}: no draw of {n} bytes left", self.c["name"]));
                self.drawn = at + 1;
                draws[at][1].clone()
            }
            "founderDevice" => self.c["founderDevice"].clone(),
            "learnedKey" => {
                let id = arg(0);
                if self.c["learned"].as_array().unwrap().contains(&id) && id == self.doc["founder"]["id"] { json!(self.doc["founder"]["publicJwk"].to_string()) } else { Value::Null }
            }
            "ownName" => self.c["ownName"].clone(),
            "canSign" => self.c["canSign"].clone(),
            "sealWithCode" => {
                let (code, plain) = (arg(0), arg(1));
                // As JSON values: the redeemer parses the plaintext, the key's member order is no contract.
                let want = sorted(plain.as_str().unwrap());
                let hit = self.c["codeSeals"].as_array().unwrap().iter().find(|s| s[0] == code && sorted(s[1].as_str().unwrap()) == want);
                hit.map(|s| s[2].clone()).unwrap_or_else(|| panic!("{}: the web never sealed {plain} with {code}", self.c["name"]))
            }
            "openWithCode" => {
                let (code, blob) = (arg(0), arg(1));
                let hit = self.c["codeOpens"].as_array().unwrap().iter().find(|s| s[0] == code && s[1] == blob);
                hit.map(|s| s[2].clone()).unwrap_or_else(|| panic!("{}: openWithCode({code}) not recorded", self.c["name"]))
            }
            "wake" => Value::Null,
            "sessionToken" => self.c["token"].clone(),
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
            _ if WRITERS.contains(&op) => {
                let mut q = args.clone();
                q.insert("op".into(), json!(op));
                q.insert("answers".into(), Value::Object(answers));
                return m.act(Card::House, json!({ "server": q }));
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 32 rounds")
}

/// `sendHouseJoin` as its adapter runs it (`house-actions.ts`, 4009v).
fn send_house_join(m: &mut AppModel, case: &mut Case, args: &Map<String, Value>) -> Result<Value, CoreError> {
    let req: Value = serde_json::from_str(args["req"].as_str().unwrap()).unwrap();
    let mut mark = args.clone();
    mark.insert("op".into(), json!("houseJoinMark"));
    mark.insert("answers".into(), json!({}));
    let before = m.act(Card::House, json!({ "server": mark }))?;
    let mut data = json!({ "user_id": case.doc["me"]["id"], "user_name": req["user_name"], "space_id": req["spaceId"], "gruender_id": req["founderId"], "name_kind": req["name_kind"], "name_verification": "self" });
    if let Some(code) = req.get("inviteCode").filter(|c| c.as_str().is_some_and(|s| !s.is_empty())) {
        data["inviteCode"] = code.clone();
    }
    let mut send = Map::new();
    for k in ["at", "token", "key"] {
        if let Some(v) = args.get(k) {
            send.insert(k.into(), v.clone());
        }
    }
    send.insert("data".into(), json!(data.to_string()));
    let got = run(m, case, "sendJoinRequest", &send)?;
    let res: Value = serde_json::from_str(got.as_str().unwrap()).unwrap();
    if res["ok"] != true {
        let mut undo = Map::new();
        undo.insert("at".into(), args["at"].clone());
        undo.insert("spaceId".into(), json!(req["spaceId"].to_string()));
        undo.insert("before".into(), json!(before.as_str().unwrap_or("null")));
        undo.insert("op".into(), json!("houseJoinUndo"));
        undo.insert("answers".into(), json!({}));
        m.act(Card::House, json!({ "server": undo }))?;
    }
    Ok(got)
}

#[test]
fn house_invite_actions_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 50, "house-invite-actions.json: {} cases", cases.len());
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
        let mut case = Case { c, doc: &doc, sent: 0, drawn: 0 };
        args.insert("key".into(), json!(case.holder()["publicJwk"].to_string()));
        if op == "issueHouseInvite" {
            args.insert("identity".into(), json!(json!({ "deviceId": doc["me"]["id"], "publicKeyJwk": doc["me"]["publicJwk"] }).to_string()));
        }
        let out = if op == "sendHouseJoin" { send_house_join(&mut m, &mut case, &args) } else { run(&mut m, &mut case, op, &args) };
        let got = match out {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{}: answer {other}", c["name"]),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{}: {e:?}", c["name"]),
        };
        assert_eq!(got, c["ret"], "{}: answer", c["name"]);
        assert_eq!(case.sent, c["requests"].as_array().unwrap().len(), "{}: requests sent", c["name"]);
        for (name, key) in RECORDS {
            let held = store.get_committed(key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(held.as_deref(), c["stores"][name].as_str(), "{}: {name}", c["name"]);
        }
    }
}
