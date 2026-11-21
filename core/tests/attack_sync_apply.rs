//! Attacks on taking a whole answer in (4928f, card 4 part `sync`). An
//! answer with a missed entry tries to move the watermark past it, so the
//! entry never comes again (1708, P16); the cloud or the Nest tries to set a
//! sibling's watermark or end the way back; a late answer to an older fetch
//! tries to end the way back (2780); a sibling on a broken state tries to
//! make this device build the reconnect offer in a loop (869); a removal from
//! the future tries to win every later edit. None of that may count.

use std::cell::RefCell;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_275_200_000;

struct Rig {
    m: RefCell<AppModel>,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(NOW));
    let n = now.clone();
    Rig { m: RefCell::new(AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) })), store, now }
}

impl Rig {
    fn act(&self, part: &str, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Account, json!({ part: a })).unwrap()
    }
    fn ask(&self, part: &str, q: Value) -> Value {
        self.m.borrow().query(Card::Account, json!({ part: q })).unwrap()
    }
    fn peers(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_SYNC_PEER_SEQ).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn end(&self, from: &str, misses: Value, extra: Value) -> Value {
        let mut a = json!({ "op": "stateEnd", "from": from, "full": false, "notesRefused": false, "misses": misses, "maxSeq": 99 });
        for (k, v) in extra.as_object().unwrap() {
            a[k] = v.clone();
        }
        self.act("sync", a)
    }
}

#[test]
fn a_miss_holds_the_watermark() {
    let r = rig();
    let d = r.end("dev1", json!([["zzz", "unbekannter Topf"]]), json!({}));
    assert_eq!(d["complete"], false);
    assert!(d["detail"].as_str().unwrap().contains("Merker bleibt"));
    assert_eq!(r.peers(), None);
    let d = r.end("dev1", json!([]), json!({ "notesRefused": true }));
    assert!(d["detail"].as_str().unwrap().contains("Lösch-Notizen"));
    assert_eq!(r.peers(), None);
    r.end("dev1", json!([]), json!({}));
    assert_eq!(r.peers().as_deref(), Some(r#"{"dev1":99}"#));
}

#[test]
fn the_cloud_and_the_nest_set_no_watermark_and_end_nothing() {
    let r = rig();
    r.act("restore", json!({ "op": "begin" }));
    r.act("restore", json!({ "op": "save", "groups": ["people"], "days": null, "now": NOW }));
    for from in ["cloud", "nest"] {
        let d = r.end(from, json!([]), json!({}));
        assert_eq!(d["complete"], false, "{from}");
    }
    assert_eq!(r.peers(), None);
    assert_eq!(r.ask("restore", json!({ "q": "phase" })), json!("chosen"));
}

#[test]
fn a_late_answer_to_an_older_fetch_ends_nothing() {
    let r = rig();
    r.act("restore", json!({ "op": "begin" }));
    r.act("restore", json!({ "op": "save", "groups": ["people"], "days": null, "now": NOW }));
    r.act("restore", json!({ "op": "widen", "groups": ["people", "chats"], "days": null, "now": NOW + 1, "ask": "fetch-2" }));
    for answers in [json!(null), json!("fetch-1"), json!(7)] {
        let d = r.end("dev1", json!([]), json!({ "answers": answers }));
        assert_eq!(d["complete"], false, "{answers}");
        assert!(d["detail"].as_str().unwrap().contains("Holen läuft weiter"));
    }
    assert_eq!(r.peers(), None);
    let d = r.end("dev1", json!([]), json!({ "answers": "fetch-2" }));
    assert_eq!(d["complete"], true);
}

#[test]
fn a_flood_of_offer_requests_builds_one_offer_in_ten_seconds() {
    let r = rig();
    let mut served = 0;
    for k in 0..200 {
        r.now.store(NOW + k * 50, Ordering::SeqCst); // 10 s in 50 ms steps
        if r.act("sync", json!({ "op": "offerServe", "from": "dev1" })) == json!(true) {
            served += 1;
        }
    }
    assert_eq!(served, 1);
    r.now.store(NOW + 10_000, Ordering::SeqCst);
    assert_eq!(r.act("sync", json!({ "op": "offerServe", "from": "dev1" })), json!(true));
}

#[test]
fn a_removal_from_the_future_is_clamped_to_now() {
    let r = rig();
    let s = r.act("sync", json!({ "op": "removalStart", "pot": "p", "known": true, "id": "a", "rawAt": NOW + 365 * 24 * 3_600_000 }));
    assert_eq!(s["go"], true);
    assert_eq!(s["at"], json!(NOW));
    for raw in [json!("nicht"), json!(0), json!(null)] {
        let s = r.act("sync", json!({ "op": "removalStart", "pot": "p", "known": true, "id": "b", "rawAt": raw }));
        assert_eq!(s["at"], json!(NOW), "{raw}");
    }
}
