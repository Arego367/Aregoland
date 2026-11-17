//! Card 2's guardian settings, the rules the web kept (cover 4456, piece
//! 4456at), against the web app's vectors (guardian-settings-lists.json;
//! writer `scripts/native-shared/vectors/guardian-settings-lists.ts`, written
//! before `guardian-settings.ts` and `guardian-locks.ts` asked the core): the
//! start screens, the default switches and the categories, the facts each
//! apply needs, what one apply comes to, the four switches merged — through
//! the part `guardianApply` — and the derived lock facts (part `guardianLock`).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_guardian_settings_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-settings-lists.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 40, "too few steps");
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("guardian settings step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let apply = |b: Value| m.query(Card::Account, json!({ "guardianApply": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let text = |v: &Value| -> Value { serde_json::from_str(v.as_str().unwrap()).unwrap() };
        let out = match op {
            "lists" => {
                let mut l = apply(json!({ "q": "lists" }));
                l["childNotif"] = text(&l["childNotif"]);
                l
            }
            "factNames" => apply(json!({ "q": "factNames", "kategorie": step["kategorie"] })),
            "settle" => {
                let mut b = json!({ "q": "settle", "result": step["result"].to_string(), "rejected": step["rejected"] });
                if !step["last"].is_null() {
                    b["last"] = step["last"].clone();
                }
                let mut s = apply(b);
                s["result"] = text(&s["result"]);
                s
            }
            "merge" => text(&apply(json!({ "q": "mergeNotif", "current": step["current"].to_string(), "switches": step["switches"].to_string() }))),
            "lockFacts" => m.query(Card::Account, json!({ "guardianLock": { "q": "factsOf", "raw": step["raw"] } })).unwrap_or_else(|e| panic!("{at}: {e}")),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, &step["ret"], "{at}");
    }
}
