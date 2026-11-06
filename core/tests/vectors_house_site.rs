//! The house's public site, slice f, against the web app's vectors
//! (house-site.json, 4016f; writer `scripts/native-shared/vectors/house-site.ts`,
//! written before the web ran them on the core). Every case replays the way
//! the adapter runs it — a check, a cleaning, a read asked until nothing is
//! missing; a writer queried, then acted — and must answer the web's answer
//! byte for byte (a throw as a throw) and change exactly the keys it changed.
//! `new URL`, this device's linked devices, the node roster's keys and names
//! and the public files' rows are answered as the web answered them.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const WRITERS: [&str; 4] = ["keepSiteBlock", "keepSitePage", "publishSiteBlock", "noteSiteEvents"];

pub fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-site.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

pub struct Rig {
    pub store: Arc<MemoryStore>,
    pub m: AppModel,
    doc: Value,
    space: String,
}

impl Rig {
    /// The file's store with the case's own keys over it (`null` = removed).
    pub fn new(doc: &Value, c: &Value) -> Rig {
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        if let Some(own) = c.get("store").and_then(Value::as_object) {
            for (k, v) in own {
                let key = LocalKey::known(k).unwrap();
                match v.as_str() {
                    Some(t) => store.put(&key, t.as_bytes()).unwrap(),
                    None => store.remove(&key).unwrap(),
                }
            }
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) });
        let space = c["args"].get("spaceId").map(parsed).and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        Rig { store, m, doc: doc.clone(), space }
    }

    pub fn read(&self, k: &str) -> Option<String> {
        self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn roster_of(&self) -> Vec<Value> {
        self.doc["roster"].get(&self.space).map(parsed).and_then(|v| v.as_array().cloned()).unwrap_or_default()
    }

    fn answer(&self, n: &Value) -> Value {
        let a: Vec<Value> = n["args"].as_array().unwrap().clone();
        match n["fn"].as_str().unwrap() {
            // A text the web never read (an `every` that stopped before it) answers as a throw would.
            "siteUrl" => self.doc["urls"].get(parsed(&a[0]).as_str().unwrap()).cloned().unwrap_or(Value::Null),
            "siblings" => parsed(&self.doc["siblings"]),
            "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap_or("")).map(|ms| json!(ms as f64)).unwrap_or(Value::Null),
            "sealKey" => {
                // Read with the core's own value type: a key keeps the member order the web gave it.
                let id = parsed(&a[0]);
                let text = self.doc["roster"].get(&self.space).and_then(Value::as_str).unwrap_or("[]");
                let Some(Jv::Arr(members)) = Jv::parse(text) else { panic!("roster") };
                let key = members.iter().filter_map(|m| match m.get("devices") {
                    Some(Jv::Arr(d)) => Some(d.clone()),
                    _ => None,
                }).flatten().find(|d| d.get("device_id").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() == id.as_str()).and_then(|d| d.get("key_jwk").cloned());
                json!(key.map(|k| k.text()).unwrap_or_else(|| "null".into()))
            }
            "memberName" => {
                let member = parsed(&a[0]);
                self.roster_of().iter().find(|m| m["member_id"] == member["deviceId"]).map(|m| m["name"].clone()).unwrap_or(Value::Null)
            }
            "downloads" => self.doc["downloads"][parsed(&a[0]).as_str().unwrap()].clone(),
            f => panic!("asked {f}"),
        }
    }

    /// One op as the adapter runs it: asked until nothing is missing; a
    /// writer then acted. `Err` = the web would throw.
    pub fn call(&mut self, op: &str, args: &Map<String, Value>) -> Result<Value, String> {
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = args.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() })).map_err(|e| format!("{e:?}"))?;
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                let out = if WRITERS.contains(&op) {
                    q.remove("q");
                    q.insert("op".into(), json!(op));
                    self.m.act(Card::House, json!({ "wishes": q })).map_err(|e| format!("{e:?}"))?
                } else {
                    out
                };
                return Ok(out);
            };
            for n in need.clone() {
                let v = self.answer(&n);
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }
}

/// The core's arguments for a case: the web function's, with what the adapter adds.
pub fn core_args(doc: &Value, c: &Value) -> Map<String, Value> {
    let mut args = c["args"].as_object().unwrap().clone();
    args.retain(|_, v| !v.is_null());
    let fname = c["fn"].as_str().unwrap();
    if fname == "publishSiteBlock" || fname == "buildSitePacket" {
        let no_identity = c.get("store").and_then(|s| s.get("aregoland_identity")).is_some_and(Value::is_null);
        if !no_identity {
            args.insert("me".into(), json!(Value::String(doc["me"].as_str().unwrap().into()).to_string()));
        }
    }
    if fname == "buildSitePacket" {
        if let Some(lang) = c.get("lang").and_then(Value::as_str) {
            args.insert("lang".into(), json!(Value::String(lang.into()).to_string()));
        }
    }
    args
}

/// The web's answer from the core's: a writer's part for the caller.
fn web_answer(op: &str, out: &Value) -> Value {
    let v = out.as_str().map(|t| Jv::parse(t).unwrap());
    match (op, v) {
        ("keepSiteBlock" | "keepSitePage", Some(v)) => Value::String(v.get("kept").unwrap().text()),
        ("publishSiteBlock", Some(v)) => Value::String(v.get("answer").unwrap().text()),
        ("noteSiteEvents", _) => Value::Null,
        (_, Some(v)) => Value::String(v.text()),
        (_, None) => Value::Null,
    }
}

#[test]
fn the_core_answers_every_case_as_the_web_did() {
    let doc = vectors();
    let watched = ["aregoland_house_site", "aregoland_spaces", "aregoland_site_node_events_space-4016-site", "aregoland_site_node_events_space-4016-site-bare", "aregoland_site_node_events_space-4016-site-member"];
    let mut failures = Vec::new();
    let cases = doc["cases"].as_array().unwrap();
    for c in cases {
        let mut rig = Rig::new(&doc, c);
        let op = c["fn"].as_str().unwrap();
        let before: Vec<Option<String>> = watched.iter().map(|k| rig.read(k)).collect();
        let want = c["ret"].clone();
        let got = match rig.call(op, &core_args(&doc, c)) {
            Ok(out) => web_answer(op, &out),
            Err(_) => json!("{\"throws\":\"TypeError\"}"),
        };
        if got != want {
            failures.push(format!("{}: want {} got {}", c["label"], want, got));
            continue;
        }
        let empty = Map::new();
        let after = c.get("after").and_then(Value::as_object).unwrap_or(&empty);
        for (i, k) in watched.iter().enumerate() {
            let now = rig.read(k);
            let want = match after.get(*k) {
                Some(v) => v.as_str().map(String::from),
                None => before[i].clone(),
            };
            if now != want {
                failures.push(format!("{}: store {k}\n  want {want:?}\n  got  {now:?}", c["label"]));
            }
        }
    }
    assert!(failures.is_empty(), "{} of {} cases:\n{}", failures.len(), cases.len(), failures.join("\n"));
}
