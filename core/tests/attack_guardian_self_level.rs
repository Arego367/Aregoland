//! Attacks on card 2's self-determination level (cover 4456, piece 4456bw):
//! nothing below 12 decides itself, not even a hair below; the level and the
//! question agree; the JSON face refuses a level that is no number.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(m: &AppModel, b: Value) -> Result<Value, String> {
    m.query(Card::Account, json!({ "guardianLock": b })).map_err(|e| e.to_string())
}

#[test]
fn nothing_below_twelve_decides_itself() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    for level in [11.999_999, 6.0, 0.0, -12.0] {
        assert_eq!(q(&m, json!({ "q": "selfDeterminedLevel", "level": level })).unwrap(), json!(false), "{level}");
    }
    let at = q(&m, json!({ "q": "selfLevel" })).unwrap();
    assert_eq!(q(&m, json!({ "q": "selfDeterminedLevel", "level": at })).unwrap(), json!(true), "the level itself decides");
    assert!(q(&m, json!({ "q": "selfDeterminedLevel", "level": "12" })).is_err());
    assert!(q(&m, json!({ "q": "selfLevel", "more": 1 })).is_err());
}
