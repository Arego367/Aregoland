//! Card 2's small guardian rules the web kept, second group (cover 4456,
//! piece 4456bu), against the web app's vectors (guardian-small-rest-two.json;
//! writer `scripts/native-shared/vectors/guardian-small-rest-two.ts`, written
//! before the four files asked the core): a contact ask and its answer, the
//! child's history id, writer, guard and pot, the children's alias map and raw
//! rows, which key of a child — parts `guardianNotes`, `guardianAudit`,
//! `childAliases`.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_small_rest_two_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-small-rest-two.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 40, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let text = |v: &Value| -> Value { serde_json::from_str(v.as_str().unwrap()).unwrap() };
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("small rest two step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        match op {
            "raw" => {
                assert_eq!(step["key"], json!("aregoland_child_guardian_bitten"), "{at}");
                store.put(&keys::AREGOLAND_CHILD_GUARDIAN_BITTEN, step["value"].as_str().unwrap().as_bytes()).unwrap();
                continue;
            }
            "approve" => {
                m.act(Card::Account, json!({ "guardianLock": { "op": "approve", "id": step["id"] } })).unwrap();
                continue;
            }
            _ => {}
        }
        let q = |part: &str, b: Value| m.query(Card::Account, json!({ part: b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let out = match op {
            "fits" => q("guardianNotes", json!({ "q": "bitteFits", "id": step["id"] })),
            "plan" => {
                let mut p = q("guardianNotes", json!({ "q": "bittePlan", "f": step["f"] }));
                p["payload"] = text(&p["payload"]);
                p["bitte"] = text(&p["bitte"]);
                p
            }
            "bitteId" => q("guardianNotes", json!({ "q": "bitteId", "device": step["id"] })),
            "answered" => q("guardianNotes", json!({ "q": "bitteAnswered", "contacts": step["contacts"], "norm": {} })),
            "entryId" => q("guardianAudit", json!({ "q": "entryId", "guardian": step["g"], "kategorie": step["k"], "aktion": step["a"], "timestamp": step["t"] })),
            "admits" => q("guardianAudit", json!({ "q": "admits", "guardian": step["g"], "kategorie": step["k"], "aktion": step["a"] })),
            "writer" => q("guardianAudit", json!({ "q": "writerMay", "current": step["current"], "former": step["former"] })),
            "potId" => q("guardianAudit", json!({ "q": "potId", "entry": step["e"] })),
            "potAt" => q("guardianAudit", json!({ "q": "potAt", "entry": step["e"] })),
            "aliasMap" => text(&q("childAliases", json!({ "q": "aliasMap", "rows": step["rows"], "plain": step["plain"] }))),
            "rawRows" => text(&q("childAliases", json!({ "q": "rawRows", "raw": step["raw"] }))),
            "key" => {
                let mut b = json!({ "q": "childKey" });
                for k in ["contact", "learned"] {
                    if !step[k].is_null() {
                        b[k] = json!(step[k].to_string());
                    }
                }
                let r = q("guardianNotes", b);
                if r.is_null() { r } else { text(&r) }
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, &step["ret"], "{at}");
    }
    let _ = &mut m;
}
