//! Attacks on card 6's few-line house rules (5202av): a stranger's line that
//! claims to speak for a member, a look-alike id, a ban that names its caller
//! in another form.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn ask(op: &str, args: Value, proven: bool) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut answers = Map::new();
    for _ in 0..10 {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q })).unwrap();
        let Some(need) = out.get("need").and_then(Value::as_array) else {
            return serde_json::from_str(out.as_str().unwrap()).unwrap();
        };
        for n in need {
            answers.insert(n["key"].as_str().unwrap().into(), json!(proven));
        }
    }
    panic!("still asking");
}

#[test]
fn a_stranger_never_speaks_for_a_member() {
    assert_eq!(ask("houseRelaySpeaksFor", json!({ "actor": "a", "linePeer": "x" }), false), json!(false));
    assert_eq!(ask("houseRelaySpeaksFor", json!({ "actor": "a", "linePeer": "A" }), false), json!(false), "ids are compared exactly");
    assert_eq!(ask("houseRelaySpeaksFor", json!({ "actor": ["a"], "linePeer": "a" }), true), json!(false), "the actor must be a text");
    assert_eq!(ask("houseRelaySpeaksFor", json!({ "actor": "a", "linePeer": 0 }), true), json!(false), "a line naming nobody");
    assert_eq!(ask("houseRelaySpeaksFor", json!({ "actor": "a", "linePeer": "s" }), true), json!(true), "a proven sister");
}

#[test]
fn a_self_ban_is_refused_in_every_form() {
    assert_eq!(ask("banRefusesSelf", json!({ "target": "me", "callerId": "me" }), false), json!(true));
    assert_eq!(ask("banRefusesSelf", json!({ "target": "you", "callerId": "me" }), false), json!(false));
    assert_eq!(ask("banRefusesSelf", json!({ "target": "", "callerId": "" }), false), json!(false), "a ban without a target is the server's to refuse");
    assert_eq!(ask("banRefusesSelf", json!({ "target": 1, "callerId": 1 }), false), json!(true), "the same value, whatever its type");
}
