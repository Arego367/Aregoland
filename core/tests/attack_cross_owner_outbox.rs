//! Attacks on the cross-owner outbox (3835cb, card 10 10.51): what a device
//! that is no member, a sender over its quota, a replayed delivery and a
//! sender that sends more than it announced get from the core.
//!
//! The way is device to device: whoever has a session can offer. The core
//! answers only a member of a house both devices share (the web names that
//! fact, card 6's roster); everything else gets no answer at all, so a
//! stranger cannot even learn whether a delivery id was stored here.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000;
const MIB: f64 = 1024.0 * 1024.0;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Cloud, json!({ "crossOwnerOutbox": a })).unwrap()
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "crossOwnerOutbox": q })).unwrap()
    }
    fn offer(&mut self, id: &str, bytes: f64, sender: &str, facts: Value) -> Value {
        let msg = json!({
            "kind": "cross-owner-delivery", "space_id": "sp-1", "deliveryId": id, "op": "offer", "sourceSpaceFileId": "f-1",
            "encName": "enc:pw1:x", "encSourceSpaceName": "enc:pw1:h", "mimeType": "application/pdf", "plaintextSize": 1, "totalBytes": bytes,
        });
        self.act(json!({ "op": "offer", "msg": msg.to_string(), "sender": sender, "facts": facts }))
    }
    fn quota(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_CROSS_OWNER_QUOTA).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

fn member() -> Value {
    json!({ "shares": true, "hasCloud": true, "running": null, "fromSender": 0, "total": 0 })
}

fn stranger() -> Value {
    json!({ "shares": false, "hasCloud": true, "running": null, "fromSender": 0, "total": 0 })
}

#[test]
fn a_device_that_is_no_member_gets_no_answer_and_books_nothing() {
    let mut r = Rig::new();
    assert_eq!(r.offer("d1", 10.0, "AC-DEV-X", stranger()), Value::Null);
    assert_eq!(r.quota(), None, "a stranger's offer booked quota");
    // Nor for a delivery stored here: no `ack` tells it the copy exists.
    r.act(json!({ "op": "markReceived", "id": "d2" }));
    assert_eq!(r.offer("d2", 10.0, "AC-DEV-X", stranger()), Value::Null);
    // A member's offer of the same shape is taken.
    assert_eq!(r.offer("d3", 10.0, "AC-DEV-H", member()), json!("accept"));
}

#[test]
fn a_sender_over_its_quota_is_refused() {
    let mut r = Rig::new();
    for i in 0..50 {
        assert_eq!(r.offer(&format!("q{i}"), 1.0, "AC-DEV-H", member()), json!("accept"));
    }
    assert_eq!(r.offer("q50", 1.0, "AC-DEV-H", member()), json!("quota"), "the 51st file of a day");
    // Another sender has its own.
    assert_eq!(r.offer("q51", 1.0, "AC-DEV-K", member()), json!("accept"));

    let mut r = Rig::new();
    for i in 0..5 {
        assert_eq!(r.offer(&format!("b{i}"), 100.0 * MIB, "AC-DEV-H", member()), json!("accept"));
    }
    assert_eq!(r.offer("b5", 1.0, "AC-DEV-H", member()), json!("quota"), "a byte over 500 MiB");

    // Running transfers: two from one sender, three in all.
    let mut r = Rig::new();
    let busy = |from: u32, total: u32| json!({ "shares": true, "hasCloud": true, "running": null, "fromSender": from, "total": total });
    assert_eq!(r.offer("c1", 1.0, "AC-DEV-H", busy(2, 2)), json!("quota"));
    assert_eq!(r.offer("c1", 1.0, "AC-DEV-H", busy(0, 3)), json!("quota"));
    assert_eq!(r.quota(), None, "a refused offer booked quota");
}

#[test]
fn a_booked_delivery_cannot_grow_past_the_quota() {
    // 50 one-byte bookings, then each sent again at 100 MiB.
    let mut r = Rig::new();
    for i in 0..50 {
        r.offer(&format!("g{i}"), 1.0, "AC-DEV-H", member());
    }
    let mut taken = 0;
    for i in 0..50 {
        if r.offer(&format!("g{i}"), 100.0 * MIB, "AC-DEV-H", member()) == json!("accept") {
            taken += 1;
        }
    }
    assert_eq!(taken, 4, "only what fits into 500 MiB grows (4 × 100 MiB + 46 bytes)");
    // The same size again still counts once.
    assert_eq!(r.offer("g0", 100.0 * MIB, "AC-DEV-H", member()), json!("accept"));
    assert_eq!(r.offer("g0", 1.0, "AC-DEV-H", member()), json!("accept"));
}

#[test]
fn a_replayed_delivery_is_acknowledged_not_stored_again() {
    let mut r = Rig::new();
    r.act(json!({ "op": "markReceived", "id": "d1" }));
    assert_eq!(r.offer("d1", 10.0, "AC-DEV-H", member()), json!("ack"));
    assert_eq!(r.quota(), None, "a replay booked quota");
    // Not even a full quota or a missing cloud keeps the ack back: the copy is here.
    let full = json!({ "shares": true, "hasCloud": false, "running": null, "fromSender": 9, "total": 9 });
    assert_eq!(r.offer("d1", 10.0, "AC-DEV-H", full), json!("ack"));
}

#[test]
fn a_transfer_another_device_runs_is_not_taken_over() {
    let mut r = Rig::new();
    let theirs = json!({ "shares": true, "hasCloud": true, "running": "AC-DEV-H", "fromSender": 0, "total": 1 });
    assert_eq!(r.offer("d1", 10.0, "AC-DEV-Y", theirs), Value::Null);
}

#[test]
fn more_than_announced_and_oversized_parts_are_refused() {
    let r = Rig::new();
    let fits = |rec: f64, prev: f64, len: f64, total: f64| r.ask(json!({ "q": "fits", "received": rec, "prev": prev, "len": len, "total": total }));
    assert_eq!(fits(90.0, 0.0, 11.0, 100.0), json!(false));
    // Sending a chunk again in a larger size counts the new size, not both.
    assert_eq!(fits(100.0, 10.0, 11.0, 100.0), json!(false));
    assert_eq!(fits(100.0, 10.0, 10.0, 100.0), json!(true));
    let chunk = |seq: Value, chars: Value| r.ask(json!({ "q": "chunk", "seq": seq, "chars": chars }));
    assert_eq!(chunk(json!(402), json!(1)), json!(false), "more chunks than a 100 MiB blob has");
    assert_eq!(chunk(json!(-1), json!(1)), json!(false));
    assert_eq!(chunk(json!(0), json!(349_533)), json!(false), "a chunk larger than 256 KiB");
    let too_big = 100.0 * MIB + 1025.0;
    let mut r = Rig::new();
    assert_eq!(r.offer("d1", too_big, "AC-DEV-H", member()), json!("too_large"));
    assert_eq!(r.quota(), None);
}
