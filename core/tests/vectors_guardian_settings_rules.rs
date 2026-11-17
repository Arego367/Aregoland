//! Card 2's guardian settings delivery, the rules the web kept (cover 4456,
//! piece 4456aq), against the web app's vectors (guardian-settings-rules.json;
//! writer `scripts/native-shared/vectors/guardian-settings-rules.ts`, written
//! before `child-settings-resend.ts` and `guardian-settings-send.ts` asked the
//! core): the mark for one device, what of a sister's mark is taken, what a
//! mark stands for and what a run does with it, under which id the held
//! profile lies, whether a re-delivery goes past the server, what a sending
//! comes to — through the part `guardianDelivery`.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_settings_delivery_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-settings-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 70, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let m = AppModel::new(cx);
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("settings rules step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |b: Value| m.query(Card::Account, json!({ "guardianDelivery": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let text = |k: &str| serde_json::from_str::<Value>(step[k].as_str().unwrap()).unwrap();
        let ret = &step["ret"];
        let out = match op {
            "raw" => {
                let key = match step["key"].as_str().unwrap() {
                    "aregoland_child_resend_pending" => &keys::AREGOLAND_CHILD_RESEND_PENDING,
                    "aregoland_linked_children" => &keys::AREGOLAND_LINKED_CHILDREN,
                    "aregoland_child_profiles" => &keys::AREGOLAND_CHILD_PROFILES,
                    other => panic!("{at}: unknown store {other}"),
                };
                match step["value"].as_str() {
                    Some(v) => store.put(key, v.as_bytes()).unwrap(),
                    None => store.remove(key).unwrap(),
                }
                continue;
            }
            "deviceMark" => q(json!({ "q": "deviceMark", "id": step["id"] })),
            "adoptable" => q(json!({ "q": "adoptable", "item": text("item") })),
            "plan" => q(json!({ "q": "plan", "entry": step["entry"] })),
            "verdict" => q(json!({ "q": "verdict", "devices": step["devices"], "keyed": step["keyed"] })),
            "keep" => q(json!({ "q": "keep", "entry": step["entry"], "missed": step["missed"], "incomplete": step["incomplete"] })),
            "profileSource" => q(json!({ "q": "profileSource", "group": step["group"], "devices": step["devices"] })),
            "pastServer" => {
                let mut b = json!({ "q": "pastServer", "redelivery": step["redelivery"], "now": step["now"] });
                if !step["stamp"].is_null() {
                    b["stamp"] = step["stamp"].clone();
                }
                q(b)
            }
            "outcome" => q(json!({ "q": "outcome", "o": text("o") })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, ret, "{at}");
    }
}
