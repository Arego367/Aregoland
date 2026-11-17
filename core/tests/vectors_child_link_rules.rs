//! Card 2's child link, the rules the web kept (cover 4456, piece 4456as),
//! against the web app's vectors (child-link-rules.json; writer
//! `scripts/native-shared/vectors/child-link-rules.ts`, written before
//! `child-link-pending.ts` and `child-link-requests.ts` asked the core): the
//! travelling shape, the pot id and the pot's time, the mirror's diff, which
//! copy wins against a sister device, the request a pot id names, the anchors
//! due with „is a guardian", the body of `POST /child-link` — through the part
//! `childLinkPending`.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The writer's clock: 2026-11-17T08:00:00.000Z.
const NOW: i64 = 1_794_902_400_000;

#[test]
fn the_child_link_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/child-link-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    let m = AppModel::new(cx);
    let mut guardians = json!([]);
    let mut mirrored = String::from("{}");
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("child link rules step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |b: Value| m.query(Card::Account, json!({ "childLinkPending": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let parsed = |v: Value| -> Value { serde_json::from_str(v.as_str().unwrap()).unwrap() };
        let ret = &step["ret"];
        let out = match op {
            "raw" => {
                let value = step["value"].as_str();
                match step["key"].as_str().unwrap() {
                    "aregoland_identity" => guardians = serde_json::from_str::<Value>(value.unwrap()).unwrap()["guardians"].clone(),
                    "aregoland_child_link_pending" => match value {
                        Some(t) => store.put(&keys::AREGOLAND_CHILD_LINK_PENDING, t.as_bytes()).unwrap(),
                        None => store.remove(&keys::AREGOLAND_CHILD_LINK_PENDING).unwrap(),
                    },
                    other => panic!("{at}: unknown store {other}"),
                }
                continue;
            }
            "travelling" => parsed(q(json!({ "q": "travelling" }))),
            "potId" => q(json!({ "q": "potId", "entry": step["entry"].to_string() })),
            "updatedAt" => q(json!({ "q": "updatedAt", "entry": step["entry"].to_string() })),
            "mirror" => {
                let out = parsed(q(json!({ "q": "mirrorPlan", "mirrored": mirrored })));
                mirrored = out["mirrored"].to_string();
                out
            }
            "adopts" => q(json!({ "q": "adopts", "entry": step["entry"].to_string() })),
            "forgetParent" => q(json!({ "q": "forgetParent", "potId": step["potId"] })),
            "holds" => q(json!({ "q": "holds", "potId": step["potId"] })),
            "revokes" => q(json!({ "q": "anchorRevokes", "guardians": guardians })),
            "body" => {
                let mut b = json!({ "q": "confirmBody", "request": step["req"].to_string(), "me": step["me"], "signature": step["sig"], "timestamp": step["ts"] });
                if step["key"] != json!("none") {
                    b["key"] = json!(step["key"].to_string());
                }
                // The body is text: compared as it goes on the wire.
                let text = q(b);
                assert_eq!(serde_json::from_str::<Value>(text.as_str().unwrap()).unwrap(), serde_json::from_str::<Value>(ret.as_str().unwrap()).unwrap(), "{at}");
                text
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, ret, "{at}");
    }
}
