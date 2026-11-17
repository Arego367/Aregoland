//! Card 2's child lock, the rules the web kept (cover 4456, piece 4456au),
//! against the web app's vectors (child-lock-rules.json; writer
//! `scripts/native-shared/vectors/child-lock-rules.ts`, written before
//! `child-lock.ts` asked the core): a child account, the limits at a level,
//! what a locked child sees — through the part `guardianLock`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_child_lock_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/child-lock-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 150, "too few steps");
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("child lock step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        if op == "approve" {
            m.act(Card::Account, json!({ "guardianLock": { "op": "approve", "id": step["id"] } })).unwrap_or_else(|e| panic!("{at}: {e}"));
            continue;
        }
        let b = match op {
            "child" => {
                let f = &step["f"];
                let mut b = json!({ "q": "childAccount", "unsaved": f["unsaved"], "local": f["local"] });
                if let Some(s) = f.get("server") {
                    b["server"] = s.clone();
                }
                b
            }
            "limit" => json!({ "q": "limit", "what": step["what"], "f": step["f"] }),
            "keep" => json!({ "q": "lockKeep", "locked": step["locked"], "entries": step["entries"] }),
            other => panic!("{at}: unknown op {other}"),
        };
        let out = m.query(Card::Account, json!({ "guardianLock": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        assert_eq!(&out, &step["ret"], "{at}");
    }
}
