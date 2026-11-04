//! Card 6's house leave against the web app's vectors (house-leave.json,
//! 4011d; writer `scripts/native-shared/vectors/house-leave.ts`, written
//! before the web ran it on the core). Each case seeds the houses, the parked
//! requests and the death book as the web held them and runs its web function
//! the way the adapter does: one op, a writer's last round as an action; the
//! start and the send run with the send run's plan, the posts the case recorded
//! (each answered `true` unless its target refuses) and its finish; the
//! applier's decision with the house list it hands to `saveSpaces`. The signing
//! path is answered from what the case recorded (`device`, `signed`), card 2's
//! checks from the core's own account card. The answer, the posts, the saved
//! houses and the parked requests after are the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const PENDING: &str = "aregoland_space_leave_pending";
const WRITERS: [&str; 4] = ["startSpaceLeave", "finishPendingLeaves", "applyIncomingSpaceLeaveDone", "dropPendingLeave"];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-leave.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn named(names: &[&str], args: &[Value]) -> Map<String, Value> {
    names.iter().zip(args).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

struct Case<'a> {
    c: &'a Value,
    name: String,
    now: i64,
    store: Arc<MemoryStore>,
    m: AppModel,
    account: &'a AppModel,
}

impl<'a> Case<'a> {
    fn new(c: &'a Value, account: &'a AppModel) -> Case<'a> {
        let now = c["now"].as_f64().unwrap() as i64;
        let store = Arc::new(MemoryStore::default());
        for (k, v) in c["seed"].as_object().unwrap() {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        Case { c, name: c["name"].as_str().unwrap().to_string(), now, store, m, account }
    }

    fn answer(&self, need: &Value) -> Value {
        let a: Vec<Value> = need["args"].as_array().unwrap().clone();
        let c = self.c;
        match need["fn"].as_str().unwrap() {
            "signer" => c["device"]["signer"].clone(),
            "cert" => c["device"]["cert"].clone(),
            "sign" => {
                let canonical = parsed(&a[0]);
                c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{}: the web never signed {canonical}", self.name))[1].clone()
            }
            "chain" => {
                let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"], &a);
                q.insert("q".into(), json!("chain"));
                q.insert("stored".into(), json!(true));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "isSpaceDead" => {
                let id = parsed(&a[0]);
                let book = c["seed"]["aregoland_space_deaths"].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap());
                json!(book.is_some_and(|b| id.as_str().is_some_and(|i| b.get(i).is_some())))
            }
            "dateParse" => parse_iso(parsed(&a[0]).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
            f => panic!("{}: unknown need {f}", self.name),
        }
    }

    /// One op as the adapter runs it, parsed (`Null` = undefined).
    fn op(&mut self, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
        Ok(self.raw(op, args)?.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null))
    }

    /// Its answer as the core gives it: JSON text, or `Null` = undefined.
    fn raw(&mut self, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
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
                    answers.insert(n["key"].as_str().unwrap().to_string(), self.answer(n));
                }
                continue;
            }
            let out = if write {
                let mut a = args.clone();
                a.insert("op".into(), json!(op));
                a.insert("clock".into(), json!(self.now.to_string()));
                a.insert("answers".into(), Value::Object(answers.clone()));
                let done = self.m.act(Card::House, json!({ "roles": a }))?;
                assert_eq!(done, v, "{}: the action answers as the question", self.name);
                done
            } else {
                v
            };
            return Ok(out);
        }
    }

    /// The web's send run: plan, posts, finish; how many requests went to a target.
    fn send(&mut self, now: i64, posts: &mut Vec<Value>) -> i64 {
        let refuse: Vec<Value> = self.c["refuse"].as_array().cloned().unwrap_or_default();
        let plan = self.op("planPendingLeaves", args(&[("now", json!(now))])).unwrap();
        let (mut drop, mut today, mut posted) = (Vec::new(), Vec::new(), 0);
        for p in plan.as_array().unwrap() {
            if p.get("drop").is_some() {
                drop.push(p["spaceId"].clone());
                continue;
            }
            let mut any = false;
            for t in p["targets"].as_array().unwrap() {
                posts.push(json!([p["from"], t, p["message"]]));
                if !refuse.contains(t) {
                    any = true;
                }
            }
            if !any {
                continue;
            }
            posted += 1;
            if p["newDay"] == json!(true) {
                today.push(p["spaceId"].clone());
            }
        }
        if !drop.is_empty() || !today.is_empty() {
            self.op("finishPendingLeaves", args(&[("now", json!(now)), ("drop", json!(drop)), ("postedToday", json!(today))])).unwrap();
        }
        posted
    }

    fn pending(&self) -> Value {
        self.store.get(&LocalKey::known(PENDING).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

fn args(kv: &[(&str, Value)]) -> Map<String, Value> {
    kv.iter().map(|(k, v)| ((*k).to_string(), json!(v.to_string()))).collect()
}

fn text(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { json!(v.to_string()) }
}

#[test]
fn house_leave_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 80, "house-leave.json: {} cases", cases.len());
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let mut k = Case::new(c, &account);
        let name = k.name.clone();
        let fun = c["fn"].as_str().unwrap();
        let a = c["args"].as_object().unwrap().clone();
        let mut posts = Vec::new();
        let mut saved = Vec::new();
        let ret = match fun {
            "startSpaceLeave" => {
                let out = k.op("startSpaceLeave", a).unwrap();
                if out["result"] == json!("parked") {
                    let now = k.now;
                    k.send(now, &mut posts);
                }
                text(&out["result"])
            }
            "sendPendingLeaves" => {
                let now = parsed(&a["now"]).as_f64().unwrap() as i64;
                json!(k.send(now, &mut posts).to_string())
            }
            "applyIncomingSpaceLeave" => {
                let out = k.op("decideIncomingSpaceLeave", a).unwrap();
                match out["result"].as_str().unwrap() {
                    "apply" => {
                        saved.push(out["spaces"].clone());
                        json!("\"applied\"")
                    }
                    r => json!(json!(r).to_string()),
                }
            }
            f => match k.raw(f, a) {
                Ok(v) => v,
                Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
                Err(e) => panic!("{name}: {e:?}"),
            },
        };
        assert_eq!(ret, c["ret"], "{name}");
        assert_eq!(Value::Array(posts), c["posts"], "{name}: posts");
        assert_eq!(Value::Array(saved), c["saved"], "{name}: saved houses");
        assert_eq!(k.pending(), c["pending"], "{name}: parked after");
    }
}
