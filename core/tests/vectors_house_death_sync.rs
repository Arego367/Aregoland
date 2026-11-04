//! Card 6's house death sync against the web app's vectors
//! (house-death-sync.json, 4011f; writer
//! `scripts/native-shared/vectors/house-death-sync.ts`, written before the web
//! ran it on the core). Each case seeds the houses and the death book as the
//! web held them and runs its web function the way the adapter does: one op,
//! a writer's last round as an action, then the ordered `events` carried out
//! — `ack` sends the acknowledgement to the sender, `flush` sends every open
//! delivery of the house, an answer sends the death — so the packets sent are
//! those of the web, in the web's order. Card 2's chain is the core's own
//! account card. Answer, sends, the death events and the book after are the
//! web's, byte for byte.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const BOOK: &str = "aregoland_space_deaths";
const WRITERS: [&str; 3] = ["broadcastSpaceDeath", "applyIncomingSpaceDeath", "applyIncomingSpaceDeathAck"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-death-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct Case<'a> {
    name: String,
    now: i64,
    store: Arc<MemoryStore>,
    m: AppModel,
    account: &'a AppModel,
}

impl Case<'_> {
    fn op(&mut self, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
        let write = WRITERS.contains(&op);
        let mut answers = Map::new();
        loop {
            let mut q = args.clone();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let v = self.m.query(Card::House, json!({ "roles": q }))?;
            if let Some(need) = v.get("need").filter(|_| v.is_object()) {
                for n in need.as_array().unwrap() {
                    let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                    let ans = match n["fn"].as_str().unwrap() {
                        "chain" => {
                            let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                            q.insert("q".into(), json!("chain"));
                            q.insert("stored".into(), json!(true));
                            self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                        }
                        "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
                        f => panic!("{}: unknown need {f}", self.name),
                    };
                    answers.insert(n["key"].as_str().unwrap().to_string(), ans);
                }
                continue;
            }
            let out = if write {
                let mut a = args.clone();
                a.insert("op".into(), json!(op));
                a.insert("clock".into(), json!(self.now.to_string()));
                a.insert("answers".into(), Value::Object(answers.clone()));
                self.m.act(Card::House, json!({ "roles": a }))?
            } else {
                v
            };
            return Ok(out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
        }
    }

    /// `flushSpaceDeaths(only)`: every open delivery of the house, each target once more.
    fn flush(&mut self, only: Option<&Value>, sends: &mut Vec<Value>) {
        let mut a = Map::new();
        if let Some(o) = only {
            a.insert("onlySpaceId".into(), json!(o.to_string()));
        }
        for e in self.op("deathDeliveries", a).unwrap().as_array().unwrap() {
            for t in e["pending"].as_array().unwrap() {
                sends.push(json!([t, e["death"]["space_id"], { "allowDead": true, "notice": true }]));
            }
        }
    }
}

#[test]
fn house_death_sync_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 49, "house-death-sync.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap().to_string();
        let fun = c["fn"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap() as i64;
        let store = Arc::new(MemoryStore::default());
        for (k, v) in c["seed"].as_object().unwrap() {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let mut k = Case { name: name.clone(), now, store, m, account: &account };
        let args = c["args"].as_object().unwrap().clone();
        let mut sends = Vec::new();
        let mut events = Vec::new();
        let ret = match fun {
            "isSpaceDeathMessage" | "isSpaceDeathAckMessage" => json!(k.op(fun, args).unwrap().to_string()),
            "flushSpaceDeaths" => {
                let only = args.get("onlySpaceId").map(parsed);
                k.flush(only.as_ref(), &mut sends);
                Value::Null
            }
            "answerWithSpaceDeath" => {
                let d = k.op(fun, args).unwrap();
                if d.is_object() {
                    sends.push(json!([parsed(&c["args"]["peerDeviceId"]), d["space_id"], { "allowDead": true, "notice": true }]));
                }
                Value::Null
            }
            _ => {
                let out = match k.op(fun, args) {
                    Ok(v) => v,
                    Err(CoreError::Refused("people-type-error")) => {
                        assert_eq!(c["ret"], json!("throws TypeError"), "{name}");
                        continue;
                    }
                    Err(e) => panic!("{name}: {e:?}"),
                };
                let expected = c["args"].get("expectedSpaceId").map(parsed);
                let sender = c["args"].get("senderDeviceId").map(parsed).filter(|s| s.as_str().is_some_and(|s| !s.is_empty()));
                for e in out["events"].as_array().unwrap() {
                    match e.as_str().unwrap() {
                        "changed" => events.push(json!("aregoland-space-deaths-changed")),
                        "died" => events.push(json!("aregoland-space-died")),
                        "ack" => {
                            if let (Some(s), Some(x)) = (&sender, expected.as_ref().filter(|x| x.as_str().is_some_and(|x| !x.is_empty()))) {
                                sends.push(json!([s, x, { "allowDead": true }]));
                            }
                        }
                        "flush" => {
                            let only = expected.clone().or_else(|| parsed(&c["args"]["args"])["death"].get("space_id").cloned());
                            k.flush(only.as_ref(), &mut sends);
                        }
                        other => panic!("{name}: event {other}"),
                    }
                }
                if out["ret"].is_null() { Value::Null } else { json!(out["ret"].to_string()) }
            }
        };
        assert_eq!(ret, c["ret"], "{name}");
        assert_eq!(Value::Array(sends), c["sends"], "{name}: sends");
        let web: Vec<Value> = c["events"].as_array().unwrap().iter().filter(|e| e.as_str().is_some_and(|e| e.starts_with("aregoland-space-d"))).cloned().collect();
        assert_eq!(events, web, "{name}: events");
        let book = k.store.get(&LocalKey::known(BOOK).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
        assert_eq!(book.map(Value::String).unwrap_or(Value::Null), c["book"], "{name}: book after");
    }
}
