//! Attacks on the missing-media state (4933e, card App part `retrieval`):
//! a browser that claims a reachable holder, a transport that is not running
//! but names holders, a device that reports nothing offered for fetching,
//! this device counted as another one, names that only look blank, and broken
//! questions — the core never promises „Original laden" without a reachable
//! reporting device, never says „nirgends" while another device exists, and
//! refuses what it cannot read without panicking.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "retrieval": { "q": "state", "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn state(m: &AppModel, a: Value) -> Value {
    let r = ask(m, a).unwrap();
    assert!(r.get("need").is_none(), "still needs {r}");
    r["state"].clone()
}

#[test]
fn the_browser_never_offers_to_fetch() {
    let m = core();
    let roster = json!([{ "deviceId": "me" }, { "deviceId": "a", "name": "Laptop" }]);
    // the transport's facts given anyway change nothing: only the app can fetch.
    let s = state(&m, json!({ "app": false, "holders": ["a"], "roster": roster, "me": "me", "running": true, "reachable": ["a"], "ownReachable": true }));
    assert_eq!(s, json!({ "kind": "app-only", "holders": [{ "deviceId": "a", "name": "Laptop" }] }));
    let s = state(&m, json!({ "app": false, "holders": [], "roster": roster, "me": "me", "running": true, "ownReachable": true }));
    assert_eq!(s, json!({ "kind": "app-only", "holders": [] }));
}

#[test]
fn fetching_needs_a_running_transport_that_reaches_a_holder() {
    let m = core();
    let roster = json!([{ "deviceId": "me" }, { "deviceId": "a" }]);
    // not running: whatever it would name is not asked and not believed.
    assert_eq!(state(&m, json!({ "app": true, "holders": ["a"], "roster": roster, "me": "me", "running": false, "reachable": ["a"] }))["kind"], json!("unreachable"));
    // running but reaching none.
    assert_eq!(state(&m, json!({ "app": true, "holders": ["a"], "roster": roster, "me": "me", "running": true, "reachable": [] }))["kind"], json!("unreachable"));
    // the transport is asked before anything is promised.
    assert_eq!(ask(&m, json!({ "app": true, "holders": ["a"], "roster": roster, "me": "me" })).unwrap(), json!({ "need": "running" }));
    assert_eq!(ask(&m, json!({ "app": true, "holders": ["a"], "roster": roster, "me": "me", "running": true })).unwrap(), json!({ "need": "reachable" }));
    // no one reporting: never „reachable", at most a round of asking.
    let s = state(&m, json!({ "app": true, "holders": [], "roster": roster, "me": "me", "running": true, "reachable": ["a"], "ownReachable": true }));
    assert_eq!(s, json!({ "kind": "ask" }));
}

#[test]
fn nowhere_only_without_another_device() {
    let m = core();
    // this device alone, by id, is no other device.
    let alone = json!([{ "deviceId": "me", "name": "Ich" }]);
    assert_eq!(state(&m, json!({ "app": true, "holders": [], "roster": alone, "me": "me", "running": false }))["kind"], json!("none"));
    // another device, offline: never „none".
    let two = json!([{ "deviceId": "me" }, { "deviceId": "b" }]);
    assert_eq!(state(&m, json!({ "app": true, "holders": [], "roster": two, "me": "me", "running": true, "ownReachable": false }))["kind"], json!("others-offline"));
    // without an identity every listed device counts as another.
    assert_eq!(state(&m, json!({ "app": true, "holders": [], "roster": alone, "me": null, "running": false }))["kind"], json!("others-offline"));
    // an entry without id is this device only when this device has no id either.
    let no_id = json!([{ "name": "x" }]);
    assert_eq!(state(&m, json!({ "app": false, "holders": [], "roster": no_id, "me": null }))["kind"], json!("none"));
    assert_eq!(state(&m, json!({ "app": false, "holders": [], "roster": no_id, "me": "me" }))["kind"], json!("app-only"));
}

#[test]
fn names_are_trimmed_as_javascript_trims() {
    let m = core();
    let roster = json!([
        { "deviceId": "a", "name": "\u{feff}\u{a0} Laptop\u{2028}" },
        { "deviceId": "b", "name": "\u{200b}" },
        { "deviceId": "c", "name": " \u{3000}\t" },
        { "deviceId": "a", "name": "Zweites" },
    ]);
    let s = state(&m, json!({ "app": false, "holders": ["a", "b", "c", "z"], "roster": roster, "me": null }));
    assert_eq!(s["holders"], json!([
        { "deviceId": "a", "name": "Laptop" },
        { "deviceId": "b", "name": "\u{200b}" },
        { "deviceId": "c", "name": null },
        { "deviceId": "z", "name": null },
    ]));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    let roster = json!([]);
    for a in [
        json!({}),
        json!({ "app": "yes", "holders": [], "roster": roster }),
        json!({ "app": true, "holders": "a", "roster": roster }),
        json!({ "app": true, "holders": [1], "roster": roster }),
        json!({ "app": true, "holders": [], "roster": {} }),
        json!({ "app": true, "holders": [], "roster": ["a"] }),
        json!({ "app": true, "holders": [], "roster": [{ "deviceId": 1 }] }),
        json!({ "app": true, "holders": [], "roster": [{ "deviceId": "a", "name": 7 }] }),
        json!({ "app": true, "holders": [], "roster": roster, "me": 1 }),
        json!({ "app": true, "holders": [], "roster": roster, "running": "no" }),
        json!({ "app": true, "holders": ["a"], "roster": roster, "running": true, "reachable": [null] }),
    ] {
        assert!(ask(&m, a.clone()).is_err(), "{a}");
    }
    assert!(m.query(Card::App, json!({ "retrieval": { "q": "fetch", "a": "{}" } })).is_err());
    assert!(m.query(Card::App, json!({ "retrieval": { "q": "state", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "retrieval": { "q": "state", "a": "{" } })).is_err());
    assert!(m.query(Card::App, json!({ "retrieval": { "q": "state" } })).is_err());
}
