//! Attacks on the driver half of the account card's guardian relay part
//! (3900z): the sign-on frame is unauthenticated, the presence answer and
//! the device rosters come from outside — none of them may bend what a child
//! sends to its guardians, to whom, or whom it wakes: a sign-on for another
//! child, a replayed or flooded sign-on, an old presence, a timer of an older
//! send, a prune of a list that changed, a stranger's roster asking for
//! pulls, a wake asked for twice, malformed calls.

use std::sync::{Arc, atomic::{AtomicI64, Ordering}};

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(1_793_548_800_000));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let r = Rig { m: AppModel::new(cx), store, now };
    r.put(json!([
        { "key": "fsk_request", "payload": { "t": "fsk_request" }, "createdAt": 1, "relayId": "r1", "deliveredTo": [] },
        { "key": "space_join_request:s1", "payload": { "t": "space_join_request" }, "createdAt": 2, "relayId": "r2", "deliveredTo": [], "sealed": ["x"], "sealedFor": ["PHONE"] },
    ]));
    r
}

impl Rig {
    fn put(&self, v: Value) {
        self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, v.to_string().as_bytes()).unwrap();
    }
    fn items(&self) -> Value {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map_or(json!([]), |b| serde_json::from_slice(&b).unwrap())
    }
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianRelay": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).map_err(|e| e.to_string())
    }
    fn returned(&mut self, child: &str, pull: Option<&str>) -> Value {
        let mut msg = json!({ "child_id": child });
        if let Some(p) = pull {
            msg["pull_id"] = json!(p);
        }
        self.act(json!({ "op": "returned", "message": msg, "child": "KID" })).unwrap()
    }
    fn plan(&self, relay: &str, any_back: bool) -> Value {
        let item = self.items().as_array().unwrap().iter().find(|i| i["relayId"] == json!(relay)).unwrap().clone();
        self.ask(json!({ "q": "plan", "item": item.to_string(), "anyBack": any_back, "live": ["PHONE", "PC"], "current": ["PHONE", "PC"], "guardians": [{ "id": "PHONE", "devices": ["PHONE", "PC"] }] })).unwrap()
    }
}

#[test]
fn a_sign_on_serves_this_child_once_and_a_flood_is_one_run_per_gap() {
    let mut r = rig();
    assert!(r.returned("OTHER-KID", Some("p0")).is_null(), "another child's sign-on runs nothing");
    assert!(r.returned("", None).is_null());
    assert_eq!(r.returned("KID", Some("p1")), json!({ "run": true }));
    assert!(r.returned("KID", Some("p1")).is_null(), "the same sign-on replayed");
    // A flood of fresh sign-ons inside the gap: one trailing run, never more.
    assert_eq!(r.returned("KID", Some("p2"))["timer"], json!(2000));
    for n in 0..50 {
        assert!(r.returned("KID", Some(&format!("f{n}"))).is_null(), "folded into the armed run");
    }
    r.act(json!({ "op": "backFire" })).unwrap();
    r.now.fetch_add(2_001, Ordering::SeqCst);
    assert_eq!(r.returned("KID", None), json!({ "run": true }), "after the gap a sign-on runs again");
    // The memory of sign-ons rolls: an old one is served again (a double, never a loss).
    assert_eq!(r.returned("KID", Some("p1")), json!({ "timer": 2000 }), "p1 fell out of the 20 remembered");
}

#[test]
fn presence_is_a_snapshot_and_an_old_one_reaches_nobody() {
    let mut r = rig();
    r.act(json!({ "op": "presence", "online": ["PHONE", "PC"], "reconnected": false })).unwrap();
    assert_eq!(r.plan("r1", false)["reachable"], json!(["PHONE", "PC"]));
    // The next answer names only the PC: the phone this morning is not reachable tonight.
    r.act(json!({ "op": "presence", "online": ["PC", ""], "reconnected": false })).unwrap();
    assert_eq!(r.plan("r1", false)["reachable"], json!(["PC"]));
    // A device whose receipt may still come is not served again, unless a guardian is back.
    r.act(json!({ "op": "sent", "relayId": "r1", "devices": ["PC"] })).unwrap();
    assert_eq!(r.plan("r1", false)["reachable"], json!([]));
    assert_eq!(r.plan("r1", true)["reachable"], json!(["PHONE", "PC"]));
    // A sealed entry reaches only its frozen devices, whatever the presence says.
    assert_eq!(r.plan("r2", true)["reachable"], json!(["PHONE"]));
}

#[test]
fn a_timer_of_an_older_send_wakes_nobody() {
    let mut r = rig();
    let first = r.act(json!({ "op": "sent", "relayId": "r1", "devices": ["PHONE"] })).unwrap();
    r.now.fetch_add(5, Ordering::SeqCst);
    let _second = r.act(json!({ "op": "sent", "relayId": "r1", "devices": ["PHONE"] })).unwrap();
    // The first send's timer finds the device waiting on the second: nothing expires.
    assert_eq!(r.act(json!({ "op": "ackExpired", "relayId": "r1", "devices": ["PHONE"], "sentAt": first })).unwrap(), json!([]));
    // After a reconnect nothing is in flight: an old timer wakes nobody.
    r.act(json!({ "op": "presence", "online": [], "reconnected": true })).unwrap();
    let t = r.act(json!({ "op": "sent", "relayId": "r1", "devices": ["PC"] })).unwrap();
    r.act(json!({ "op": "presence", "online": [], "reconnected": true })).unwrap();
    assert_eq!(r.act(json!({ "op": "ackExpired", "relayId": "r1", "devices": ["PC"], "sentAt": t })).unwrap(), json!([]));
    // A state not held any more wakes nobody either.
    let u = r.act(json!({ "op": "sent", "relayId": "nope", "devices": ["PC"] })).unwrap();
    assert_eq!(r.act(json!({ "op": "ackExpired", "relayId": "nope", "devices": ["PC"], "sentAt": u })).unwrap(), json!([]));
}

#[test]
fn a_prune_of_a_list_that_changed_takes_nothing() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "pruneGone", "at": [0], "count": 5 })).is_err(), "counted against another list");
    assert_eq!(r.items().as_array().unwrap().len(), 2);
    // A guardianship flap (no guardian shown) never drops a child's report.
    assert!(r.act(json!({ "op": "pruneEnded", "current": [], "guardiansAny": false })).unwrap().is_null());
    assert_eq!(r.items().as_array().unwrap().len(), 2);
    // Only an entry none of whose frozen devices is a guardian device any more goes.
    let out = r.act(json!({ "op": "pruneEnded", "current": ["PC"], "guardiansAny": true })).unwrap();
    assert_eq!(out["gone"], json!(["r2"]));
}

#[test]
fn a_strangers_roster_asks_for_no_pull() {
    let r = rig();
    let ask = |owner: &str, added: Value, is_child: bool| r.ask(json!({ "q": "provenTargets", "child": "KID", "isChild": is_child, "guardians": ["PHONE"], "detail": { "contactDeviceId": owner, "added": added } })).unwrap();
    assert_eq!(ask("STRANGER", json!(["EVIL"]), true), json!([]));
    assert_eq!(ask("PHONE", json!(["PC"]), false), json!([]), "only a child account pulls");
    assert_eq!(ask("PHONE", json!(["PC", "KID", "", 5, null]), true), json!(["PC"]), "never itself, only texts");
    assert_eq!(ask("PHONE", json!("PC"), true), json!([]), "not a list");
}

#[test]
fn a_device_is_woken_once_per_entry_and_only_for_its_own() {
    let mut r = rig();
    assert_eq!(r.ask(json!({ "q": "unwoken", "device": "PC" })).unwrap(), json!(["r1"]), "the sealed entry is not for the PC");
    assert_eq!(r.ask(json!({ "q": "unwoken", "device": "PHONE" })).unwrap(), json!(["r1", "r2"]));
    r.act(json!({ "op": "markWoken", "relayIds": ["r1", "r2"], "device": "PHONE" })).unwrap();
    assert_eq!(r.ask(json!({ "q": "unwoken", "device": "PHONE" })).unwrap(), json!([]));
    assert!(r.act(json!({ "op": "markWoken", "relayIds": ["r1"], "device": "PHONE" })).unwrap().is_null(), "twice is nothing");
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.ask(json!({ "q": "plan", "item": "{kaputt", "anyBack": false, "live": [], "current": [], "guardians": [] })).is_err());
    assert!(r.act(json!({ "op": "presence", "online": "PHONE", "reconnected": false })).is_err());
    assert!(r.act(json!({ "op": "pruneGone", "at": ["0"], "count": 2 })).is_err());
    assert!(r.act(json!({ "op": "sent", "relayId": 5, "devices": [] })).is_err());
    let profile = r.ask(json!({ "q": "profileEdit", "child": "KID", "nickname": "😀".repeat(40) })).unwrap();
    let nick: Value = serde_json::from_str(profile["payload"].as_str().unwrap()).unwrap();
    assert_eq!(nick["nickname"].as_str().unwrap().encode_utf16().count(), 64, "a name is cut at 64 units, a pair may split as before");
}
