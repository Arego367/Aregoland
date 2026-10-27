//! Attacks on the house cloud's provider secrets (3835cs, card 10 10.55):
//! who may plant a secret on this device, whether a wrapped record can point
//! itself at another house or slot, whether a secret leaks into what travels
//! beside it, and whether an old copy or a deleted slot comes back. The
//! unwrap is the cross-owner key part (on the web); these are the core's
//! decisions around it.

use std::sync::Arc;

use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const SPACE: &str = "sp-haus-1";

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
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseSecrets": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Cloud, json!({ "houseSecrets": a })).unwrap()["out"].clone()
    }
    fn policy(&self, p: Value) {
        let key = aregoland_core::doors::families::AREGOLAND_SPACE_DELEGATION_.key(SPACE);
        self.store.put(&key, p.to_string().as_bytes()).unwrap();
    }
    fn verdict(&self, msg: Value, sender: &str, member: bool) -> Value {
        self.ask(json!({ "message": msg.to_string(), "space": house().to_string(), "envelopeSpaceId": SPACE, "sender": sender, "me": "me", "senderIsMember": member }), "verdict")
    }
}

fn house() -> Value {
    json!({ "id": SPACE, "founderId": "founder", "members": [
        { "deviceId": "founder", "role": "founder", "memberDevices": { "devices": [{ "deviceId": "founder-2" }] } },
        { "deviceId": "delegate", "roles": ["trainer"] }, { "deviceId": "member", "role": "member" }, { "deviceId": "me", "role": "member" },
    ] })
}

fn upsert(extra: Value) -> Value {
    let mut m = json!({ "kind": "space-folder-secret", "op": "upsert", "space_id": SPACE, "folder_id": "fo-1", "position": 0,
        "recipient_device_id": "me", "wrapped_blob": "QUJD", "set_by": "founder", "set_at": "2026-10-21T11:00:00.000Z" });
    for (k, v) in extra.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

#[test]
fn only_a_founder_device_or_a_current_bridge_plants_a_secret_here() {
    let r = Rig::new();
    r.policy(json!({ "roles": ["trainer"], "issuedDeviceIds": ["delegate", "member"], "lastIssuedAt": "", "expiresAt": NOW + 1000 }));
    assert_eq!(r.verdict(upsert(json!({})), "founder", true)["action"], json!("upsert"));
    assert_eq!(r.verdict(upsert(json!({})), "founder-2", true)["action"], json!("upsert"), "the founder's second device");
    assert_eq!(r.verdict(upsert(json!({})), "delegate", true)["action"], json!("upsert"), "a current bridge");
    assert_eq!(r.verdict(upsert(json!({})), "member", true)["action"], json!("drop"), "a grant went to it, but its role is not named");
    assert_eq!(r.verdict(upsert(json!({})), "stranger", false)["action"], json!("drop"));
    assert_eq!(r.verdict(upsert(json!({ "recipient_device_id": "other" })), "founder", true)["action"], json!("drop"), "for another device");
    // Once the grants ran out, the delegate is no bridge — nor may it remove a slot.
    r.policy(json!({ "roles": ["trainer"], "issuedDeviceIds": ["delegate"], "lastIssuedAt": "", "expiresAt": NOW }));
    assert_eq!(r.verdict(upsert(json!({})), "delegate", true)["action"], json!("drop"));
    assert_eq!(r.verdict(upsert(json!({ "op": "remove" })), "delegate", true)["action"], json!("drop"));
    // The server never is a bridge, even named as founder.
    let srv = json!({ "id": SPACE, "founderId": "aregoland", "members": [] });
    assert_eq!(r.ask(json!({ "spaceId": SPACE, "space": srv.to_string() }), "bridges"), json!([]));
}

#[test]
fn a_wrapped_record_cannot_point_itself_elsewhere_or_into_the_future() {
    let r = Rig::new();
    let raw = json!({ "id": "sp-other:fo-9:0", "spaceId": "sp-other", "folderId": "fo-9", "position": 7, "provider": "custom-s3",
        "secrets": { "secretKey": "SK" }, "updatedAt": "9999-01-01T00:00:00.000Z" });
    let rec = r.ask(json!({ "raw": raw.to_string(), "spaceId": SPACE, "folderId": "\"fo-1\"", "position": "0" }), "fromWire");
    let rec: Value = serde_json::from_str(rec.as_str().unwrap()).unwrap();
    assert_eq!(rec["id"], json!("sp-haus-1:fo-1:0"), "the slot is the message's and the envelope's, not the record's");
    assert_eq!(rec["spaceId"], json!(SPACE));
    assert_eq!(rec["updatedAt"], json!("2026-10-21T12:00:00.000Z"), "clamped to the receive time");
    for bent in [json!({ "provider": "", "secrets": {}, "updatedAt": "2026-10-21T11:00:00.000Z" }), json!({ "provider": "webdav", "secrets": ["p"], "updatedAt": "2026-10-21T11:00:00.000Z" }),
                 json!({ "provider": "webdav", "secrets": {}, "config": null, "updatedAt": "2026-10-21T11:00:00.000Z" }), json!({ "provider": "webdav", "secrets": {}, "updatedAt": 5 })] {
        assert_eq!(r.ask(json!({ "raw": bent.to_string(), "spaceId": SPACE, "folderId": "\"fo-1\"", "position": "0" }), "fromWire"), Value::Null, "{bent}");
    }
    // A position that is no whole number ≥ 0 is no slot.
    for p in [json!(1.5), json!(-1), json!("0")] {
        assert_eq!(r.verdict(upsert(json!({ "position": p })), "founder", true)["action"], json!("drop"), "position {p}");
    }
}

#[test]
fn no_secret_travels_in_the_config_or_the_identity() {
    let r = Rig::new();
    let cfg = json!({ "endpoint": "https://s3.example", "bucket": "b", "accessKey": "AK", "secretKey": "SECRET" });
    let ns = r.ask(json!({ "provider": "custom-s3", "config": cfg.to_string() }), "nonSecret");
    assert!(!ns.as_str().unwrap().contains("SECRET"));
    assert!(!r.ask(json!({ "provider": "custom-s3", "config": cfg.to_string() }), "identity").as_str().unwrap().contains("SECRET"));
    let dav = json!({ "url": "https://dav.example", "username": "u", "password": "PASSWORD" });
    assert!(!r.ask(json!({ "provider": "webdav", "config": dav.to_string() }), "nonSecret").as_str().unwrap().contains("PASSWORD"));
    assert!(!r.ask(json!({ "provider": "webdav", "config": dav.to_string() }), "identity").as_str().unwrap().contains("PASSWORD"));
}

#[test]
fn an_old_copy_or_a_deleted_slot_does_not_come_back() {
    let mut r = Rig::new();
    let rec = |stamp: &str, key: &str| json!({ "id": "sp-haus-1:fo-1:0", "spaceId": SPACE, "folderId": "fo-1", "position": 0, "provider": "custom-s3", "secrets": { "secretKey": key }, "updatedAt": stamp }).to_string();
    assert_eq!(r.act(json!({ "op": "save", "record": rec("2026-10-21T11:00:00.000Z", "NEW") })), json!(true));
    assert_eq!(r.act(json!({ "op": "save", "record": rec("2026-10-21T10:00:00.000Z", "OLD") })), json!(false), "an older copy");
    assert_eq!(r.ask(json!({ "id": "sp-haus-1:fo-1:0" }), "secret"), json!(r#"{"secretKey":"NEW"}"#));
    r.act(json!({ "op": "remove", "id": "sp-haus-1:fo-1:0", "at": NOW - 1000 }));
    assert_eq!(r.act(json!({ "op": "save", "record": rec("2026-10-21T11:30:00.000Z", "REPLAY") })), json!(false), "a copy from before the deletion");
    assert_eq!(r.ask(json!({ "id": "sp-haus-1:fo-1:0" }), "secret"), Value::Null);
}
