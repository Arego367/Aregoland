//! Card 6's few-line house rules (5202av, `core/src/cards/house/few_rules.rs`)
//! against the web app's vectors (house-few-rules.json; writer
//! `scripts/native-shared/vectors/house-few-rules.ts`, written before the two
//! files asked the core): who may speak for a member over a line, and that
//! nobody bans himself. The person index of the rig knows one account: this
//! device and its linked sister.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const SIS: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";

/// `isSenderAccountProven` of the rig: both are this account's devices.
fn proven(args: &[Value]) -> bool {
    let own = |v: &Value| v == &json!(ME) || v == &json!(SIS);
    args.len() == 2 && own(&args[0]) && own(&args[1])
}

fn ask(m: &AppModel, op: &str, args: Map<String, Value>) -> Value {
    let mut answers = Map::new();
    for _ in 0..10 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q })).unwrap();
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return match out {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                v => panic!("{op}: {v}"),
            };
        };
        for n in need {
            assert_eq!(n["fn"], json!("accountProven"));
            let parsed: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| match a {
                Value::String(t) => serde_json::from_str(t).unwrap(),
                _ => Value::Null,
            }).collect();
            answers.insert(n["key"].as_str().unwrap().into(), json!(proven(&parsed)));
        }
    }
    panic!("{op}: still asking");
}

/// A step's argument as the web handed it in (`∅` = undefined: left out).
fn arg(st: &Value, k: &str, into: &mut Map<String, Value>, as_: &str) {
    let t = st[k].as_str().unwrap();
    if t != "\"∅\"" {
        into.insert(as_.into(), json!(t));
    }
}

#[test]
fn house_few_rules_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-few-rules.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            let mut a = Map::new();
            match st["op"].as_str().unwrap() {
                "speaks" => {
                    arg(st, "actor", &mut a, "actor");
                    arg(st, "peer", &mut a, "linePeer");
                    assert_eq!(ask(&m, "houseRelaySpeaksFor", a), want, "{st}");
                }
                "ban" => {
                    arg(st, "target", &mut a, "target");
                    arg(st, "caller", &mut a, "callerId");
                    assert_eq!(json!({ "refused": ask(&m, "banRefusesSelf", a) }), want, "{st}");
                }
                op => panic!("no op {op}"),
            }
            n += 1;
        }
    }
    assert_eq!(n, 17);
}
