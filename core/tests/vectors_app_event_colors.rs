//! Card 0's event colours against the web app's vectors
//! (`app-event-colors.json`, 4460ax; writer
//! `scripts/native-shared/vectors/app-event-colors.ts`, written by the web
//! app's own functions before `event-colors.ts` asked the core). Every step
//! replays as the adapter asks: the same question of part `settings` with
//! the same members gives the web's answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/app-event-colors.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn app_event_colors_replay() {
    let d = doc();
    let m = model();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            // The starting row is the colour row's own question (4460b).
            let q = if st["q"] == "colorRow" {
                json!({ "q": "colorRow" })
            } else {
                json!({ "q": "color", "ask": st["q"], "args": st["a"].to_string() })
            };
            let got = m.query(Card::App, json!({ "settings": q })).unwrap_or_else(|e| panic!("{name} step {i}: {e}"));
            assert_eq!(got, st["r"], "{name} step {i} ({}): answer to {}", st["q"], st["a"]);
            n += 1;
        }
    }
    assert!(n >= 770, "{n} steps");
}
