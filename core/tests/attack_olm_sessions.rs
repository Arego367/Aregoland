//! Attacks on the rules around the 1:1 Olm sessions (4930c,
//! `core/src/cards/app/olm_rules.rs`). Whoever sends a first, pre-key message
//! names an identity key in it; the rules decide whether a session opens on
//! it. So a key never stands in for the account-signed bundle (forged), a
//! grant never beats a bundle or a bound key (foreign), a key changed on the
//! bundle always drops the old sessions before it binds (re-anchor), the
//! repair gate is held neither by a clock gone back nor by another identity
//! or peer (replayed timing), and long or odd input reads in bounded time
//! without new meaning (over-long).

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "olm": { "q": q, "a": a.to_string() } })).unwrap()
}

fn note(m: &mut AppModel, a: Value) {
    m.act(Card::App, json!({ "olm": { "op": "peerOpened", "a": a.to_string() } })).unwrap();
}

#[test]
fn a_forged_key_never_stands_in_for_the_bundle() {
    let m = core();
    for (key, bundle, bound, grant) in [("M", "A", Value::Null, true), ("M", "A", json!("M"), true), ("M", "A", json!("A"), false), ("", "A", Value::Null, true)] {
        assert_eq!(ask(&m, "trust", json!({ "key": key, "bundleKey": bundle, "bound": bound, "firstUse": grant })), json!(false), "{key} against bundle {bundle}");
    }
    assert_eq!(ask(&m, "trust", json!({ "key": "A", "bundleKey": "A", "bound": "M", "firstUse": false })), json!(true), "a new bundle re-anchors");
}

#[test]
fn a_grant_never_beats_a_bound_key() {
    let m = core();
    assert_eq!(ask(&m, "trust", json!({ "key": "M", "bundleKey": null, "bound": "A", "firstUse": true })), json!(false));
    assert_eq!(ask(&m, "trust", json!({ "key": "M", "bundleKey": null, "bound": null })), json!(false), "no grant, no key: refused");
    assert_eq!(ask(&m, "trust", json!({ "key": "M", "bundleKey": "", "bound": "", "firstUse": true })), json!(true), "empty keys are none: only the grant");
}

#[test]
fn another_key_always_drops_the_old_sessions() {
    let m = core();
    assert_eq!(ask(&m, "anchor", json!({ "before": "A", "key": "B" })), json!("rebind"));
    assert_eq!(ask(&m, "anchor", json!({ "before": "A", "key": "A" })), json!("same"));
    assert_eq!(ask(&m, "anchor", json!({ "before": null, "key": "A" })), json!("bind"));
    assert_eq!(ask(&m, "anchor", json!({ "before": "A", "key": "a" })), json!("rebind"), "keys compare exactly");
}

#[test]
fn the_repair_gate_is_not_held_by_a_forged_clock_or_another_peer() {
    let mut m = core();
    note(&mut m, json!({ "id": null, "peer": "AC-1", "now": 10_000 }));
    for (id, peer, now) in [(json!(null), "AC-1", 9_999.0), (json!(null), "AC-1", 70_000.0), (json!("house"), "AC-1", 10_001.0), (json!(null), "AC-2", 10_001.0), (json!(null), "AC-1\u{0}", 10_001.0), (json!(null), "AC-1", f64::MAX)] {
        assert_eq!(ask(&m, "repair", json!({ "id": id, "peer": peer, "now": now })), json!("fresh"), "{id} {peer} {now}");
    }
    assert_eq!(ask(&m, "repair", json!({ "id": null, "peer": "AC-1", "now": 69_999 })), json!("keep"));
    m.act(Card::App, json!({ "olm": { "op": "repairReset", "a": "{}" } })).unwrap();
    assert_eq!(ask(&m, "repair", json!({ "id": null, "peer": "AC-1", "now": 10_001 })), json!("fresh"), "a reset forgets");
}

#[test]
fn only_a_stale_key_reads_as_stale() {
    let m = core();
    assert_eq!(ask(&m, "inboundError", json!({ "text": "The pre-key message contained an unknown ONE-TIME KEY: x" })), json!("stale"));
    for other in ["one time key", "one-time", "bad mac", "", "ｏne-time key"] {
        assert_eq!(ask(&m, "inboundError", json!({ "text": other })), json!("other"), "{other}");
    }
    for (t, want) in [(json!(0), "prekey"), (json!(1), "normal"), (json!(2), "bad"), (json!("1"), "bad"), (json!(null), "bad"), (json!(-0.0), "prekey")] {
        assert_eq!(ask(&m, "kind", json!({ "type": t })), json!(want), "{t}");
    }
}

#[test]
fn long_input_reads_in_bounded_time() {
    let m = core();
    let long = "x".repeat(300_000);
    let t = Instant::now();
    assert_eq!(ask(&m, "inboundError", json!({ "text": format!("{long}one-time key") })), json!("stale"));
    assert_eq!(ask(&m, "trust", json!({ "key": long, "bundleKey": format!("{long}y"), "bound": null, "firstUse": true })), json!(false));
    assert_eq!(ask(&m, "isText", json!({ "m": { "t": "olm", "type": 1, "body": long } })), json!(true));
    assert!(t.elapsed() < Duration::from_secs(3), "took {:?}", t.elapsed());
}
