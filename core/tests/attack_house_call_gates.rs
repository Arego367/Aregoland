//! Attacks on the house call's screen-share gate (5202au): a level just below
//! 16, a level that is no number, a level sent as text.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn allowed(level: &str) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::House, json!({ "roles": { "q": "houseCallScreenShareAllowed", "clock": "0", "level": level } })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("no answer text: {v}"),
    }
}

#[test]
fn below_sixteen_never_shares() {
    for l in ["15.999", "-16", "0", "null", "false", "[]", "{}", "\"abc\""] {
        assert_eq!(allowed(l), json!(false), "{l}");
    }
}

#[test]
fn from_sixteen_it_shares() {
    for l in ["16", "18", "21", "16.0"] {
        assert_eq!(allowed(l), json!(true), "{l}");
    }
}
