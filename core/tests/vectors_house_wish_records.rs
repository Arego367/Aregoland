//! The house's Wünsche, slice b, against the web app's vectors
//! (house-wish-records.json, 4016b; writer
//! `scripts/native-shared/vectors/house-wish-records.ts`, written before the
//! web ran them on the core). Every case replays through the JSON face on the
//! stores it read — the answer is the web's, byte for byte, and a writing case
//! leaves the stores exactly as the web left them.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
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
    let p = format!("{}/../native/shared/generated/vectors/house-wish-records.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

pub struct Rig {
    pub store: Arc<MemoryStore>,
    pub m: AppModel,
}

impl Rig {
    pub fn new(now: f64, stores: &Value) -> Rig {
        let store = Arc::new(MemoryStore::default());
        for k in KEYS {
            if let Some(t) = stores[k].as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        Rig { store, m }
    }

    pub fn stores(&self) -> Value {
        let mut out = Map::new();
        for k in KEYS {
            if let Some(b) = self.store.get(&LocalKey::known(k).unwrap()).unwrap() {
                out.insert(k.into(), Value::String(String::from_utf8(b).unwrap()));
            }
        }
        Value::Object(out)
    }

    /// One op with its JSON-text arguments: a query, or the writer's action.
    pub fn call(&mut self, fun: &str, args: &Map<String, Value>, now: f64) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = args.clone();
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let out = if fun == "storeWishRecord" {
                q.insert("op".into(), json!(fun));
                self.m.act(Card::House, json!({ "wishes": q }))
            } else {
                q.insert("q".into(), json!(fun));
                self.m.query(Card::House, json!({ "roles": q }))
            }?;
            let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
            for n in need {
                let a = n["args"].as_array().unwrap();
                let v = match n["fn"].as_str().unwrap() {
                    "dateParse" => match parse_iso(parsed(&a[0]).as_str().unwrap_or("")) {
                        Some(ms) => json!(ms as f64),
                        None => Value::Null,
                    },
                    f => panic!("{fun}: unknown need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{fun}: still asking");
    }
}

#[test]
fn house_wish_records_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 250, "house-wish-records.json: {} cases", cases.len());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_f64().unwrap();
        let stores = if c["store"].is_object() { &c["store"] } else { &doc["store"] };
        let mut rig = Rig::new(now, stores);
        let got = match rig.call(c["fn"].as_str().unwrap(), c["args"].as_object().unwrap(), now) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{name}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{name}: {e:?}"),
        };
        assert_eq!(got, c["ret"], "{name}: answer");
        if c["after"].is_object() {
            assert_eq!(rig.stores(), c["after"], "{name}: the stores after");
        }
    }
}
