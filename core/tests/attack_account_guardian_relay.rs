//! Attacks on the account card's guardian relay part (3900r): what a child
//! holds for its guardians must not be bent by forged or foreign input — junk
//! planted in the list, an envelope opened by the wrong device or under the
//! wrong id, a forged padding length, a stranger flood against the child's
//! own reports, a package trying to replace another kind's, fresh ids that do
//! not fit, malformed calls.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_455_200_000) };
    Rig { m: AppModel::new(cx), store }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-relay.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianRelay": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).map_err(|e| e.to_string())
    }
    fn raw(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, t: &str) {
        self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, t.as_bytes()).unwrap();
    }
    fn queue(&mut self, payload: Value, id: &str, shelf: f64) -> Value {
        self.act(json!({ "op": "queue", "payload": payload.to_string(), "relayId": id, "shelfMax": shelf })).unwrap()
    }
}

#[test]
fn junk_planted_in_the_list_is_refused_and_left_alone() {
    let mut r = rig();
    for planted in [r#"[null]"#, r#"[5]"#, r#"["x"]"#, r#"[{"key":"a","payload":{},"relayId":"r","deliveredTo":[]},true]"#] {
        r.put(planted);
        assert!(r.ask(json!({ "q": "missing" })).is_err(), "{planted}");
        assert!(r.ask(json!({ "q": "items" })).is_err(), "{planted}");
        assert!(r.act(json!({ "op": "drop" })).is_err(), "{planted}");
        assert_eq!(r.raw().as_deref(), Some(planted), "nothing written over it");
    }
}

#[test]
fn an_envelope_opens_only_for_its_device() {
    let v = vectors();
    let mut r = rig();
    let held = v["steps"].as_array().unwrap().iter().rev().find(|s| s["op"] == json!("open")).unwrap();
    let store: Vec<Value> = serde_json::from_str(held["store"].as_str().unwrap()).unwrap();
    let sealed = store.iter().find(|i| i["key"] == json!("space_join_request:s1")).unwrap()["sealed"].clone();
    let g = &v["guardian"];
    let open = |r: &mut Rig, jwk: &Value, id: &Value, sealed: &Value| r.act(json!({ "op": "open", "jwk": jwk.to_string(), "deviceId": id, "sealed": sealed })).unwrap();
    assert!(!open(&mut r, &g["key"], &g["id"], &sealed).is_null());
    assert!(open(&mut r, &v["stranger"]["key"], &v["stranger"]["id"], &sealed).is_null(), "another device");
    assert!(open(&mut r, &g["key"], &v["stranger"]["id"], &sealed).is_null(), "the right key under another id");
    assert!(open(&mut r, &json!({ "kty": "EC" }), &g["id"], &sealed).is_null(), "no private half");
    // One byte changed in the envelope: it does not open.
    let s = sealed[0].as_str().unwrap();
    let mut b = s.as_bytes().to_vec();
    let mid = b.len() / 2;
    b[mid] = if b[mid] == b'A' { b'B' } else { b'A' };
    assert!(open(&mut r, &g["key"], &g["id"], &json!([String::from_utf8(b).unwrap()])).is_null());
}

#[test]
fn the_padding_is_fixed_and_bounded() {
    let r = rig();
    let pad = |json: &str| r.ask(json!({ "q": "pad", "json": json }));
    let ok = pad("{\"t\":\"x\"}").unwrap();
    assert_eq!(ok.as_str().unwrap().len(), 2732, "always 2048 bytes in base64");
    assert_eq!(pad(&"a".repeat(2044)).unwrap().as_str().unwrap().len(), 2732);
    assert!(pad(&"a".repeat(2045)).is_err(), "never longer than the envelope");
    assert_eq!(r.ask(json!({ "q": "fits", "json": "a".repeat(1928) })).unwrap(), json!(true));
    assert_eq!(r.ask(json!({ "q": "fits", "json": "a".repeat(1929) })).unwrap(), json!(false));
    assert_eq!(r.ask(json!({ "q": "fits", "json": "ä".repeat(965) })).unwrap(), json!(false), "bytes, not characters");
}

#[test]
fn a_stranger_flood_never_takes_the_childs_room() {
    let mut r = rig();
    let shelf = 4_000.0 + 32.0 * 1024.0;
    let mut refused = 0;
    for i in 0..40 {
        let out = r.queue(json!({ "t": "stranger_request", "from_device_id": format!("s{i}"), "pad": "x".repeat(80) }), &format!("r{i}"), shelf);
        if out["refused"] == json!("reserve") {
            refused += 1;
        }
    }
    assert!(refused > 0, "the flood is cut at the reserve");
    // The child's own report still goes in, whatever the strangers hold.
    let own = r.queue(json!({ "t": "fsk_request", "level": 12 }), "own", shelf);
    assert_eq!(own["stored"], json!(true));
    // A stranger's key never replaces the child's own entry.
    r.queue(json!({ "t": "stranger_request", "from_device_id": "fsk_request" }), "z", 1e9);
    let items: Value = serde_json::from_str(r.ask(json!({ "q": "items" })).unwrap().as_str().unwrap()).unwrap();
    assert!(items.as_array().unwrap().iter().any(|i| i["key"] == json!("fsk_request")));
}

#[test]
fn fresh_ids_must_fit_what_is_missing() {
    let mut r = rig();
    r.put(r#"[{"key":"a","payload":{"t":"a"},"createdAt":1},{"key":"b","payload":{"t":"b"},"createdAt":2,"relayId":"r","deliveredTo":[]}]"#);
    assert_eq!(r.ask(json!({ "q": "missing" })).unwrap(), json!(1));
    assert!(r.act(json!({ "op": "migrate", "ids": [] })).is_err());
    assert!(r.act(json!({ "op": "migrate", "ids": ["x", "y"] })).is_err());
    assert!(r.ask(json!({ "q": "items" })).is_err(), "not read before its ids are given");
    r.act(json!({ "op": "migrate", "ids": ["fresh"] })).unwrap();
    assert_eq!(r.ask(json!({ "q": "missing" })).unwrap(), json!(0));
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "queue", "payload": "{not json", "relayId": "r", "shelfMax": 1e6 })).is_err());
    assert!(r.act(json!({ "op": "queue", "payload": "{}", "relayId": 5, "shelfMax": 1e6 })).is_err());
    assert!(r.act(json!({ "op": "queue", "payload": "{\"t\":\"a\"}", "relayId": "r", "shelfMax": 1e6, "sealed": [5] })).is_err());
    assert!(r.act(json!({ "op": "open", "jwk": "{}", "deviceId": "d" })).is_err());
    assert_eq!(r.act(json!({ "op": "queue", "payload": "{}", "relayId": "r", "shelfMax": 1e6 })).unwrap()["refused"], json!("no_key"));
    assert_eq!(r.raw(), None);
}
