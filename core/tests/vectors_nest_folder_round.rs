//! Card 10's folder round (5200i, `core/src/cards/cloud/folder_sync.rs`
//! questions `proofCandidates`, `agreedState`, `mimeOf`) against the web
//! app's vectors (nest-folder-round.json; writer
//! `scripts/native-shared/vectors/nest-folder-round.ts`, written before
//! `folder-sync.ts` asked the core for them). The upload types and the
//! proofs asked replay here from the recorded calls; the agreed state is held
//! byte for byte through the web adapter (the stand-in shell and Nest), its
//! rule asserted in `attack_nest_folder_round.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_folder_round_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-folder-round.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: &str, input: Value| -> Value {
        match m.query(Card::Cloud, json!({ "folderSync": { "q": q, "input": input.to_string() } })).unwrap() {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            v => v,
        }
    };
    let mut n = 0;
    for r in doc["rounds"].as_array().unwrap() {
        for c in r["calls"].as_array().unwrap() {
            let c = c.as_str().unwrap();
            if let Some(rest) = c.strip_prefix("upload ") {
                let mut parts = rest.split(' ');
                let (name, mime) = (parts.next().unwrap(), parts.next().unwrap());
                assert_eq!(ask("mimeOf", json!({ "path": name })), json!(mime), "{c}");
                n += 1;
            }
        }
        // A „Nur im Nest" round asks a proof per candidate until one proved it.
        let proves = r["calls"].as_array().unwrap().iter().filter(|c| c.as_str().unwrap().starts_with("prove")).count();
        if r["mode"] == "keep" {
            assert_eq!(proves, 0, "{}", r["name"]);
        }
        n += 1;
    }
    // The candidates by the rules of the writer's rounds.
    let h = |n: u8| format!("{n:02x}").repeat(32);
    let e = |p: &str, hash: &str, size: u32, mtime: u32| json!({ "path": p, "hash": hash, "size": size, "mtime": mtime });
    assert_eq!(ask("proofCandidates", json!({ "local": [{ "path": "a", "size": 3, "mtime": 1, "hash": h(1) }, { "path": "b", "size": 3, "mtime": 1, "hash": h(2) }], "state": [], "nest": [e("a", &h(1), 3, 1), e("b", &h(9), 3, 1)] })), json!([h(1)]));
    assert_eq!(ask("proofCandidates", json!({ "local": [{ "path": "a", "size": 3, "mtime": 1 }], "state": [e("a", &h(1), 3, 1)], "nest": [e("a", &h(1), 3, 1)] })), json!([h(1)]));
    assert_eq!(ask("proofCandidates", json!({ "local": [{ "path": "a", "size": 4, "mtime": 1 }], "state": [e("a", &h(1), 3, 1)], "nest": [e("a", &h(1), 3, 1)] })), json!([]));
    assert_eq!(n, 12 + 11);
}
