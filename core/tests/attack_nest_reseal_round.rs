//! Attacks on card 10's reseal round (5200o, `core/src/cards/cloud/nest_transport.rs`):
//! a folder file's row winning over a content kept on its own, a round past
//! its 40 contents or its bytes, a round on mobile data, the lease skipped
//! for the next content, a plain list dropped while something is left, a
//! sealed upload counted without its sealed hash, a folder move counted when
//! the Nest put nothing, and a chain that deletes before it proves. Each
//! asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestTransport": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

const H: &str = "abababababababababababababababababababababababababababababababab";

#[test]
fn the_own_row_wins_and_plain_rows_need_their_form() {
    let objects = json!([
        { "legacy": 1, "hash": H, "area": "folders", "name": "" },
        { "legacy": 1, "hash": H, "area": "documents", "name": "Vertrag.pdf", "mime": "application/pdf" },
        { "legacy": 1, "hash": H, "area": "folders", "name": "later" },
        { "legacy": 0, "hash": "cd".repeat(32) },
        { "legacy": 1, "hash": H.to_uppercase() },
    ]);
    let w = q(json!({ "q": "resealWant", "objects": t(objects), "folders": t(json!([])) }));
    assert_eq!(w.as_array().unwrap().len(), 1);
    assert_eq!(w[0]["obj"]["name"], "Vertrag.pdf");
    let f = q(json!({ "q": "plainFolders", "folders": t(json!([{ "legacy": 1, "id": "plain-folder-1" }, { "legacy": 1, "id": 5 }, { "id": "sealed" }, null])) }));
    assert_eq!(f, json!([{ "legacy": 1, "id": "plain-folder-1" }]));
}

#[test]
fn a_round_stays_inside_its_bounds() {
    let n = |count: u32, budget: f64, defer: bool, stopped: bool| q(json!({ "q": "resealNext", "stopped": stopped, "count": count, "budget": budget, "defer": defer }));
    assert_eq!(n(40, 1e9, false, false)["do"], "left");
    assert_eq!(n(0, 0.0, false, false)["do"], "left");
    assert_eq!(n(0, 1e9, true, false)["do"], "left");
    assert_eq!(n(0, 1e9, false, true)["do"], "left");
    assert_eq!(n(0, 1e9, false, false), json!({ "do": "go", "lease": false }));
    assert_eq!(n(1, 1e9, false, false), json!({ "do": "go", "lease": true }));
    assert_eq!(q(json!({ "q": "resealDropFolders", "left": 1 })), false);
    let l = q(json!({ "q": "resealLimits" }));
    assert_eq!((l["items"].clone(), l["bytes"].clone(), l["leaseMs"].clone()), (json!(40), json!(536870912), json!(600000)));
}

#[test]
fn nothing_goes_before_its_sealed_copy_is_proven() {
    let c = q(json!({ "q": "resealChain" }));
    let c: Vec<&str> = c.as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let at = |s: &str| c.iter().position(|x| *x == s).unwrap();
    assert!(at("read") < at("seal") && at("seal") < at("prove") && at("prove") < at("move") && at("move") < at("delete"));
    assert_eq!(c.last(), Some(&"delete"));
    assert_eq!(q(json!({ "q": "resealSealed", "kind": "ok", "ctHash": t(Value::Null) })), false);
    assert_eq!(q(json!({ "q": "resealMoved", "put": t(json!({ "put": 0 })) })), false);
    assert_eq!(q(json!({ "q": "resealMoved", "put": t(Value::Null) })), false);
}

#[test]
fn a_folder_file_is_kept_only_in_its_folder() {
    let u = q(json!({ "q": "resealUpload", "obj": t(Value::Null), "firstPath": t(json!("x/y.png")), "blobType": "image/png" }));
    assert_eq!((u["area"].clone(), u["pin"].clone(), u["name"].clone()), (json!("folders"), json!(false), json!("y.png")));
    assert_eq!(q(json!({ "q": "resealDevice", "id": t(json!("a/b ü-1_X")) })), json!("ab-1_X"));
    assert_eq!(q(json!({ "q": "resealDevice", "id": t(json!("///")) })), json!("device"));
}
