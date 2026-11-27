//! Attacks on the gate for a roster's key-succession chain (4931ai,
//! `core/src/cards/app/signal_rx.rs`, `lineage`). A stranger files no chain
//! in this device's store; a line without a peer none; a chain that is no
//! list or an empty one is never taken; a list partner's chain is taken
//! without the directory being asked.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, a: Value) -> Value {
    m.query(Card::App, json!({ "signalrx": { "q": "lineage", "a": a.to_string() } })).unwrap()
}

#[test]
fn strangers_and_odd_chains_file_nothing() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let chain = json!([{ "from": "a", "to": "b" }]);
    assert_eq!(ask(&m, json!({ "peer": true, "lineage": chain, "f": { "rosterPeer": false, "contactDevice": false } }))["v"], json!("stranger"));
    assert_eq!(ask(&m, json!({ "peer": false, "lineage": chain, "f": { "rosterPeer": true } }))["v"], json!("skip"));
    for l in [json!([]), json!({ "0": 1 }), json!("x"), Value::Null] {
        assert_eq!(ask(&m, json!({ "peer": true, "lineage": l, "f": { "rosterPeer": true } }))["v"], json!("skip"), "{l}");
    }
    assert_eq!(ask(&m, json!({ "peer": true, "lineage": chain, "f": { "rosterPeer": true } }))["v"], json!("absorb"));
}
