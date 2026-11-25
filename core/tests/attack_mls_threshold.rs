//! Attacks on the MLS threshold (4930b, `core/src/cards/house/mls_group.rs`,
//! `mlsThreshold`). The threshold decides when a house leaves sender keys for
//! MLS; a stored or built override that reads as 0, a negative, a fraction of
//! one or no number at all must never switch every house (or none) — it falls
//! through to the next source and at last to 1000. The device's own override
//! wins over the build's; values that are not text never count; a long text
//! is read in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn threshold(args: Value) -> Value {
    let core = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut m = Map::new();
    m.insert("q".into(), json!("mlsThreshold"));
    m.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), json!(v.to_string()));
    }
    let out = core.query(Card::House, json!({ "roles": m })).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

#[test]
fn an_override_that_is_no_positive_number_never_counts() {
    for bad in ["0", "-0", "-5", "abc", "", " ", "0x10", "-", "+-1", "\u{ff15}", "0.9", "NaN", "Infinity", "-Infinity"] {
        assert_eq!(threshold(json!({ "local": bad })), json!(1000), "local {bad:?}");
        assert_eq!(threshold(json!({ "env": bad })), json!(1000), "env {bad:?}");
        assert_eq!(threshold(json!({ "local": bad, "env": "7" })), json!(7), "local {bad:?} falls to the build's");
    }
}

#[test]
fn an_overflowing_override_never_counts() {
    let huge = "9".repeat(400);
    assert_eq!(threshold(json!({ "local": huge })), json!(1000));
    assert_eq!(threshold(json!({ "local": huge, "env": "3" })), json!(3));
}

#[test]
fn the_device_wins_over_the_build() {
    assert_eq!(threshold(json!({ "local": "2", "env": "9" })), json!(2));
    assert_eq!(threshold(json!({ "env": "9" })), json!(9));
    assert_eq!(threshold(json!({})), json!(1000));
    assert_eq!(threshold(json!({ "local": " 12abc" })), json!(12));
}

#[test]
fn values_that_are_not_text_never_count() {
    for v in [json!(5), json!(true), json!(null), json!(["5"]), json!({ "n": 5 })] {
        assert_eq!(threshold(json!({ "local": v, "env": v })), json!(1000), "{v}");
    }
}

#[test]
fn a_long_override_is_read_in_bounded_time() {
    let long = format!("{}5", " ".repeat(200_000));
    let t = Instant::now();
    assert_eq!(threshold(json!({ "local": long })), json!(5));
    let digits = "1".repeat(200_000);
    assert_eq!(threshold(json!({ "local": digits })), json!(1000));
    assert!(t.elapsed() < Duration::from_secs(2), "took {:?}", t.elapsed());
}
