//! Attacks on card 2's guardian delivery queue beside the crypto and the
//! network (cover 4456, piece 4456av): a package never drops because a
//! stranger's key says so, and one this device cannot check stays held; a
//! valid signature is never replaced and nobody else's yes is signed under
//! my name; the profile never goes over the relay, and its frame names only
//! the child it is for; the receipt goes to a sister device only as a
//! candidate the web still has to prove, never to the guardian twice, and it
//! carries nothing the child did not sign; a new seal key replaces only this
//! child's sealed settings; „Erneut senden" starts only refused packages of
//! that key for those devices; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{device_id, public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) }), store)
}

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "guardianOutbox": b })).unwrap()
}

fn parsed(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

struct Who {
    id: String,
    jwk: Value,
    key: P256Secret,
}

fn who() -> Who {
    let key = P256Secret::generate().unwrap();
    let public = key.public();
    Who { id: device_id(&public), jwk: public_jwk(&public), key }
}

/// A contact yes signed by `by`, naming `signer`, carrying `carried`.
fn yes(m: &AppModel, by: &Who, signer: &str, carried: Option<&Value>) -> Value {
    let mut msg = json!({ "type": "child_contact_approved", "parent_id": signer, "contact_device_id": "C", "display_name_encrypted": "D", "timestamp": "T" });
    let data = q(m, json!({ "q": "signed", "child": "K", "message": msg.to_string() }));
    msg["signature"] = json!(sign_data(&by.key, data.as_str().unwrap()));
    if let Some(c) = carried {
        msg["parent_public_key_jwk"] = c.clone();
    }
    msg
}

fn stale(m: &AppModel, msg: &Value, me: &Who) -> Value {
    q(m, json!({ "q": "stale", "child": "K", "message": msg.to_string(), "me": me.id, "myKey": me.jwk.to_string() }))
}

#[test]
fn a_stranger_key_never_drops_a_package_and_what_cannot_be_checked_stays() {
    let (m, _) = rig();
    let (me, sister, stranger) = (who(), who(), who());
    // The stranger signs a package naming my sister and carries his own key: it is no key for her.
    let forged = yes(&m, &stranger, &sister.id, Some(&stranger.jwk));
    assert_eq!(stale(&m, &forged, &me), Value::Null, "a key that does not certify the signer is no key: held, not judged");
    // Her genuine package, her key replaced by the stranger's: still held, never dropped.
    let hers = yes(&m, &sister, &sister.id, Some(&sister.jwk));
    assert_eq!(stale(&m, &hers, &me), Value::Null, "genuine");
    let mut swapped = hers.clone();
    swapped["parent_public_key_jwk"] = stranger.jwk.clone();
    assert_eq!(stale(&m, &swapped, &me), Value::Null, "a swapped key cannot get her yes dropped");
    // Her key with its private half, or marked unextractable, is no key either.
    let mut private = hers.clone();
    private["parent_public_key_jwk"]["d"] = json!("AAAA");
    assert_eq!(stale(&m, &private, &me), Value::Null);
    // A package naming me with a carried stranger key is checked with MY key.
    let mine = yes(&m, &me, &me.id, Some(&stranger.jwk));
    assert_eq!(stale(&m, &mine, &me), Value::Null, "my own key decides");
    let by_stranger = yes(&m, &stranger, &me.id, Some(&stranger.jwk));
    assert_eq!(stale(&m, &by_stranger, &me), json!("drop"), "a signature in my name I did not make does not hold");
    // Without my key, or seen from a device that is not the signer: held.
    assert_eq!(q(&m, json!({ "q": "stale", "child": "K", "message": mine.to_string(), "me": me.id })), Value::Null);
    assert_eq!(stale(&m, &mine, &sister), Value::Null);
    // A setting is judged stale only for what it lacks, never re-judged by another kind's rule.
    let profile = json!({ "type": "child_profile_sync", "signature": "x", "parent_id": me.id });
    assert_eq!(stale(&m, &profile, &me), Value::Null, "the profile carries no signature to judge");
}

#[test]
fn a_valid_signature_is_never_replaced_and_nobody_else_is_signed_for() {
    let (m, _) = rig();
    let (me, sister) = (who(), who());
    let ask = |msg: &Value| q(&m, json!({ "q": "resign", "child": "K", "message": msg.to_string(), "me": me.id, "myKey": me.jwk.to_string(), "timestamp": "NOW" }));
    assert_eq!(ask(&yes(&m, &me, &me.id, None)), Value::Null, "a signed yes goes as it is");
    assert_eq!(ask(&json!({ "type": "child_contact_approved", "parent_id": sister.id })), Value::Null, "her yes is never signed under my name");
    assert_eq!(ask(&json!({ "type": "child_profile_sync" })), Value::Null, "a kind without a signature gets none");
    let plan = ask(&json!({ "type": "child_contact_approved", "parent_id": "", "parent_public_key_jwk": { "kty": "EC" }, "contact_device_id": "C", "timestamp": "old" }));
    let msg = parsed(&plan["message"]);
    assert_eq!(msg["parent_id"], json!(me.id), "signed as me");
    assert_eq!(msg["parent_public_key_jwk"], me.jwk, "my key, not the carried one");
    assert_eq!(msg["timestamp"], "NOW", "under a fresh time");
    assert_eq!(plan["data"], q(&m, json!({ "q": "signed", "child": "K", "message": plan["message"] })), "what is signed is the receiver's string");
    assert_eq!(q(&m, json!({ "q": "resign", "child": "K", "message": "{\"type\":\"child_contact_approved\"}", "me": "", "timestamp": "NOW" })), Value::Null, "no identity, no signing");
}

#[test]
fn the_profile_never_goes_over_the_relay_and_names_only_its_child() {
    let (m, _) = rig();
    let way = |child: &str, msg: Value| q(&m, json!({ "q": "way", "child": child, "message": msg.to_string() }));
    let w = way("K", json!({ "type": "child_profile_sync", "child_id": "EVIL", "encrypted_profile": "C" }));
    assert_eq!(w["way"], "own");
    let frame = parsed(&w["frame"]);
    assert_eq!(frame, json!({ "type": "child_profile_sync", "child_id": "K", "encrypted_profiles": { "K": "C" } }), "the target child, never the carried id");
    assert_eq!(way("K", json!({ "type": "child_profile_sync" })), json!({ "way": "own", "frame": null }), "nothing to send stays held, never the relay");
    assert_eq!(way("", json!({ "type": "child_profile_sync", "encrypted_profile": "C" })), json!({ "way": "own", "frame": null }));
    assert_eq!(way("K", json!({ "type": "child_contact_approved", "encrypted_profile": "C" })), json!({ "way": "relay" }), "a yes is no profile");
}

#[test]
fn the_receipt_reaches_a_sister_only_as_a_candidate_and_carries_only_what_was_signed() {
    let (m, _) = rig();
    let ack = |via: Value| q(&m, json!({ "q": "ackFrame", "child": "K", "key": "contact:C", "signature": "S", "timestamp": "T", "deliveryAt": "5", "guardian": "G", "via": via }));
    assert_eq!(ack(json!("G"))["sister"], "", "never the guardian twice");
    assert_eq!(ack(json!(7))["sister"], "", "only an id");
    assert_eq!(ack(json!(""))["sister"], "");
    assert_eq!(ack(json!("SIS"))["sister"], "SIS", "a candidate the web proves");
    let msg = parsed(&ack(json!("SIS"))["message"]);
    assert_eq!(msg, json!({ "type": "guardian_delivery_ack", "child_id": "K", "key": "contact:C", "signature": "S", "timestamp": "T", "delivery_at": "5" }), "no via, no extra field");
    let old = parsed(&q(&m, json!({ "q": "ackFrame", "child": "K", "key": "k", "signature": "S", "timestamp": "T", "deliveryAt": "", "guardian": "G" }))["message"]);
    assert!(old.get("delivery_at").is_none(), "no stamp, the old form");
}

#[test]
fn a_new_seal_key_replaces_only_this_childs_sealed_settings() {
    let (m, store) = rig();
    let list = json!([
        { "childId": "K", "key": "setting:fsk", "message": { "type": "child_settings_update", "payload_encrypted": "C" }, "createdAt": 1 },
        { "childId": "K", "key": "contact:C", "message": { "type": "child_contact_approved", "payload_encrypted": "C" }, "createdAt": 2 },
        { "childId": "K", "key": "setting:links", "message": { "type": "child_settings_update" }, "createdAt": 3 },
        { "childId": "K2", "key": "setting:fsk", "message": { "type": "child_settings_update", "payload_encrypted": "C" }, "createdAt": 4 },
    ]);
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, list.to_string().as_bytes()).unwrap();
    let plan = q(&m, json!({ "q": "resealPlan", "child": "K" }));
    assert_eq!(plan["sealed"], 2, "the sealed ones of this child");
    let settings = parsed(&plan["settings"]);
    assert_eq!(settings.as_array().unwrap().len(), 1, "only the sealed setting — a yes is never rebuilt, an unsealed setting not touched");
    assert_eq!(settings[0]["key"], "setting:fsk");
    assert_eq!(settings[0]["childId"], "K");
    assert_eq!(q(&m, json!({ "q": "resealPlan", "child": "" }))["sealed"], 0);
}

#[test]
fn erneut_senden_starts_only_refused_packages_of_that_key_for_those_devices() {
    let (m, store) = rig();
    let list = json!([
        { "childId": "K", "key": "contact:C", "message": { "type": "x" }, "createdAt": 1, "refusedAt": 2 },
        { "childId": "K", "key": "contact:C2", "message": { "type": "x" }, "createdAt": 1, "refusedAt": 2 },
        { "childId": "K2", "key": "contact:C", "message": { "type": "x" }, "createdAt": 1 },
        { "childId": "K3", "key": "contact:C", "message": { "type": "x" }, "createdAt": 1, "refusedAt": 2 },
    ]);
    store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, list.to_string().as_bytes()).unwrap();
    let picked = parsed(&q(&m, json!({ "q": "refusedOf", "devices": ["K", "K2"], "key": "contact:C" })));
    assert_eq!(picked, json!([list[0]]), "not a trying one, not another key, not another device");
    assert_eq!(parsed(&q(&m, json!({ "q": "refusedOf", "devices": [], "key": "contact:C" }))), json!([]));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig();
    for bent in [
        json!({ "q": "stale", "child": "K", "message": "{", "me": "" }),
        json!({ "q": "stale", "child": "K", "message": "{}", "me": "", "myKey": "{" }),
        json!({ "q": "stale", "child": 5, "message": "{}", "me": "" }),
        json!({ "q": "resign", "child": "K", "message": "{}", "me": "" }),
        json!({ "q": "way", "child": "K", "message": {} }),
        json!({ "q": "profileFrame", "child": "K" }),
        json!({ "q": "profileDelivery", "child": "K", "from": "F", "cipher": "C", "updatedAt": "T" }),
        json!({ "q": "ackFrame", "child": "K", "key": "k", "signature": "S", "timestamp": "T", "deliveryAt": "", "guardian": "G", "jwk": "{" }),
        json!({ "q": "resealPlan" }),
        json!({ "q": "refusedOf", "devices": "K", "key": "k" }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianOutbox": bent.clone() })).is_err(), "{bent}");
    }
}
