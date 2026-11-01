//! Attacks on the receipt half of the account card's guardian relay part
//! (3900v): a receipt says a child-protection report has reached its
//! guardian, and a believed receipt can make the report go for good. So it
//! must not be bent — a receipt forged under another key, one carried over to
//! another state or another child, a key smuggled in with the frame, the
//! account size stripped, turned or claimed by a stranger, an entry measured
//! against no device, a broken store, malformed calls.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T: &str = "guardian_relay_ack";
const CHILD: &str = "child-device";
const PHONE: &str = "phone-device";
const PC: &str = "pc-device";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    phone: P256Secret,
    pc: P256Secret,
    stranger: P256Secret,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_523_600_000) };
    let r = Rig { m: AppModel::new(cx), store, phone: P256Secret::generate().unwrap(), pc: P256Secret::generate().unwrap(), stranger: P256Secret::generate().unwrap() };
    r.put(&json!([
        { "key": "fsk_request", "payload": { "t": "fsk_request", "level": 12 }, "createdAt": 1, "relayId": "r1", "deliveredTo": [] },
        { "key": "space_join_request:s1", "payload": { "t": "space_join_request" }, "createdAt": 2, "relayId": "r2", "deliveredTo": [], "sealed": ["x"], "sealedFor": [PHONE] },
    ]));
    r
}

impl Rig {
    fn put(&self, v: &Value) {
        self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, v.to_string().as_bytes()).unwrap();
    }
    fn items(&self) -> Value {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map_or(json!([]), |b| serde_json::from_slice(&b).unwrap())
    }
    fn delivered(&self, relay: &str) -> Value {
        self.items().as_array().unwrap().iter().find(|i| i["relayId"] == json!(relay)).map_or(Value::Null, |i| i["deliveredTo"].clone())
    }
    fn recipients(&self) -> Value {
        json!([{ "deviceId": PHONE, "jwk": public_jwk(&self.phone.public()) }, { "deviceId": PC, "jwk": public_jwk(&self.pc.public()) }])
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).map_err(|e| e.to_string())
    }
    fn ack_with(&mut self, msg: Value, recipients: Value) -> Result<Value, String> {
        let guardians = json!([{ "id": PHONE, "devices": [PHONE, PC] }]);
        self.act(json!({ "op": "ack", "message": msg, "child": CHILD, "recipients": recipients, "guardians": guardians }))
    }
    fn ack(&mut self, msg: Value) -> String {
        let rc = self.recipients();
        self.ack_with(msg, rc).unwrap()["verdict"].as_str().unwrap().to_string()
    }
    fn settle(&mut self, relay: &str) -> Value {
        let guardians = json!([{ "id": PHONE, "devices": [PHONE, PC] }]);
        self.act(json!({ "op": "settle", "relayId": relay, "live": [PHONE, PC], "current": [PHONE, PC], "guardians": guardians })).unwrap()
    }
}

/// A receipt as a guardian device builds it, signed with `key`.
fn receipt(key: &P256Secret, device: &str, child: &str, relay: &str, size: Option<(u32, u32)>) -> Value {
    let mut m = json!({ "type": T, "child_id": child, "device_id": device, "relay_id": relay, "signature": sign_data(key, &format!("{device}{T}{child}{relay}")) });
    if let Some((said, signed)) = size {
        m["devices"] = json!(said);
        m["devices_signature"] = json!(sign_data(key, &format!("{device}{T}:devices{child}{relay}:{signed}")));
    }
    m
}

#[test]
fn a_receipt_under_another_key_marks_nothing() {
    let mut r = rig();
    let forged = receipt(&r.stranger, PHONE, CHILD, "r1", None);
    assert_eq!(r.ack(forged), "refused");
    // A key carried in the frame is never asked: only the anchored device's key counts (S17).
    let mut smuggled = receipt(&r.stranger, PHONE, CHILD, "r1", Some((1, 1)));
    smuggled["jwk"] = public_jwk(&r.stranger.public());
    smuggled["publicKeyJwk"] = public_jwk(&r.stranger.public());
    assert_eq!(r.ack(smuggled), "refused");
    // A device that is no guardian device, with its own good signature.
    let stranger = receipt(&r.stranger, "stranger-device", CHILD, "r1", Some((1, 1)));
    assert_eq!(r.ack(stranger), "refused");
    assert_eq!(r.delivered("r1"), json!([]));
    let good = receipt(&r.phone, PHONE, CHILD, "r1", None);
    assert_eq!(r.ack(good), "marked");
    assert_eq!(r.delivered("r1"), json!([PHONE]));
}

#[test]
fn a_receipt_holds_only_for_its_own_state_and_child() {
    let mut r = rig();
    // Signed for r1, presented for r2.
    let mut moved = receipt(&r.phone, PHONE, CHILD, "r1", Some((1, 1)));
    moved["relay_id"] = json!("r2");
    assert_eq!(r.ack(moved), "refused");
    // Signed for another child, presented to this one.
    let mut other = receipt(&r.phone, PHONE, "other-child", "r2", Some((1, 1)));
    other["child_id"] = json!(CHILD);
    assert_eq!(r.ack(other), "refused");
    // Signed for PC's id, presented as the phone.
    let mut as_phone = receipt(&r.pc, PC, CHILD, "r2", Some((1, 1)));
    as_phone["device_id"] = json!(PHONE);
    assert_eq!(r.ack(as_phone), "refused");
    // A state that is not waiting.
    let gone = receipt(&r.phone, PHONE, CHILD, "r9", Some((1, 1)));
    assert_eq!(r.ack(gone), "refused");
    assert_eq!(r.items().as_array().unwrap().len(), 2, "nothing went");
    assert!(r.store.get(&keys::AREGOLAND_GUARDIAN_ACCOUNT_SIZES).unwrap().is_none(), "no size booked from a refused receipt");
}

#[test]
fn the_account_size_cannot_be_stripped_turned_or_lent() {
    let mut r = rig();
    // Turned: says 1, signed 2 — and the other way.
    assert_eq!(r.ack(receipt(&r.phone, PHONE, CHILD, "r1", Some((1, 2)))), "refused");
    assert_eq!(r.ack(receipt(&r.phone, PHONE, CHILD, "r1", Some((5, 1)))), "refused");
    // Half a section.
    let mut half = receipt(&r.phone, PHONE, CHILD, "r1", Some((1, 1)));
    half.as_object_mut().unwrap().remove("devices_signature");
    assert_eq!(r.ack(half), "refused");
    let mut half = receipt(&r.phone, PHONE, CHILD, "r1", Some((1, 1)));
    half.as_object_mut().unwrap().remove("devices");
    assert_eq!(r.ack(half), "refused");
    for odd in [json!(0), json!(-2), json!(1.5), json!("2"), Value::Null] {
        let mut m = receipt(&r.phone, PHONE, CHILD, "r1", Some((1, 1)));
        m["devices"] = odd.clone();
        assert_eq!(r.ack(m), "refused", "{odd}");
    }
    // The phone speaks the size once …
    assert_eq!(r.ack(receipt(&r.phone, PHONE, CHILD, "r1", Some((2, 2)))), "marked");
    // … and a receipt with both fields cut out of the open frame counts no more.
    let stripped = receipt(&r.phone, PHONE, CHILD, "r2", None);
    assert_eq!(r.ack(stripped), "noSize");
    assert_eq!(r.delivered("r2"), json!([]));
    // Lent: the PC signs a size under its own key, presented as the phone's section.
    let mut lent = receipt(&r.phone, PHONE, CHILD, "r2", None);
    lent["devices"] = json!(1);
    lent["devices_signature"] = json!(sign_data(&r.pc, &format!("{PHONE}{T}:devices{CHILD}r2:1")));
    assert_eq!(r.ack(lent), "refused");
}

#[test]
fn no_number_and_no_device_is_never_done() {
    let mut r = rig();
    // Every known device has the open entry, but nobody said how big the account is: it waits.
    assert_eq!(r.ack(receipt(&r.phone, PHONE, CHILD, "r1", None)), "marked");
    assert_eq!(r.ack(receipt(&r.pc, PC, CHILD, "r1", None)), "marked");
    assert_eq!(r.settle("r1")["held"], json!("held_no_account_size"));
    // A sealed entry none of whose frozen devices is a guardian device any more is never „done 0".
    r.put(&json!([{ "key": "k", "payload": { "t": "k" }, "createdAt": 1, "relayId": "r3", "deliveredTo": [], "sealed": ["x"], "sealedFor": ["gone-device"] }]));
    let guardians = json!([{ "id": PHONE, "devices": [PHONE] }]);
    let s = r.act(json!({ "op": "settle", "relayId": "r3", "live": [PHONE], "current": [PHONE], "guardians": guardians })).unwrap();
    assert!(s.is_null());
    assert_eq!(r.items().as_array().unwrap().len(), 1);
    // A guardian with no device known completes no roster, whatever he claims.
    let g = json!([{ "id": PHONE, "devices": [] }]);
    let q = r.m.query(Card::Account, json!({ "guardianRelay": { "q": "recipients", "relayId": "r3", "live": [], "current": [], "guardians": g } })).unwrap();
    assert_eq!(q, json!({ "deviceIds": [], "complete": true }), "a sealed entry's set is final, filtered to today's devices");
    // An open entry with a guardian whose devices are unknown is never complete.
    r.put(&json!([{ "key": "o", "payload": { "t": "o" }, "createdAt": 1, "relayId": "r4", "deliveredTo": [PHONE] }]));
    let q = r.m.query(Card::Account, json!({ "guardianRelay": { "q": "recipients", "relayId": "r4", "live": [PHONE], "current": [PHONE], "guardians": g } })).unwrap();
    assert_eq!(q["complete"], json!(false));
}

#[test]
fn a_broken_store_and_broken_calls_are_refused_at_the_border() {
    let mut r = rig();
    let rc = r.recipients();
    assert!(r.act(json!({ "op": "ack", "message": {}, "child": CHILD, "recipients": "x", "guardians": [] })).is_err());
    assert!(r.act(json!({ "op": "ack", "message": {}, "child": CHILD, "recipients": rc, "guardians": [{ "id": 5, "devices": [] }] })).is_err());
    assert!(r.act(json!({ "op": "ack", "message": {}, "child": CHILD, "recipients": [{ "deviceId": PHONE }], "guardians": [] })).is_err());
    assert!(r.act(json!({ "op": "settle", "relayId": "r1", "live": [PHONE], "current": [] })).is_err());
    // Primitive entries: a stranger's receipt is refused before the list is read …
    r.put(&json!([1, null]));
    let stranger = receipt(&r.stranger, "x-device", CHILD, "r1", None);
    assert_eq!(r.ack_with(stranger, rc.clone()).unwrap()["verdict"], json!("refused"));
    // … a guardian's reads it and throws, as the old reader did.
    let phone = receipt(&r.phone, PHONE, CHILD, "r1", None);
    assert!(r.ack_with(phone, rc).is_err());
    assert_eq!(r.items(), json!([1, null]), "nothing written over it");
}
