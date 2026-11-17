//! Card 2's guardian mirror and the child's safe defaults, the rules the web
//! kept (cover 4456, piece 4456bp), against the web app's vectors
//! (guardian-mirror-rules.json; writer
//! `scripts/native-shared/vectors/guardian-mirror-rules.ts`, written before
//! `guardian-mirror.ts` and `child-safe-defaults.ts` asked the core): the
//! mirrored categories, the guards before each call, the ids that stay, the
//! pots' ids, times and shapes — part `guardianMirror` — and what „safest
//! settings" means with the reset's order — part `guardianApply`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// Card 5's push trigger names (`PUSH_TRIGGER_KEYS`), handed in by the web.
const TRIGGERS: [&str; 7] = ["task_member_done", "task_member_snoozed", "list_item_member_done", "task_threshold_reached", "task_parent_auto_done", "task_member_reported", "task_approval_decided"];

#[test]
fn the_mirror_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-mirror-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 80, "too few steps");
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("mirror rules step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let mirror = |b: Value| m.query(Card::Account, json!({ "guardianMirror": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let apply = |b: Value| m.query(Card::Account, json!({ "guardianApply": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let mut item = json!({ "pot": step["pot"] });
        if !step["item"].is_null() {
            item["item"] = step["item"].clone();
        }
        let out = match op {
            "keys" => mirror(json!({ "q": "keys" })),
            "isKey" => mirror(json!({ "q": "isKey", "key": step["key"] })),
            "admits" => mirror(json!({ "q": "admits", "what": step["what"], "args": step["args"] })),
            "keep" => mirror(json!({ "q": "keepIds", "rows": step["rows"], "serverChildCount": step["serverChildCount"] })),
            "potId" => { item["q"] = json!("potId"); mirror(item) }
            "shapeOk" => { item["q"] = json!("shapeOk"); mirror(item) }
            "potAt" => { item["q"] = json!("potAt"); item.as_object_mut().unwrap().remove("pot"); mirror(item) }
            "safe" => serde_json::from_str(apply(json!({ "q": "safeChild", "triggerKeys": TRIGGERS })).as_str().unwrap()).unwrap(),
            "order" => apply(json!({ "q": "resetOrder", "level": step["level"] })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, &step["ret"], "{at}");
    }
}
