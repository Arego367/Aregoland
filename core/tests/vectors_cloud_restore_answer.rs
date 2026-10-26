//! What the restore button says after a run, against the web app's vectors
//! (cloud-restore-answer.json, 3835ap card 10; writer
//! `scripts/native-shared/vectors/cloud-restore-answer.ts`, written before the
//! web ran it on the core): every run gives the same answer, text for text.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn every_run_answered_as_the_web_did_it() {
    let p = format!("{}/../native/shared/generated/vectors/cloud-restore-answer.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for a in v["answers"].as_array().unwrap() {
        let got = m.query(Card::Cloud, json!({ "restoreAnswer": { "q": "answer", "run": a["run"] } })).unwrap();
        // The text itself: the members' order is what the screen code reads.
        assert_eq!(got, a["ret"], "{}", a["name"]);
    }
}
