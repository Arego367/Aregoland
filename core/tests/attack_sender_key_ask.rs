//! Attacks on the sender-key ask (4930f, `core/src/cards/app/sender_key_ask.rs`).
//! An ask makes the author hand its channel key to the asker, so: the asker is
//! the envelope's authenticated sender and must read the channel now — naming
//! a channel or another house makes nobody a reader (forged); a key once
//! answered is not answered again faster than 10 s, and a flood of askers is
//! capped at 30 a minute (flood); the asker's pacer never asks a stranger and
//! never faster than its gaps, even under a clock set back (replayed); odd
//! shapes are dropped, long ones read in bounded time (over-long).

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Core(AppModel);

impl Core {
    fn new() -> Core {
        Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }))
    }
    fn ask(&self, q: &str, a: Value) -> Value {
        self.0.query(Card::App, json!({ "skask": { "q": q, "a": a.to_string() } })).unwrap()
    }
    fn act(&mut self, op: &str, a: Value) -> Value {
        self.0.act(Card::App, json!({ "skask": { "op": op, "a": a.to_string() } })).unwrap()
    }
}

fn house() -> Value {
    json!({ "id": "h", "founderId": "F", "members": [
        { "deviceId": "F", "role": "founder" }, { "deviceId": "M", "role": "member" }, { "deviceId": "G", "role": "guest" }
    ], "channels": [{ "id": "secret", "readRoles": ["founder"] }, { "id": "open", "public": true, "excludedMemberIds": ["M"] }], "rooms": [] })
}

fn ask(ch: &str, space: &str) -> Value {
    json!({ "kind": "sender-key-ask", "v": 1, "space_id": space, "channel_id": ch })
}

#[test]
fn naming_a_channel_makes_nobody_a_reader() {
    let c = Core::new();
    let verdict = |payload: Value, envelope: &str, asker: &str| c.ask("answer", json!({ "payload": payload, "envelope": envelope, "asker": asker, "me": "F", "space": house() }))["verdict"].clone();
    assert_eq!(verdict(ask("secret", "h"), "h", "M"), json!("not-reader"));
    assert_eq!(verdict(ask("open", "h"), "h", "M"), json!("not-reader"), "kept out by name");
    assert_eq!(verdict(ask("secret", "other"), "h", "F"), json!("wrong-space"));
    assert_eq!(verdict(ask("open", "h"), "h", "X"), json!("not-member"), "a stranger");
    assert_eq!(verdict(ask("open", "h"), "h", "aregoland"), json!("not-member"));
    assert_eq!(verdict(ask("open", "h"), "h", "F"), json!("not-member"), "this device itself");
    let mut extra = ask("open", "h");
    extra["memberIds"] = json!(["X"]);
    assert_eq!(verdict(extra, "h", "G"), json!("malformed"), "an ask with more in it is no ask");
}

#[test]
fn a_flood_of_answers_is_capped() {
    let mut c = Core::new();
    let g = c.act("limiterNew", json!({}));
    let allowed = (0..1000).filter(|i| c.act("limiterAllow", json!({ "g": g, "asker": format!("A{i}"), "channel": "ch", "now": 5_000 + i })) == json!(true)).count();
    assert_eq!(allowed, 30);
    let g2 = c.act("limiterNew", json!({}));
    assert_eq!(c.act("limiterAllow", json!({ "g": g2, "asker": "A", "channel": "ch", "now": 100_000 })), json!(true));
    assert_eq!(c.act("limiterAllow", json!({ "g": g2, "asker": "A", "channel": "ch", "now": 50_000 })), json!(false), "a clock set back does not answer again");
}

#[test]
fn the_pacer_never_asks_strangers_or_faster() {
    let mut c = Core::new();
    let g = c.act("pacerNew", json!({}));
    let members = json!([{ "deviceId": "ME" }, { "deviceId": "A" }]);
    let scan = |c: &mut Core, now: i64| c.act("scan", json!({ "g": g, "members": members, "authors": ["A", "X", "ME", "aregoland"], "me": "ME", "channel": "ch", "spaceId": "h", "now": now }));
    assert_eq!(scan(&mut c, 1_000_000)["send"], json!(["A"]));
    assert_eq!(scan(&mut c, 1_000_001)["send"], json!([]), "not again at once");
    assert_eq!(scan(&mut c, 900_000)["send"], json!([]), "a clock set back waits");
    assert_eq!(scan(&mut c, 1_015_000)["send"], json!(["A"]));
}

#[test]
fn long_input_in_bounded_time() {
    let mut c = Core::new();
    let g = c.act("pacerNew", json!({}));
    let members: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("D{i}") })).collect();
    let authors: Vec<String> = (0..20_000).map(|i| format!("D{i}")).collect();
    let t = Instant::now();
    let out = c.act("scan", json!({ "g": g, "members": members, "authors": authors, "me": "D0", "channel": "ch", "spaceId": "h", "now": 1 }));
    assert_eq!(out["send"].as_array().unwrap().len(), 16, "at most 16 per scan");
    assert_eq!(c.ask("parse", json!({ "payload": ask(&"x".repeat(100_000), "h") })), Value::Null);
    assert!(t.elapsed() < Duration::from_secs(30), "took {:?}", t.elapsed());
}
