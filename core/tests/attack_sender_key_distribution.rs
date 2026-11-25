//! Attacks on sending and rotating sender keys (4930h,
//! `core/src/cards/app/sender_key_dist.rs`). A channel key reaches exactly
//! the devices of the members who read the channel now: a member kept out by
//! name or by role gets none on any device (foreign); this device never sends
//! to itself and a node takes its own way (forged target); a key that went to
//! a device which no longer reads rotates, while an old key without a list
//! takes the readers as its list and rotates nothing (replayed); a reader who
//! dropped out between before and after makes the channel rotate, a new
//! channel takes nobody's access; the reader watch takes only houses with an
//! id and channels with a text id; long rosters read in bounded time.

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
    m.query(Card::App, json!({ "skdist": { "q": q, "a": a.to_string() } })).unwrap()
}

fn members() -> Value {
    json!([
        { "deviceId": "ME", "role": "founder" },
        { "deviceId": "B", "role": "member", "memberDevices": { "devices": [{ "deviceId": "B" }, { "deviceId": "B2" }] } },
        { "deviceId": "G", "role": "guest" }
    ])
}

#[test]
fn only_the_devices_of_readers_get_a_key() {
    let m = core();
    let r = ask(&m, "readers", json!({ "channel": { "id": "c", "readRoles": ["member", "founder"] }, "members": members(), "nodes": ["node-AAAAAAAAAAAA"] }));
    assert_eq!(r, json!(["ME", "B", "B2", "node-AAAAAAAAAAAA"]));
    let ex = ask(&m, "readers", json!({ "channel": { "id": "c", "public": true, "excludedMemberIds": ["B"] }, "members": members() }));
    assert_eq!(ex, json!(["ME", "G"]), "kept out by name on every device");
    let split = ask(&m, "split", json!({ "memberIds": ["ME", "B", "node-AAAAAAAAAAAA", "node-x"], "me": "ME" }));
    assert_eq!(split, json!({ "nodes": ["node-AAAAAAAAAAAA"], "recipients": ["B", "node-x"] }), "never this device; only a real node id goes the node's way");
}

#[test]
fn a_left_holder_rotates_an_old_key_does_not() {
    let m = core();
    let ch = json!({ "id": "c", "isGlobal": true });
    let plan = |own: Value| ask(&m, "plan", json!({ "members": members(), "me": "ME", "channel": ch, "nodes": [], "rotate": false, "onlyLeft": true, "own": own }));
    assert_eq!(plan(json!({ "keyBase64": "K", "sharedWith": ["B", "X-LEFT"] }))["action"], json!("rotate"));
    assert_eq!(plan(json!({ "keyBase64": "K", "sharedWith": ["B", "B2"] }))["action"], json!("none"));
    let old = plan(json!({ "keyBase64": "K" }));
    assert_eq!(old["action"], json!("none"));
    assert_eq!(old["note"], json!(["B", "B2", "G"]), "the readers but this device become the list");
    let outsider = ask(&m, "plan", json!({ "members": members(), "me": "X", "channel": ch, "nodes": [], "rotate": true, "own": null }));
    assert_eq!(outsider["action"], json!("skip"), "a device that is no member originates nothing");
}

#[test]
fn a_dropped_reader_makes_the_channel_rotate() {
    let m = core();
    let channels = json!([{ "id": "a", "isGlobal": true }, { "id": "m", "readRoles": ["member", "founder"] }]);
    let demoted = json!([{ "deviceId": "ME", "role": "founder" }, { "deviceId": "B", "role": "guest", "memberDevices": { "devices": [{ "deviceId": "B" }, { "deviceId": "B2" }] } }, { "deviceId": "G", "role": "guest" }]);
    assert_eq!(ask(&m, "revoked", json!({ "before": { "channels": channels, "members": members() }, "after": { "channels": channels, "members": demoted } })), json!([1]));
    assert_eq!(ask(&m, "revoked", json!({ "before": { "channels": channels, "members": members() }, "after": { "channels": [{ "id": "new", "readRoles": [] }], "members": members() } })), json!([]), "a new channel takes nobody's access");
}

#[test]
fn the_watch_takes_only_real_houses_and_channels() {
    let m = core();
    let text = json!([{ "id": "h", "channels": [{ "id": "c" }, { "id": 5 }, { "id": "" }], "rooms": [{ "channels": [{ "id": "r" }] }, null] }, { "channels": [{ "id": "x" }] }, null]).to_string();
    let w = ask(&m, "watch", json!({ "text": text }));
    assert_eq!(w.as_array().unwrap().len(), 1);
    assert_eq!(w[0]["channels"], json!([{ "id": "c" }, { "id": "r" }]));
    assert_eq!(ask(&m, "watch", json!({ "text": "{broken" })), json!([]));
}

#[test]
fn long_rosters_in_bounded_time() {
    let m = core();
    let roster: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("D{i}"), "role": "member", "memberDevices": { "devices": [{ "deviceId": format!("D{i}b") }] } })).collect();
    let t = Instant::now();
    let r = ask(&m, "readers", json!({ "channel": { "id": "c", "isGlobal": true }, "members": roster }));
    assert_eq!(r.as_array().unwrap().len(), 40_000);
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}
