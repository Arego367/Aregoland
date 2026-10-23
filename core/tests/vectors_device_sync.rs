//! The own-device sync channel against the web app's vectors
//! (device-sync.json, 3642k): the core derives the same channel id, key and
//! pair room, opens every envelope and the receipt the web sealed, and seals
//! the same bytes from the same wire id and IV.

use aregoland_core::crypto::{b64_decode, hex};
use aregoland_core::formats::device_sync::{self, FrameKind, SyncError, SyncKey};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/device-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

fn iv_of(wire: &str) -> [u8; 12] {
    let w: Value = serde_json::from_str(wire).unwrap();
    b64_decode(s(&w["iv"])).unwrap().try_into().unwrap()
}

#[test]
fn derives_the_web_material_and_pair_room() {
    let v = vectors();
    let m = &v["material"];
    let (channel, key) = device_sync::derive(s(&m["eudiHash"]), s(&m["accountSecret"])).unwrap();
    assert_eq!(channel, s(&m["channelId"]));
    assert_eq!(hex(key.raw()), s(&m["keyHex"]));
    assert_eq!(hex(SyncKey::derive(s(&m["prevAccountSecret"])).unwrap().raw()), s(&m["prevKeyHex"]));
    let r = &v["pairRoom"];
    assert_eq!(device_sync::pair_room(s(&r["prefix"]), &channel, s(&r["own"]), s(&r["peer"])), s(&r["room"]));
    assert_eq!(device_sync::pair_room(s(&r["prefix"]), &channel, s(&r["peer"]), s(&r["own"])), s(&r["roomFromPeer"]));
}

#[test]
fn opens_and_reproduces_every_web_envelope() {
    let v = vectors();
    let key = SyncKey::derive(s(&v["material"]["accountSecret"])).unwrap();
    let (sender, receiver) = (s(&v["sender"]), s(&v["receiver"]));
    for (name, e) in v["envelopes"].as_object().unwrap() {
        let wire = s(&e["wire"]);
        assert_eq!(device_sync::kind(wire).unwrap(), FrameKind::Envelope);
        let opened = device_sync::open_envelope(&key, None, receiver, sender, wire).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(Value::Object(opened.event.clone()), e["event"], "{name}: event");
        assert!(opened.bound, "{name}: bound");
        assert_eq!(opened.ob.as_deref(), e["ob"].as_str(), "{name}: ob");
        let again = device_sync::seal_envelope_with(&key, sender, s(&e["eventJson"]), &opened.id, e["ob"].as_str(), &iv_of(wire)).unwrap();
        assert_eq!(again, wire, "{name}: the core seals other bytes");
    }
}

#[test]
fn opens_and_reproduces_the_web_receipt() {
    let v = vectors();
    let key = SyncKey::derive(s(&v["material"]["accountSecret"])).unwrap();
    let a = &v["ack"];
    let wire = s(&a["wire"]);
    assert_eq!(device_sync::kind(wire).unwrap(), FrameKind::SealedAck);
    assert_eq!(device_sync::open_ack(&key, None, s(&a["to"]), s(&a["from"]), wire).unwrap(), s(&a["ob"]));
    assert_eq!(device_sync::seal_ack_with(&key, s(&a["from"]), s(&a["to"]), s(&a["ob"]), &iv_of(wire)).unwrap(), wire);
}

#[test]
fn reads_the_old_unbound_envelope() {
    let v = vectors();
    let key = SyncKey::derive(s(&v["material"]["accountSecret"])).unwrap();
    let l = &v["legacy"];
    let opened = device_sync::open_envelope(&key, None, s(&v["receiver"]), s(&v["sender"]), s(&l["wire"])).unwrap();
    assert!(!opened.bound);
    assert_eq!(Value::Object(opened.event), l["event"]);
    let clear = device_sync::clear_ack(s(&v["receiver"]), s(&l["ob"]));
    assert_eq!(device_sync::kind(&clear).unwrap(), FrameKind::ClearAck);
    assert_eq!(device_sync::open_clear_ack(s(&v["sender"]), s(&v["receiver"]), &clear).unwrap(), s(&l["ob"]));
}

#[test]
fn previous_key_reads_only_in_the_grace_window() {
    let v = vectors();
    let key = SyncKey::derive(s(&v["material"]["accountSecret"])).unwrap();
    let prev = SyncKey::derive(s(&v["material"]["prevAccountSecret"])).unwrap();
    let p = &v["prevKeyEnvelope"];
    let (me, peer, wire) = (s(&v["receiver"]), s(&v["sender"]), s(&p["wire"]));
    assert_eq!(device_sync::open_envelope(&key, None, me, peer, wire), Err(SyncError::DoesNotOpen));
    let opened = device_sync::open_envelope(&key, Some(&prev), me, peer, wire).unwrap();
    assert_eq!(Value::Object(opened.event), p["event"]);
}
