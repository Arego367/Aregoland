//! Attacks on what this device fetches and uploads by itself (4933b, card
//! App part `autopolicy`): a stored text that tries to read as „never ask"
//! without saying exactly `unlimited`, numbers that try to slip past the
//! value, a switch text that is almost `true`, and broken questions — the
//! core answers the safe way or refuses, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "autopolicy": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

const DEFAULT: &str = "209715200";

#[test]
fn only_the_exact_word_means_never_ask() {
    let m = core();
    for raw in ["Unlimited", "UNLIMITED", " unlimited", "unlimited\n", "unlimited\u{0}", "∞", "Infinity", "+Infinity", "1e400", "1e309"] {
        assert_eq!(ask(&m, "limitOf", json!({ "raw": raw })).unwrap(), json!(DEFAULT), "{raw:?} must read as the default");
    }
    assert_eq!(ask(&m, "limitOf", json!({ "raw": "unlimited" })).unwrap(), json!("Infinity"));
    assert_eq!(ask(&m, "limitOf", json!({ "raw": "none" })).unwrap(), json!("0"));
}

#[test]
fn broken_values_fall_back_to_the_default_never_to_zero_or_every_size() {
    let m = core();
    for raw in ["", " ", "0", "-0", "-1", "-1e400", "NaN", "abc", "__proto__", "constructor", "1_000", "0b2", "١٢"] {
        assert_eq!(ask(&m, "limitOf", json!({ "raw": raw })).unwrap(), json!(DEFAULT), "{raw:?}");
    }
}

#[test]
fn no_size_slips_past_the_value() {
    let m = core();
    let may = |size: &str, limit: &str| ask(&m, "may", json!({ "size": size, "limit": limit })).unwrap();
    // „always ask" holds for every size, also nothing and nonsense.
    for size in ["0", "-1", "1", "NaN", "-Infinity", "Infinity", "garbage"] {
        assert_eq!(may(size, "0"), json!(false), "{size} under always ask");
        assert_eq!(may(size, "-0"), json!(false), "{size} under -0");
        assert_eq!(may(size, "-5"), json!(false), "{size} under a negative value");
    }
    // a size that is no number never comes unasked.
    for limit in ["1", "20971520", "Infinity"] {
        assert_eq!(may("NaN", limit), json!(false));
        assert_eq!(may("junk", limit), json!(false));
    }
    assert_eq!(may("20971521", "20971520"), json!(false));
    assert_eq!(may("20971520", "20971520"), json!(true));
    // a broken value lets nothing in.
    assert_eq!(may("1", "NaN"), json!(false));
}

#[test]
fn writing_never_turns_into_every_size_by_accident() {
    let m = core();
    let raw = |limit: &str| ask(&m, "rawOf", json!({ "limit": limit })).unwrap();
    assert_eq!(raw("Infinity"), json!("unlimited"));
    assert_eq!(raw("-Infinity"), json!("none"));
    assert_eq!(raw("0"), json!("none"));
    assert_eq!(raw("-3"), json!("none"));
    assert_eq!(raw("1.9"), json!("1"));
    assert_eq!(raw("1e21"), json!("1e+21"));
    // what is written reads back to the same value.
    for limit in ["1", "42", "209715200", "1e+21"] {
        let r = raw(limit);
        assert_eq!(ask(&m, "limitOf", json!({ "raw": r })).unwrap(), json!(limit));
    }
}

#[test]
fn the_switch_opens_only_on_exactly_true() {
    let m = core();
    for raw in ["TRUE", "True", " true", "true ", "1", "yes", "", "null"] {
        assert_eq!(ask(&m, "uploadAllowed", json!({ "raw": raw })).unwrap(), json!(false), "{raw:?}");
    }
    assert_eq!(ask(&m, "uploadAllowed", json!({ "raw": null })).unwrap(), json!(false));
    assert_eq!(ask(&m, "uploadAllowed", json!({ "raw": "true" })).unwrap(), json!(true));
    assert_eq!(ask(&m, "deferUpload", json!({ "cellular": true, "allowed": false })).unwrap(), json!(true));
    assert_eq!(ask(&m, "deferUpload", json!({ "cellular": false, "allowed": false })).unwrap(), json!(false));
    assert_eq!(ask(&m, "deferUpload", json!({ "cellular": true, "allowed": true })).unwrap(), json!(false));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    let refused = |v: Value| m.query(Card::App, v).is_err();
    assert!(refused(json!({ "autopolicy": { "q": "nope", "a": "{}" } })));
    assert!(refused(json!({ "autopolicy": { "q": "limitOf", "a": "[]" } })));
    assert!(refused(json!({ "autopolicy": { "q": "limitOf", "a": "{" } })));
    assert!(refused(json!({ "autopolicy": { "q": "limitOf", "a": "{\"raw\":5}" } })));
    assert!(refused(json!({ "autopolicy": { "q": "may", "a": "{\"size\":1,\"limit\":\"2\"}" } })));
    assert!(refused(json!({ "autopolicy": { "q": "uploadRaw", "a": "{\"allowed\":\"true\"}" } })));
    assert!(refused(json!({ "autopolicy": { "q": "deferUpload", "a": "{\"cellular\":1,\"allowed\":false}" } })));
    assert!(refused(json!({ "autopolicy": { "q": "limitOf", "a": "{}", "x": 1 } })));
}
