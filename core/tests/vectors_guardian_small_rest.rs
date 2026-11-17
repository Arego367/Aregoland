//! Card 2's small guardian rules the web kept (cover 4456, piece 4456bt),
//! against the web app's vectors (guardian-small-rest.json; writer
//! `scripts/native-shared/vectors/guardian-small-rest.ts`, written before the
//! six files asked the core): the witnessed guardians (`guardianNotes`
//! `witnessed`), the stored houses with an id (`guardianMirror`
//! `scopeSpaces`), the first alias with a value and a cloud notice's id
//! (`childAliases`), the switches' signed string and body
//! (`guardianAdmission`), the claimed guardians worth asking about
//! (`guardianNotes` `claimCandidates`).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_small_rest_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-small-rest.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 30, "too few steps");
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("small rest step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |part: &str, b: Value| m.query(Card::Account, json!({ part: b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let out = match op {
            "witnessed" => q("guardianNotes", json!({ "q": "witnessed", "f": step["f"] })),
            "spaces" => {
                let mut b = json!({ "q": "scopeSpaces" });
                if let Some(r) = step["raw"].as_str() {
                    b["raw"] = json!(r);
                }
                serde_json::from_str(q("guardianMirror", b).as_str().unwrap()).unwrap()
            }
            "pick" => q("childAliases", json!({ "q": "firstWithValue", "aliases": step["aliases"], "held": step["held"] })),
            "signed" => q("guardianAdmission", json!({ "q": "switchesSigned", "child": step["child"], "values": step["values"], "timestamp": step["ts"] })),
            "body" => q("guardianAdmission", json!({ "q": "switchesBody", "child": step["child"], "parent": step["parent"], "values": step["valuesText"], "signature": step["sig"], "timestamp": step["ts"] })),
            "claims" => q("guardianNotes", json!({ "q": "claimCandidates", "claimed": step["claimed"] })),
            "cloudId" => {
                let mut b = json!({ "q": "cloudId", "now": step["now"], "rand": step["rand"] });
                if let Some(g) = step["given"].as_str() {
                    b["given"] = json!(g);
                }
                q("childAliases", b)
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, &step["ret"], "{at}");
    }
}
