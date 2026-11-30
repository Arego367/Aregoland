//! Attacks on how far this app is behind the live one (4928i, card App part
//! `version`). A stored override of a few milliseconds tries to make every
//! new release block the app at once; a first sight from the future tries to
//! hold the block off for ever; a server naming an old build, or a deadline
//! for a build below the installed one, tries to force a native update; an
//! own build that is unknown tries to be called behind; a stream of live
//! releases tries to restart the clock for ever (5216). None of that may count.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::families;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000;
const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn rig() -> (AppModel, Arc<MemoryStore>, Arc<AtomicI64>) {
    let s = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    (AppModel::new(Context { store: s.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) }), s, now)
}

fn drift(m: &mut AppModel, over: Value) -> Value {
    drift_to(m, B, over)
}

fn drift_to(m: &mut AppModel, live: &str, over: Value) -> Value {
    m.act(Card::App, json!({ "version": { "op": "drift", "local": A, "server": live, "override": over } })).unwrap()
}

#[test]
fn a_tiny_override_blocks_nothing_at_once() {
    let (mut m, _, now) = rig();
    for over in ["1", "59999", "0", "-86400000", "abc", ""] {
        let d = drift(&mut m, json!(over));
        assert_eq!(d["hardAfterMs"], json!(86_400_000), "{over}");
        now.fetch_add(1, Ordering::SeqCst);
        assert_eq!(drift(&mut m, json!(over))["state"], "soft", "{over}");
    }
}

#[test]
fn a_first_sight_from_the_future_does_not_hold_the_block_off() {
    let (mut m, s, now) = rig();
    let key = families::VERSION_DRIFT_SINCE_.key(A);
    s.put(&key, (NOW + 365 * 86_400_000).to_string().as_bytes()).unwrap();
    let d = drift(&mut m, Value::Null);
    assert_eq!(d["driftSince"], json!(NOW), "taken as now");
    now.store(NOW + 86_400_000, Ordering::SeqCst);
    assert_eq!(drift(&mut m, Value::Null)["state"], "hard");
}

#[test]
fn no_old_build_and_no_low_deadline_forces_a_native_update() {
    let (m, _, _) = rig();
    let ask = |q: Value| m.query(Card::App, json!({ "version": q })).unwrap();
    let past = NOW - 86_400_000;
    for (local, latest, code) in [(700, 690, 695), (700, 700, 700), (700, 710, 690), (700, 710, 700)] {
        let st = ask(json!({ "q": "native", "local": local, "latest": latest, "hardAt": past, "hardCode": code, "now": NOW }));
        assert_ne!(st, json!("hard"), "{local} {latest} {code}");
    }
    // Not Android, or no number build: never a native state.
    for shell in [json!({ "platform": "ios", "versionCode": 1 }), json!({ "platform": "android", "versionCode": "1" }), Value::Null] {
        let st = ask(json!({ "q": "shellNative", "shell": shell, "latest": 999, "hardAt": past, "hardCode": 999 }));
        assert_eq!(st["state"], "ok", "{shell}");
    }
}

#[test]
fn an_unknown_own_build_is_never_called_behind() {
    let (m, _, _) = rig();
    let line = m.query(Card::App, json!({ "version": { "q": "webPart", "shellLine": "App-Stand: Web-App (aktualisiert sich selbst)", "local": "unknown", "server": B, "ready": true } })).unwrap();
    assert_eq!(line, json!("App-Stand: Web-App (aktualisiert sich selbst)"));
}

/// 5216 (#286): live moved on four times in two days and the per-pair clock
/// began again each time — the block never came for a bundle days behind.
#[test]
fn new_live_releases_do_not_restart_the_clock() {
    let (mut m, _, now) = rig();
    assert_eq!(drift_to(&mut m, B, Value::Null)["driftSince"], json!(NOW));
    for (i, live) in ["c", "d", "e"].iter().enumerate() {
        now.store(NOW + (i as i64 + 1) * 6 * 3_600_000, Ordering::SeqCst);
        let d = drift_to(&mut m, &live.repeat(40), Value::Null);
        assert_eq!(d["driftSince"], json!(NOW), "{live}: first sight kept");
        assert_eq!(d["state"], "soft", "{live}");
    }
    now.store(NOW + 86_400_000, Ordering::SeqCst);
    assert_eq!(drift_to(&mut m, &"f".repeat(40), Value::Null)["state"], "hard");
}

/// 5317 (from 5294f): a Mac on a build landed after live read „Web-Teil
/// VERALTET" — the line compared only „not equal". A running commit newer than
/// live's (or as old) keeps the shell line; an older one still warns; a missing,
/// zero or broken time on either side falls back to the warning as before.
#[test]
fn a_build_ahead_of_live_is_not_called_behind() {
    let (m, _, _) = rig();
    let shell = "App-Stand: Web-App (aktualisiert sich selbst)";
    let web = |at: Value, live_at: Value| m.query(Card::App, json!({ "version": { "q": "webPart", "shellLine": shell, "local": A, "server": B, "ready": false, "localAt": at, "serverAt": live_at } })).unwrap();
    assert_eq!(web(json!(NOW + 1), json!(NOW)), json!(shell), "ahead");
    assert_eq!(web(json!(NOW), json!(NOW)), json!(shell), "same time");
    let behind = web(json!(NOW - 1), json!(NOW));
    assert!(behind.as_str().unwrap().starts_with("⚠ Web-Teil VERALTET"), "behind: {behind}");
    for (at, live_at) in [(Value::Null, json!(NOW)), (json!(NOW + 1), Value::Null), (json!(0), json!(-5)), (json!(NOW + 1), json!(0)), (json!("x"), json!(NOW))] {
        let l = web(at.clone(), live_at.clone());
        assert!(l.as_str().unwrap().starts_with("⚠ Web-Teil VERALTET"), "{at} {live_at}: {l}");
    }
    let line = m.query(Card::App, json!({ "version": { "q": "line", "shell": null, "pc": null, "apple": false, "latest": null, "local": A, "server": B, "ready": false, "localAt": NOW + 1, "serverAt": NOW } })).unwrap();
    assert_eq!(line, json!(shell), "line ahead");
}
