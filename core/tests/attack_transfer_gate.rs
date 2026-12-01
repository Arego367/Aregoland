//! Attacks on what the shared transfer gate decides (4933g, card App part
//! `transfergate`): stored overrides that try to invent a kind or a class or
//! are no overrides at all, a speed cap past the number range or below one
//! byte, a class stepping back for its own rank, a piece that would sleep out
//! its whole wait in one go or never get through, counts that are no counts
//! and broken questions — the gate never invents a class, never starves a
//! piece past ten seconds, and refuses what it cannot read without panicking.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "transfergate": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

#[test]
fn stored_overrides_never_invent_a_class() {
    let m = core();
    let long = format!("{{\"kreis\":\"{}\"}}", "s".repeat(100_000));
    for raw in [
        json!("{\"kreis\":\"sofort!\"}"),
        json!("{\"kreis\":\"admin\"}"),
        json!("{\"kreis\":{\"toString\":\"sofort\"}}"),
        json!("{\"kreis\":[\"sofort\"]}"),
        json!("{\"kreis\":1}"),
        json!("[\"sofort\",\"sofort\",\"sofort\"]"),
        json!("{\"kreis\":\"sofort\""),
        json!(long),
        json!("{\"__proto__\":{\"kreis\":\"sofort\"}}"),
    ] {
        assert_eq!(ask(&m, "priority", json!({ "raw": raw, "kind": "kreis" })).unwrap(), json!("normal"), "{raw}");
        let all = ask(&m, "priorities", json!({ "raw": raw })).unwrap();
        assert_eq!(all["kreis"], json!("normal"), "{raw}");
        assert_eq!(all.as_object().unwrap().len(), 6, "{raw}");
    }
    // a made-up kind has no class, chosen or not.
    assert_eq!(ask(&m, "priority", json!({ "raw": "{\"x\":\"sofort\"}", "kind": "x" })).unwrap(), Value::Null);
    // choosing over a broken store starts afresh, and the default writes nothing.
    assert_eq!(ask(&m, "setPriority", json!({ "raw": "{oops", "kind": "cloud", "priority": "sofort" })).unwrap(), json!({ "write": "{\"cloud\":\"sofort\"}" }));
    assert_eq!(ask(&m, "setPriority", json!({ "raw": "{\"cloud\":\"sofort\"}", "kind": "cloud", "priority": "hintergrund" })).unwrap(), json!({ "write": null }));
}

#[test]
fn a_cap_is_a_whole_number_above_zero_or_none() {
    let m = core();
    for raw in ["0", "-1", "1e400", "-Infinity", "Infinity", "NaN", "abc", "", "1 2"] {
        assert_eq!(ask(&m, "rate", json!({ "raw": raw })).unwrap(), Value::Null, "{raw}");
    }
    assert_eq!(ask(&m, "rate", json!({ "raw": "1.9" })).unwrap(), json!(1));
    // below one byte the web rounds down to 0 — the buckets read 0 as no cap, as before.
    assert_eq!(ask(&m, "rate", json!({ "raw": "0.9" })).unwrap(), json!(0));
    for (set, write) in [(json!(0), Value::Null), (json!(-5), Value::Null), (Value::Null, Value::Null), (json!(0.5), json!("0")), (json!(1e21), json!("1e+21")), (json!(2048.9), json!("2048"))] {
        assert_eq!(ask(&m, "setRate", json!({ "bytesPerSec": set })).unwrap(), json!({ "write": write }), "{set}");
    }
}

#[test]
fn a_class_steps_back_only_for_more_important_ones() {
    let m = core();
    for rank in 0..3 {
        // its own rank busy, and every rank below: never a reason to wait.
        let mut active = [0, 0, 0];
        for (r, slot) in active.iter_mut().enumerate() {
            if r >= rank {
                *slot = 5;
            }
        }
        assert_eq!(ask(&m, "higher", json!({ "rank": rank, "active": active })).unwrap(), json!(false), "{rank}");
        for above in 0..rank {
            let mut busy = [0, 0, 0];
            busy[above] = 1;
            assert_eq!(ask(&m, "higher", json!({ "rank": rank, "active": busy })).unwrap(), json!(true), "{rank} {above}");
        }
    }
    // entering books the class's rank; leaving wakes only when the rank empties.
    assert_eq!(ask(&m, "enter", json!({ "priority": "normal", "active": [0, 1, 0] })).unwrap(), json!({ "rank": 1, "active": [0, 2, 0] }));
    assert_eq!(ask(&m, "leave", json!({ "rank": 1, "active": [0, 2, 0] })).unwrap(), json!({ "active": [0, 1, 0], "wake": false }));
    assert_eq!(ask(&m, "leave", json!({ "rank": 1, "active": [0, 1, 0] })).unwrap(), json!({ "active": [0, 0, 0], "wake": true }));
}

#[test]
fn no_piece_starves_and_no_nap_is_long() {
    let m = core();
    let now = 1_000_000;
    let until = ask(&m, "deadline", json!({ "now": now })).unwrap();
    assert_eq!(until, json!(now + 10_000));
    let mut t = now;
    let mut naps = 0;
    while let Some(ms) = ask(&m, "nap", json!({ "until": until, "now": t })).unwrap().as_f64() {
        assert!(ms > 0.0 && ms <= 250.0, "{ms}");
        t += ms as i64;
        naps += 1;
        assert!(naps <= 40, "a piece napped past its ten seconds");
    }
    assert_eq!(t, now + 10_000);
    assert_eq!(ask(&m, "nap", json!({ "until": until, "now": now + 9_900 })).unwrap(), json!(100));
    assert_eq!(ask(&m, "nap", json!({ "until": until, "now": now + 20_000 })).unwrap(), Value::Null);
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("higher", json!({ "rank": 3, "active": [0, 0, 0] })),
        ("higher", json!({ "rank": -1, "active": [0, 0, 0] })),
        ("higher", json!({ "rank": 0.5, "active": [0, 0, 0] })),
        ("higher", json!({ "rank": 1, "active": [0, 0] })),
        ("higher", json!({ "rank": 1, "active": [0, 0, 0, 0] })),
        ("higher", json!({ "rank": 1, "active": ["1", 0, 0] })),
        ("leave", json!({ "rank": "1", "active": [0, 1, 0] })),
        ("enter", json!({ "priority": "urgent", "active": [0, 0, 0] })),
        ("enter", json!({ "priority": null, "active": [0, 0, 0] })),
        ("rank", json!({ "priority": "Sofort" })),
        ("priority", json!({ "raw": 5, "kind": "kreis" })),
        ("priority", json!({ "raw": null })),
        ("setPriority", json!({ "raw": null, "kind": "kreis", "priority": 1 })),
        ("setRate", json!({ "bytesPerSec": "1000" })),
        ("nap", json!({ "until": "soon", "now": 1 })),
        ("deadline", json!({})),
        ("open", json!({})),
    ] {
        assert!(ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "transfergate": { "q": "rate" } })).is_err());
    assert!(m.query(Card::App, json!({ "transfergate": { "q": "rate", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "transfergate": { "q": "rate", "a": "{}", "extra": 1 } })).is_err());
}
