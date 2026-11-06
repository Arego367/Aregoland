//! The house's Wünsche, slice c, against the web app's vectors
//! (house-wish-messages.json, 4016c; writer
//! `scripts/native-shared/vectors/house-wish-messages.ts`, written before the
//! web ran them on the core). Every case replays through the JSON face on the
//! stores it read; a receive case runs the way the adapter runs it — the plan
//! of `wishIncoming`, then each record through `applyWishRecord` (queried
//! until nothing is missing, then acted) — and must change exactly the stores
//! the web changed and show exactly its notices. Card 2's chain is asked of
//! the core's own account card.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

pub const KEYS: [&str; 12] = [
    "aregoland_space_wishes", "aregoland_space_wish_points", "aregoland_space_wish_comments", "aregoland_space_wish_ballots",
    "aregoland_space_wish_verdicts", "aregoland_space_wish_hides", "aregoland_space_wish_rules", "aregoland_space_wish_reports",
    "aregoland_space_wish_decisions", "aregoland_space_wish_locks", "aregoland_space_wish_lock_notes", "aregoland_space_wish_nodes",
];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-messages.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

pub struct Rig {
    pub store: Arc<MemoryStore>,
    pub m: AppModel,
    pub account: AppModel,
    pub now: f64,
    /// What the web answers for `sealKey` / `memberName` (the roster case).
    pub seal_keys: Value,
    pub names: Value,
}

impl Rig {
    pub fn new(doc: &Value, c: &Value) -> Rig {
        let now = c["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        let put = |k: &str, v: &Value| {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        };
        for k in KEYS {
            put(k, &doc["store"][k]);
            put(k, &c["store"][k]);
        }
        put("aregoland_spaces", &doc["spaces"]);
        let mk = |s: Arc<MemoryStore>, at: f64| AppModel::new(Context { store: s, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        let m = mk(store.clone(), now);
        let account = mk(Arc::new(MemoryStore::default()), 0.0);
        Rig { store, m, account, now, seal_keys: c["sealKeys"].clone(), names: c["names"].clone() }
    }

    pub fn stores(&self) -> Map<String, Value> {
        KEYS.iter().filter_map(|k| self.store.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| ((*k).to_string(), Value::String(String::from_utf8(b).unwrap())))).collect()
    }

    fn answer(&self, n: &Value) -> Value {
        let a: Vec<Value> = n["args"].as_array().unwrap().clone();
        match n["fn"].as_str().unwrap() {
            "chain" => {
                let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                q.insert("q".into(), json!("chain"));
                q.insert("stored".into(), json!(true));
                self.account.query(Card::Account, json!({ "cert": q })).unwrap()
            }
            "dateParse" => match parse_iso(parsed(&a[0]).as_str().unwrap_or("")) {
                Some(ms) => json!(ms as f64),
                None => Value::Null,
            },
            "sealKey" => self.seal_keys[parsed(&a[0]).as_str().unwrap()].clone(),
            "memberName" => self.names[parsed(&a[0])["deviceId"].as_str().unwrap()].clone(),
            f => panic!("unknown need {f}"),
        }
    }

    /// One op with its JSON-text arguments; a writer is queried until nothing
    /// is missing, then acted, as `houseWishesAsync` does.
    pub fn call(&mut self, fun: &str, args: &Map<String, Value>) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = args.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(fun));
            let out = self.m.query(Card::House, json!({ "roles": q.clone() }))?;
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                if fun != "applyWishRecord" {
                    return Ok(out);
                }
                q.remove("q");
                q.insert("op".into(), json!(fun));
                return self.m.act(Card::House, json!({ "wishes": q }));
            };
            for n in need.clone() {
                let v = self.answer(&n);
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{fun}: still asking");
    }


    /// `applyIncomingSpaceWishes(message, envelope)` as the adapter runs it:
    /// the notices' tags it would show. The plan is read with the core's own
    /// value type, so a record keeps its member order as the web's parse does.
    pub fn receive(&mut self, message: &str, envelope: &str, me: &Value) -> Vec<String> {
        let mut a = Map::new();
        a.insert("message".into(), json!(message));
        a.insert("envelope".into(), json!(envelope));
        a.insert("me".into(), json!(me.to_string()));
        let text = self.call("wishIncoming", &a).unwrap();
        let plan = Jv::parse(text.as_str().unwrap()).unwrap();
        let get = |v: &Jv, k: &str| v.get(k).cloned().unwrap_or(Jv::Null);
        let items: Vec<(Jv, Jv, bool)> = match get(&plan, "do").text().as_str() {
            "\"add\"" => vec![(get(&plan, "kind"), get(&plan, "record"), true)],
            "\"snapshot\"" => match get(&plan, "items") {
                Jv::Arr(list) => list.iter().map(|i| (get(i, "kind"), get(i, "record"), false)).collect(),
                _ => Vec::new(),
            },
            _ => Vec::new(),
        };
        let env = parsed(&json!(envelope));
        let mut tags = Vec::new();
        for (kind, record, live) in items {
            let mut a = Map::new();
            a.insert("spaceId".into(), json!(env["spaceId"].to_string()));
            a.insert("kind".into(), json!(kind.text()));
            a.insert("record".into(), json!(record.text()));
            a.insert("now".into(), json!(get(&plan, "now").text()));
            a.insert("sender".into(), json!(env["senderDeviceId"].to_string()));
            a.insert("live".into(), json!(live.to_string()));
            a.insert("me".into(), json!(me.to_string()));
            let out = parsed(&self.call("applyWishRecord", &a).unwrap());
            if let Some(id) = out["notice"]["wishId"].as_str() {
                tags.push(format!("aregoland-wish-{id}"));
            }
        }
        tags
    }
}

#[test]
fn house_wish_messages_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 50, "house-wish-messages.json: {} cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let mut rig = Rig::new(&doc, c);
        let args = c["args"].as_object().unwrap();
        if c["fn"] == "applyIncomingSpaceWishes" {
            let before = rig.stores();
            let tags = rig.receive(args["message"].as_str().unwrap(), args["envelope"].as_str().unwrap(), &c["me"]);
            let after = rig.stores();
            let changed: Map<String, Value> = KEYS.iter().filter(|k| after.get(**k) != before.get(**k)).map(|k| ((*k).to_string(), after.get(*k).cloned().unwrap_or(Value::Null))).collect();
            assert_eq!(Value::Object(changed), c["after"], "{name}: the stores it changed");
            assert_eq!(json!(tags), c["notices"], "{name}: the notices");
            continue;
        }
        let got = match rig.call(c["fn"].as_str().unwrap(), args) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
    }
}
